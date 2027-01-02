package jobs

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httproute"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/mail"
	"github.com/LinearBits/linear-bits/shared/pgtext"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const (
	defaultExtensionDeviceName = "My browser"

	pairingCodeAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	pairingCodeLength   = 8
	pairingCodeTTL      = 60 * time.Second

	pairingRedeemLimit  = 10
	pairingMintLimit    = 20
	pairingLimitWindow  = time.Minute
	newDeviceMailBudget = 30 * time.Second
)

// extensionConnectionStore is the token lifecycle behind rotation, pairing and
// "revoke other browsers". The repository implements it.
type extensionConnectionStore interface {
	RotateExtensionToken(ctx context.Context, profileID, tokenID, tokenHash, tokenPrefix string, expiresAt time.Time, grace time.Duration) (ExtensionDevice, error)
	RevokeOtherExtensionDevices(ctx context.Context, profileID, keepID string) (revoked int, found bool, err error)
	CreateExtensionPairingCode(ctx context.Context, profileID, codeHash, name string, scopes []string, expiresAt time.Time) error
	RedeemExtensionPairingCode(ctx context.Context, codeHash, name, tokenHash, tokenPrefix string, client extensionClient, expiresAt time.Time) (device ExtensionDevice, profileID string, ok bool, err error)
}

// RegisterExtensionConnection mounts the connection lifecycle and live-sync
// routes. member is the signed-in Jobs router; public is guarded only by the
// release and module flags, for redeeming a pairing code before the extension
// holds a token.
func (h *Handler) RegisterExtensionConnection(member, public httproute.Router) {
	member.HandleFunc("GET /api/jobs/events", h.handleApplicationEvents)
	member.HandleFunc("POST /api/extension/v1/pairing-codes", h.handleCreateExtensionPairingCode)
	member.HandleFunc("POST /api/extension/v1/tokens/rotate", h.handleRotateExtensionToken)
	member.HandleFunc("DELETE /api/extension/v1/tokens/current", h.handleRevokeCurrentExtensionToken)
	member.HandleFunc("POST /api/extension/v1/tokens/revoke-others", h.handleRevokeOtherExtensionTokens)
	public.HandleFunc("POST /api/extension/v1/tokens/redeem", h.handleRedeemExtensionPairingCode)
}

func extensionDeviceName(raw string) string {
	return firstNonBlank(clampLen(strings.TrimSpace(raw), 80), defaultExtensionDeviceName)
}

func (h *Handler) connectionStore(w http.ResponseWriter, r *http.Request) (extensionConnectionStore, bool) {
	store := h.storesView().extensionConnectionStore
	ok := store != nil
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "extension connections are unavailable")
	}
	return store, ok
}

func writeConnectionConflict(w http.ResponseWriter, code, message string) {
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteProblem(w, nil, httputil.NewProblem(nil, http.StatusConflict, code, message))
}

// handleRevokeCurrentExtensionToken disconnects the calling extension.
func (h *Handler) handleRevokeCurrentExtensionToken(w http.ResponseWriter, r *http.Request) {
	conn, ok := h.authenticateExtensionConnection(w, r)
	if !ok {
		return
	}
	store, ok := h.extensionStore(w, r)
	if !ok {
		return
	}
	if _, err := store.RevokeExtensionDevice(r.Context(), conn.ProfileID, conn.ID); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "disconnect failed")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleRotateExtensionToken swaps the calling token for a new secret with the
