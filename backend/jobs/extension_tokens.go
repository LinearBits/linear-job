package jobs

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func extensionTokenHash(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func newExtensionToken() (string, string, error) {
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return "", "", err
	}
	token := "ljx_" + base64.RawURLEncoding.EncodeToString(secret)
	prefix := token
	if len(prefix) > 12 {
		prefix = prefix[:12]
	}
	return token, prefix, nil
}

func (h *Handler) handleCreateExtensionToken(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	// The token authenticates the AI Apply runner and the companion API on its
	// own, so minting one for an impersonated member would bypass every
	// session-side impersonation guard.
	if h.refuseCredentialWhileImpersonating(w, r) {
		return
	}
	store, ok := h.extensionStore(w, r)
	if !ok {
		return
	}
	var body struct {
		Name    string `json:"name"`
		AIApply bool   `json:"aiApply"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&body); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid json")
		return
	}
	body.Name = extensionDeviceName(body.Name)
	token, prefix, err := newExtensionToken()
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "token creation failed")
		return
	}
	scopes := h.extensionTokenScopes(r.Context(), p, body.AIApply)
	device, err := store.CreateExtensionDevice(r.Context(), p.ID, body.Name, extensionTokenHash(token), prefix, scopes, time.Now().UTC().Add(extensionTokenLifetime))
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "token creation failed")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"token": token, "device": device})
	h.notifyExtensionConnected(p.ID, device)
}

func (h *Handler) handleListExtensionTokens(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	store, ok := h.extensionStore(w, r)
	if !ok {
		return
	}
	devices, err := store.ListExtensionDevices(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"devices": devices})
}

func (h *Handler) handleRevokeExtensionToken(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseConnectionChangeWhileImpersonating(w, r) {
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	store, ok := h.extensionStore(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid connection id")
		return
	}
	revoked, err := store.RevokeExtensionDevice(r.Context(), p.ID, id)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "revoke failed")
		return
	}
	if !revoked {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "connection not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// extensionBearerToken reads an extension token from the Authorization header.
func extensionBearerToken(r *http.Request) (string, bool) {
	parts := strings.Fields(strings.TrimSpace(r.Header.Get("Authorization")))
	if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") || !strings.HasPrefix(parts[1], "ljx_") || len(parts[1]) > 128 {
		return "", false
	}
	return parts[1], true
}

// ExtensionTokenProfile resolves the profile behind the request's extension
// token. present is false when the request carries no extension token; ok is
// false when it carries one that is unknown, expired or revoked.
func (h *Handler) ExtensionTokenProfile(ctx context.Context, r *http.Request) (profileID string, present, ok bool, err error) {
	token, present := extensionBearerToken(r)
	if !present {
		return "", false, false, nil
	}
	store := h.storesView().extensionDataStore
	supported := store != nil
	if !supported {
		return "", true, false, nil
	}
	profileID, _, ok, err = store.AuthenticateExtensionToken(ctx, extensionTokenHash(token))
	return profileID, true, ok, err
}

// requireExtensionProfile authenticates the extension token and checks it
// holds the scope the matched route requires (extensionRouteScope).
func (h *Handler) requireExtensionProfile(w http.ResponseWriter, r *http.Request) (string, bool) {
	conn, ok := h.requireExtensionConnection(w, r)
	return conn.ProfileID, ok
}
