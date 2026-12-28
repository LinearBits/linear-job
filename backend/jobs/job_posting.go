package jobs

import (
	"net/http"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

// handleGetPosting serves one posting by id: an employer's published role, or
// a posting the member captured. Shared role links open it signed out, so a
// missing session reads as a visitor who owns nothing.
func (h *Handler) handleGetPosting(w http.ResponseWriter, r *http.Request) {
	viewer := ""
	if p, code, msg := h.auth.ProfileFromRequest(r.Context(), r); code == 0 && p != nil {
		viewer = p.ID
	} else if code != 0 && code != http.StatusUnauthorized {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	id := r.PathValue("id")
	visible, err := h.jobVisibleTo(r.Context(), id, viewer)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "load failed")
		return
	}
	if !visible {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "posting not found")
		return
	}
	job, err := h.repo.GetJob(r.Context(), id)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "load failed")
		return
	}
	if job == nil || (job.OwnerProfileID != "" && job.OwnerProfileID != viewer) {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "posting not found")
		return
	}
	eligibility := job.applicationEligibility()
	job.ApplicationEligibility = &eligibility
	httputil.WriteJSON(w, http.StatusOK, job)
}