// same name and scopes. The old one keeps working for extensionRotationGrace,
// and may rotate again within it if the new secret was never used.
func (h *Handler) handleRotateExtensionToken(w http.ResponseWriter, r *http.Request) {
	conn, ok := h.authenticateExtensionConnection(w, r)
	if !ok {
		return
	}
	store, ok := h.connectionStore(w, r)
	if !ok {
		return
	}
	if !conn.Rotated && time.Since(conn.CreatedAt) < extensionRotationMinAge {
		writeConnectionConflict(w, "rotation_not_due", "this connection is too new to renew")
		return
	}
	token, prefix, err := newExtensionToken()
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "token rotation failed")
		return
	}
	device, err := store.RotateExtensionToken(r.Context(), conn.ProfileID, conn.ID, extensionTokenHash(token), prefix,
		time.Now().UTC().Add(extensionTokenLifetime), extensionRotationGrace)
	switch {
	case errors.Is(err, errExtensionTokenRotated):
		writeConnectionConflict(w, "already_rotated", "this connection was already renewed; use the new token")
		return
	case errors.Is(err, errExtensionTokenGone):
		writeConnectionError(w, "connection_revoked", "extension connection revoked")
		return
	case err != nil:
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "token rotation failed")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"token": token, "device": device})
}

// handleRevokeOtherExtensionTokens keeps one connection (this browser) and
// revokes every other one.
func (h *Handler) handleRevokeOtherExtensionTokens(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseConnectionChangeWhileImpersonating(w, r) {
		return
	}
	store, ok := h.connectionStore(w, r)
	if !ok {
		return
	}
	var body struct {
		KeepID string `json:"keepId"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&body); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid json")
		return
	}
	if _, err := database.ParseUUID(strings.TrimSpace(body.KeepID)); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid keepId")
		return
	}
	revoked, found, err := store.RevokeOtherExtensionDevices(r.Context(), p.ID, strings.TrimSpace(body.KeepID))
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "revoke failed")
		return
	}
	if !found {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "connection not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]int{"revoked": revoked})
}

// handleCreateExtensionPairingCode mints a one-minute, single-use code the
// extension redeems for a token, so the token itself never crosses the page.
func (h *Handler) handleCreateExtensionPairingCode(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseCredentialWhileImpersonating(w, r) {
		return
	}
	store, ok := h.connectionStore(w, r)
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
	if !allowOAuthEndpoint("extension-pairing-mint", p.ID, pairingMintLimit, pairingLimitWindow, time.Now()) {
		w.Header().Set("Retry-After", "60")
		httputil.WriteErrForRequest(w, r, http.StatusTooManyRequests, "", "too many pairing codes; try again in a minute")
		return
	}
	code, err := newPairingCode()
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "pairing code creation failed")
		return
	}
	expiresAt := time.Now().UTC().Add(pairingCodeTTL)
	scopes := h.extensionTokenScopes(r.Context(), p, body.AIApply)
	name := clampLen(pgtext.Text(strings.TrimSpace(body.Name)), 80)
	if err := store.CreateExtensionPairingCode(r.Context(), p.ID, pairingCodeHash(code), name, scopes, expiresAt); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "pairing code creation failed")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"code": code[:4] + "-" + code[4:], "expiresAt": expiresAt})
}

// handleRedeemExtensionPairingCode trades a pairing code for a token. It has
// no session: the code is the credential, so pairingRedeemLimiter bounds
// guessing per client network and across all clients.
func (h *Handler) handleRedeemExtensionPairingCode(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	limiter := h.pairingRedeemLimiter()
	if !limiter.allow(pairingLimitKey(r), time.Now()) {
		w.Header().Set("Retry-After", "60")
		httputil.WriteErrForRequest(w, r, http.StatusTooManyRequests, "", "too many pairing attempts; try again in a minute")
		return
	}
	store, ok := h.connectionStore(w, r)
	if !ok {
		return
	}
	var body struct {
		Code string `json:"code"`
		Name string `json:"name"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&body); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid json")
		return
	}
	code, valid := normalizePairingCode(body.Code)
	if !valid {
		limiter.fail(time.Now())
		writePairingCodeInvalid(w)
		return
	}
	token, prefix, err := newExtensionToken()
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "token creation failed")
		return
	}
	name := clampLen(pgtext.Text(strings.TrimSpace(body.Name)), 80)
	device, profileID, redeemed, err := store.RedeemExtensionPairingCode(r.Context(), pairingCodeHash(code), name,
		extensionTokenHash(token), prefix, extensionClientOf(r), time.Now().UTC().Add(extensionTokenLifetime))
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "token creation failed")
		return
	}
	if !redeemed {
		limiter.fail(time.Now())
		writePairingCodeInvalid(w)
		return
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"token": token, "device": device})
	h.notifyExtensionConnected(profileID, device)
}

