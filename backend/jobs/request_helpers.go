package jobs

import (
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// requireMember authenticates a signed-in non-anonymous member.
func (h *Handler) requireMember(w http.ResponseWriter, r *http.Request) (*jobcontract.Profile, bool) {
	return h.requireSignedIn(w, r)
}

// requireMemberWrite authenticates a signed-in member and blocks support
// impersonation for mutations that belong strictly to the account owner.
func (h *Handler) requireMemberWrite(w http.ResponseWriter, r *http.Request) (*jobcontract.Profile, bool) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return nil, false
	}
	if h.impersonating(r.Context()) {
		httputil.WriteErrForRequest(w, r, http.StatusForbidden, "impersonation_forbidden",
			"This action must be performed from the member's own session.")
		return nil, false
	}
	return p, true
}

// requirePathUUID extracts and validates a UUID path segment, writing 400 on failure.
func requirePathUUID(w http.ResponseWriter, r *http.Request, param, label string) (string, bool) {
	id := strings.TrimSpace(r.PathValue(param))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "invalid_id", "invalid "+label)
		return "", false
	}
	return id, true
}

// writeNoStoreJSON emits a private non-cached JSON response.
func writeNoStoreJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, status, payload)
}

// requireStoreCap resolves an elastic store capability or answers 503.
func requireStoreCap[T any](h *Handler, w http.ResponseWriter, r *http.Request, unavailableMsg string) (T, bool) {
	capStore, ok := storeCapability[T](h)
	if !ok {
		if unavailableMsg == "" {
			unavailableMsg = "feature store is temporarily unavailable"
		}
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "store_unavailable", unavailableMsg)
		var zero T
		return zero, false
	}
	return capStore, true
}
