package jobs

import (
	"context"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/safe"
)

const fitActivityTouchTimeout = 5 * time.Second

// applyBoardRequestExtras reads the board params this phase added into f:
// eligibleOnly, sponsorship and excludeClearance (defaulted from viewerID's
// applicant vault), payTransparency and the keyset cursor. It runs once f is
// otherwise complete, because a cursor is bound to the filters it came from.
// A non-empty string is the 400 message for a bad parameter.
func (h *Handler) applyBoardRequestExtras(r *http.Request, f *JobFilter, viewerID string) (*BoardEligibility, string) {
	q := r.URL.Query()
	choice, bad := parseEligibilityChoiceWithCitizenship(q.Get("eligibleOnly"), q.Get("sponsorship"), q.Get("excludeClearance"), q.Get("excludeCitizenship"))
	if bad != "" {
		return nil, bad
	}
	switch strings.ToLower(strings.TrimSpace(q.Get("payTransparency"))) {
	case "":
	case payTransparencyDisclosed:
		f.PayDisclosed = true
	default:
		return nil, "invalid payTransparency"
	}
	eligibility := applyEligibility(f, choice, h.viewerEligibility(r.Context(), viewerID))
	if cursor := strings.TrimSpace(q.Get("cursor")); cursor != "" {
		key, err := decodeBoardCursor(*f, cursor)
		if err != nil {
			return nil, "invalid cursor"
		}
		f.AfterKey, f.Offset = key, 0
	}
	return &eligibility, ""
}

// attachMatchCoverage adds "scored N of M" to the first page of a board read
// with a résumé, and marks the résumé as in use so score-on-ingest keeps it
// scored. Neither can fail the page.
func (h *Handler) attachMatchCoverage(ctx context.Context, page *JobsPage, f JobFilter) {
	if f.ResumeID == "" {
		return
	}
	h.touchFitResumeDetached(ctx, f.ResumeID, f.MutedBy)
	store, ok := h.repo.(matchCoverageStore)
	if !ok || f.Offset != 0 || len(f.AfterKey) > 0 {
		return
	}
	coverage, err := store.MatchCoverage(ctx, f.ResumeID, f.MutedBy)
	if err != nil {
		slog.Warn("jobs: match coverage failed", "resume", f.ResumeID, "error", err)
		return
	}
	page.MatchCoverage = &coverage
}

// touchFitResumeDetached records board use of an owned résumé off the request.
func (h *Handler) touchFitResumeDetached(ctx context.Context, resumeID, profileID string) {
	store, ok := h.repo.(fitActivityStore)
	if !ok || resumeID == "" || profileID == "" {
		return
	}
	detached, cancel := context.WithTimeout(context.WithoutCancel(ctx), fitActivityTouchTimeout)
	safe.Go(detached, "jobs.fit_resume_activity", func(ctx context.Context) {
		defer cancel()
		if err := store.TouchFitResumeActivity(ctx, resumeID, profileID); err != nil {
			slog.Debug("jobs: fit resume activity touch failed", "resume", resumeID, "error", err)
		}
	})
}
