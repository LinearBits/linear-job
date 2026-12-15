package jobs

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/jobs/ingest"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

func (h *Handler) handleAdminRunDedupeSweep(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	// The panel shows the sweep's report, so it runs in the request, but on a
	// bounded context of its own: a closed tab does not stop it half way, and
	// a second click while it runs is refused.
	bg := h.backgroundTasks()
	if !bg.dedupeSweepRunning.CompareAndSwap(false, true) {
		httputil.WriteErr(w, http.StatusConflict, "a duplicate sweep is already running")
		return
	}
	defer bg.dedupeSweepRunning.Store(false)
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), dedupeSweepTimeout)
	defer cancel()
	report, err := ingest.RunDedupeSweep(ctx, repo.db, 2000)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "dedupe sweep failed")
		return
	}
	h.invalidateMarketCaches()
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"report": report})
}

// dedupeSweepTimeout bounds one operator-run duplicate sweep.
const dedupeSweepTimeout = 4 * time.Minute

// writeDedupeErr answers a refused merge or split with the operator's own
// reason (400, or 409 when the catalog's state refuses it), a missing job or
// company with 404, and anything else as a logged 500.
func writeDedupeErr(w http.ResponseWriter, err error) {
	var refused *ingest.RefusedChange
	switch {
	case errors.Is(err, ingest.ErrJobNotFound):
		httputil.WriteErr(w, http.StatusNotFound, "job not found")
	case errors.Is(err, ingest.ErrCompanyNotFound):
		httputil.WriteErr(w, http.StatusNotFound, "company not found")
	case errors.As(err, &refused) && refused.Conflict:
		httputil.WriteErr(w, http.StatusConflict, refused.Reason)
	case errors.As(err, &refused):
		httputil.WriteErr(w, http.StatusBadRequest, refused.Reason)
	default:
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "the change failed")
	}
}

func (h *Handler) handleAdminMergeJobs(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	var body struct {
		WinnerID string `json:"winnerId"`
		ChildID  string `json:"childId"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if err := ingest.MergeJobsManual(r.Context(), repo.db, strings.TrimSpace(body.WinnerID), strings.TrimSpace(body.ChildID)); err != nil {
		writeDedupeErr(w, err)
		return
	}
	h.invalidateMarketCaches()
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (h *Handler) handleAdminSplitDuplicateJob(w http.ResponseWriter, r *http.Request) {
	adminUser, ok := h.requireAdmin(w, r)
	if !ok {
		return
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	var body struct {
		WinnerID string `json:"winnerId"`
		ChildID  string `json:"childId"`
		Reason   string `json:"reason"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	actor := "admin"
	if adminUser != nil && adminUser.Email != "" {
		actor = adminUser.Email
	}
	if err := ingest.SplitDuplicateJob(r.Context(), repo.db, strings.TrimSpace(body.WinnerID), strings.TrimSpace(body.ChildID), strings.TrimSpace(body.Reason), actor); err != nil {
		writeDedupeErr(w, err)
		return
	}
	h.invalidateMarketCaches()
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (h *Handler) handleAdminMergeCompanies(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	var body struct {
		KeepID  string `json:"keepId"`
		MergeID string `json:"mergeId"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	res, err := ingest.MergeCompanies(r.Context(), repo.db, strings.TrimSpace(body.KeepID), strings.TrimSpace(body.MergeID))
	if err != nil {
		writeDedupeErr(w, err)
		return
	}
	h.invalidateMarketCaches()
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"result": res})
}
