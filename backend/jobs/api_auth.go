package jobs

import (
	"net/http"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// requireSession allows any authenticated profile (including anonymous guests).
func (h *Handler) requireSession(w http.ResponseWriter, r *http.Request) (*jobcontract.Profile, bool) {
	p, code, msg := h.auth.ProfileFromRequest(r.Context(), r)
	if code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return nil, false
	}
	return p, true
}

// requireSignedIn rejects missing sessions and anonymous guest profiles.
func (h *Handler) requireSignedIn(w http.ResponseWriter, r *http.Request) (*jobcontract.Profile, bool) {
	p, ok := h.requireSession(w, r)
	if !ok {
		return nil, false
	}
	if p == nil || p.IsAnonymous {
		httputil.WriteErrForRequest(w, r, http.StatusUnauthorized, "", "sign in required")
		return nil, false
	}
	return p, true
}

func (h *Handler) requireAdmin(w http.ResponseWriter, r *http.Request) (*jobcontract.Profile, bool) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return nil, false
	}
	if !p.CanManageJobSources() {
		httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", "admin required")
		return nil, false
	}
	return p, true
}
