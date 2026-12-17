package jobs

import (
	"encoding/json"
	"net/http"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// requireSession allows any authenticated profile (including anonymous guests).
func (h *Handler) requireSession(w http.ResponseWriter, r *http.Request) (*jobcontract.Profile, bool) {
	p, code, msg := h.auth.ProfileFromRequest(r.Context(), r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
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
		httputil.WriteErr(w, http.StatusUnauthorized, "sign in required")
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
		httputil.WriteErr(w, http.StatusForbidden, "admin required")
		return nil, false
	}
	return p, true
}

// requireOwnedResume gates every résumé-scoped read. A match score is derived
// from résumé text, so it must never be readable by a caller who does not own
// the résumé — the browse endpoint is otherwise unauthenticated.
func (h *Handler) requireOwnedResume(w http.ResponseWriter, r *http.Request, resumeID string) bool {
	_, _, ok := h.ownedResume(w, r, resumeID)
	return ok
}

func (h *Handler) ownedResume(w http.ResponseWriter, r *http.Request, resumeID string) (*jobcontract.Profile, json.RawMessage, bool) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return nil, nil, false
	}
	if _, err := database.ParseUUID(resumeID); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid resumeId")
		return nil, nil, false
	}
	if h.resumes == nil {
		httputil.WriteErr(w, http.StatusNotFound, "resume not found")
		return nil, nil, false
	}
	mapping, found, err := h.resumes.ResumeMappingForOwner(r.Context(), resumeID, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return nil, nil, false
	}
	if !found {
		httputil.WriteErr(w, http.StatusNotFound, "resume not found")
		return nil, nil, false
	}
	return p, mapping, true
}
