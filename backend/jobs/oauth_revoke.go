package jobs

import (
	"context"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/clientip"
)

// handleOAuthRevoke revokes the app behind an access or refresh token. An
// unknown token answers 200, per RFC 7009; a failed revocation answers 503 so
// the client keeps the token and retries.
func (h *Handler) handleOAuthRevoke(w http.ResponseWriter, r *http.Request) {
	if !allowOAuthEndpoint("revoke_ip", clientip.LimitKey(r), 240, time.Minute, time.Now()) {
		oauthError(w, http.StatusTooManyRequests, "invalid_request", "too many revocation requests; try later")
		return
	}
	store, ok := h.oauth()
	if !ok {
		oauthError(w, http.StatusServiceUnavailable, "temporarily_unavailable", "revocation is unavailable; try again")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16*1024)
	if err := r.ParseForm(); err != nil {
		oauthError(w, http.StatusBadRequest, "invalid_request", "invalid form body")
		return
	}
	clientID := strings.TrimSpace(r.PostForm.Get("client_id"))
	if !allowOAuthEndpoint("revoke", oauthClientRateLimitKey(r, clientID), 60, time.Minute, time.Now()) {
		oauthError(w, http.StatusTooManyRequests, "invalid_request", "too many revocation requests; try later")
		return
	}
	token := strings.TrimSpace(r.PostForm.Get("token"))
	if token == "" {
		w.WriteHeader(http.StatusOK)
		return
	}
	if err := revokeOAuthToken(r.Context(), store, token, clientID); err != nil {
		slog.ErrorContext(r.Context(), "jobs: OAuth revocation failed", "error", err)
		oauthError(w, http.StatusServiceUnavailable, "temporarily_unavailable", "the token was not revoked; try again")
		return
	}
	w.WriteHeader(http.StatusOK)
}

func revokeOAuthToken(ctx context.Context, store oauthStore, token, clientID string) error {
	grant, err := store.LookupAccessToken(ctx, hashSecret(token))
	if err != nil {
		return err
	}
	if grant == nil {
		return store.RevokeByRefresh(ctx, hashSecret(token), clientID)
	}
	if clientID != "" && grant.ClientID != clientID {
		return nil
	}
	_, err = store.RevokeConnectedApp(ctx, grant.ProfileID, grant.ClientID)
	return err
}
