package jobs

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-job/access"
	"github.com/LinearBits/linear-job/jobs/policyrules"
)

type jobReportStore interface {
	ReportJob(ctx context.Context, profileID, jobID, reason, details string) (JobReport, error)
}

const (
	jobReportBurstLimit  = 10
	jobReportBurstWindow = time.Minute
	jobReportMaxDetails  = 1000
)

func (h *Handler) registerCredibilityRoutes(mux access.Router) {
	mux.HandleFunc("POST /api/jobs/jobs/{id}/report", h.handleReportJob)
}

// handleReportJob lets a signed-in member report a catalog posting as
// closed, a ghost, a scam, misleading, a duplicate or other. Reports raise
// the posting's ghost score; two members flag it user_reported.
func (h *Handler) handleReportJob(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.repo.(jobReportStore)
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "reports unavailable")
		return
	}
	var body struct {
		Reason  string `json:"reason"`
		Details string `json:"details"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	reason := strings.ToLower(strings.TrimSpace(body.Reason))
	if _, known := policyrules.ReportReasons[reason]; !known {
		httputil.WriteErr(w, http.StatusBadRequest, "reason must be one of closed, ghost, scam, misleading, duplicate, other")
		return
	}
	details := strings.TrimSpace(body.Details)
	if utf8.RuneCountInString(details) > jobReportMaxDetails {
		httputil.WriteErr(w, http.StatusBadRequest, "details must be at most 1000 characters")
		return
	}
	if !allowOAuthEndpoint("job-report", p.ID, jobReportBurstLimit, jobReportBurstWindow, time.Now()) {
		w.Header().Set("Retry-After", "60")
		httputil.WriteErr(w, http.StatusTooManyRequests, "too many reports; try again in a minute")
		return
	}
	report, err := store.ReportJob(r.Context(), p.ID, r.PathValue("id"), reason, details)
	switch {
	case errors.Is(err, errJobReportNotFound):
		httputil.WriteErr(w, http.StatusNotFound, "not found")
	case errors.Is(err, errJobReportLimit):
		w.Header().Set("Retry-After", "3600")
		httputil.WriteErr(w, http.StatusTooManyRequests, "daily report limit reached")
	case err != nil:
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "report failed")
	default:
		httputil.WriteJSON(w, http.StatusCreated, report)
	}
}
