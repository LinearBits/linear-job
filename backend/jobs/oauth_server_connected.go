package jobs

import (
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

func (h *Handler) bearerGrant(w http.ResponseWriter, r *http.Request) (*tokenGrant, bool) {
	store, ok := h.oauth()
	unauthorized := func(desc string) {
		w.Header().Set("WWW-Authenticate", `Bearer resource_metadata="`+apiBaseURL(r)+`/.well-known/oauth-protected-resource", error="invalid_token", error_description="`+desc+`"`)
		httputil.WriteErrForRequest(w, r, http.StatusUnauthorized, "", desc)
	}
	if !ok {
		unauthorized("connected apps are not available")
		return nil, false
	}
	parts := strings.Fields(r.Header.Get("Authorization"))
	if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") || !strings.HasPrefix(parts[1], mcpTokenPrefix) {
		unauthorized("sign in to connect LinearBits")
		return nil, false
	}
	grant, err := store.LookupAccessToken(r.Context(), hashSecret(parts[1]))
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "token lookup failed")
		return nil, false
	}
	if grant == nil {
		unauthorized("the token is expired or revoked")
		return nil, false
	}
	return grant, true
}

func (h *Handler) handleListConnectedApps(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.oauth()
	if !ok {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"apps": []ConnectedApp{}})
		return
	}
	apps, err := store.ListConnectedApps(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"apps": apps, "mcpUrl": apiBaseURL(r) + "/api/mcp"})
}

func (h *Handler) handleRevokeConnectedApp(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok || h.refuseConnectionChangeWhileImpersonating(w, r) {
		return
	}
	store, ok := h.oauth()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "connected apps are not available")
		return
	}
	revoked, err := store.RevokeConnectedApp(r.Context(), p.ID, r.PathValue("id"))
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "revoke failed")
		return
	}
	if !revoked {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// --- Repository ---