func writePairingCodeInvalid(w http.ResponseWriter) {
	httputil.WriteProblem(w, nil, httputil.NewProblem(nil, http.StatusBadRequest, "pairing_code_invalid",
		"That pairing code is invalid, expired or already used. Get a new one from Linear Jobs."))
}

func newPairingCode() (string, error) {
	raw := make([]byte, pairingCodeLength)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	out := make([]byte, pairingCodeLength)
	for i, b := range raw {
		out[i] = pairingCodeAlphabet[int(b)%len(pairingCodeAlphabet)]
	}
	return string(out), nil
}

// normalizePairingCode reads a code the way Crockford base32 is read: case,
// hyphens and spaces do not matter, and I/L read as 1 and O as 0.
func normalizePairingCode(raw string) (string, bool) {
	var b strings.Builder
	for _, c := range strings.ToUpper(raw) {
		switch c {
		case '-', ' ':
			continue
		case 'I', 'L':
			c = '1'
		case 'O':
			c = '0'
		}
		if !strings.ContainsRune(pairingCodeAlphabet, c) {
			return "", false
		}
		b.WriteRune(c)
	}
	code := b.String()
	return code, len(code) == pairingCodeLength
}

func pairingCodeHash(code string) string {
	sum := sha256.Sum256([]byte("linear-jobs-pairing:" + code))
	return hex.EncodeToString(sum[:])
}

// notifyExtensionConnected emails the account that a browser was connected. A
// security notice, it goes straight to the account address rather than
// through the notification outbox, whose per-event preferences could mute it.
func (h *Handler) notifyExtensionConnected(profileID string, device ExtensionDevice) {
	mailer := h.ext.mailer
	if mailer == nil && h.mail != nil {
		mailer = h.mail
	}
	if mailer == nil || !mailer.Available() || profileID == "" {
		return
	}
	h.spawnBackgroundTask(newDeviceMailBudget, nil, "extension new-device email", []any{"device", device.ID}, func(ctx context.Context) {
		p, err := h.profileByID(ctx, profileID)
		if err != nil || p == nil || strings.TrimSpace(p.Email) == "" {
			return
		}
		if err := mailer.SendNotification(ctx, strings.TrimSpace(p.Email), extensionConnectedMail(mailer.AppBaseURL(), device)); err != nil {
			slog.WarnContext(ctx, "jobs: new extension device email failed", "device", device.ID, "error", err)
		}
	})
}

func extensionConnectedMail(base string, device ExtensionDevice) mail.NotificationData {
	build := device.ClientBuild
	if build == "" {
		build = "not reported"
	}
	when := device.CreatedAt.UTC().Format("Mon, Jan 2, 2006 at 15:04 UTC")
	return mail.NotificationData{
		Label:        "Security",
		Title:        "A browser was connected to Linear Jobs",
		Message:      "Job Companion in a browser named \"" + device.Name + "\" was connected to your Linear Jobs account on " + when + ". It can track applications and, if you allowed it, run AI Apply.",
		Hero:         mail.HeroSecurity,
		Tone:         "warning",
		Highlights:   []string{"Browser: " + device.Name, "Connected: " + when, "Build: " + build},
		ActionURL:    strings.TrimRight(base, "/") + "/jobs/settings#extension",
		ActionText:   "Manage connected browsers",
		CalloutTitle: "Not you?",
		CalloutBody:  "Revoke this browser from Linear Jobs settings and change your password.",
		Reason:       "You get this security notice whenever a browser is connected to your account.",
	}
}
