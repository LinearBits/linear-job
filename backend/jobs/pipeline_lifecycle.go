package jobs

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"

	"github.com/LinearBits/linear-job/access"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// The tracker flags Applied and Interviewing rows quiet this long for a
// follow-up (and twice as long as stale), counted from pipeline activity, never
// updated_at.
const pipelineFollowUpQuietDays = 7

type PipelinePolicy struct {
	AutoClose      bool `json:"autoClose"`
	NoResponseDays int  `json:"noResponseDays"`
}

type pipelinePolicyStore interface {
	PipelinePolicy(context.Context, string) (PipelinePolicy, error)
	SavePipelinePolicy(context.Context, string, PipelinePolicy) error
	ReviewTentativeApplication(context.Context, string, string, string, string, string, *time.Time) (*Application, error)
}

func (h *Handler) handlePipelinePolicy(w http.ResponseWriter, r *http.Request) {
	owner, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store := h.storesView().pipelinePolicyStore
	ok = store != nil
	if !ok {
		httputil.WriteErrForRequest(w, r, 503, "", "pipeline settings unavailable")
		return
	}
	if r.Method == http.MethodPut {
		var p PipelinePolicy
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&p); err != nil || p.NoResponseDays < 14 || p.NoResponseDays > 365 {
			httputil.WriteErrForRequest(w, r, 400, "", "Choose 14–365 days")
			return
		}
		if err := store.SavePipelinePolicy(r.Context(), owner.ID, p); err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, 500, "Could not save pipeline settings")
			return
		}
	}
	p, err := store.PipelinePolicy(r.Context(), owner.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, 500, "Could not load pipeline settings")
		return
	}
	httputil.WriteJSON(w, 200, p)
}

func (h *Handler) RunPipelineLifecycleWorker(ctx context.Context, enabled access.Switch) {
	if h == nil || h.repo == nil {
		return
	}
	store := h.storesView().unansweredApplicationsCloser
	ok := store != nil
	if !ok {
		return
	}
	run := func() {
		if !enabled.On(ctx) {
			return
		}
		pass, cancel := context.WithTimeout(ctx, 45*time.Second)
		defer cancel()
		if pruner := h.storesView().expiredRecordsPruner; pruner != nil {
			if err := pruner.PruneExpiredRecords(pass); err != nil {
				slog.WarnContext(ctx, "jobs: retention pass failed", "error", err)
			}
		}
		// Drain the backlog a batch at a time until a short batch says it is
		// empty, so a large backlog does not take one batch per hour.
		for range maxCloseBatchesPerPass {
			closed, err := store.CloseUnansweredApplications(pass, time.Now().UTC())
			if err != nil {
				slog.WarnContext(ctx, "jobs: pipeline lifecycle pass failed", "error", err)
				return
			}
			if closed < closeBatchSize {
				return
			}
		}
	}
	run()
	ticker := time.NewTicker(time.Hour)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			run()
		}
	}
}

const (
	closeBatchSize         = 500
	maxCloseBatchesPerPass = 20
)

func (h *Handler) handleReviewTentative(w http.ResponseWriter, r *http.Request) {
	owner, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store := h.storesView().pipelinePolicyStore
	ok = store != nil
	if !ok {
		httputil.WriteErrForRequest(w, r, 503, "", "Review unavailable")
		return
	}
	if _, ok := database.ResourceUUID(r.PathValue("id")); !ok {
		httputil.WriteErrForRequest(w, r, 404, "", "Application not found")
		return
	}
	var input struct {
		Title     string     `json:"title"`
		Company   string     `json:"company"`
		Status    string     `json:"status"`
		AppliedAt *time.Time `json:"appliedAt"`
	}
	if err := decodeStorableJSON(http.MaxBytesReader(w, r.Body, 8192), &input); err != nil {
		httputil.WriteErrForRequest(w, r, 400, "", "Invalid review")
		return
	}
	input.Title = strings.TrimSpace(input.Title)
	input.Company = strings.TrimSpace(input.Company)
	if input.Title == "" || len(input.Title) > 300 || input.Company == "" || len(input.Company) > 300 || !applicationStatuses[input.Status] || input.Status == "tentative" {
		httputil.WriteErrForRequest(w, r, 400, "", "Confirm a role, company and stage")
		return
	}
	if input.Status != "saved" && (input.AppliedAt == nil || input.AppliedAt.After(time.Now().Add(time.Minute))) {
		httputil.WriteErrForRequest(w, r, 400, "", "Confirm the actual application date")
		return
	}
	if input.Status == "saved" {
		input.AppliedAt = nil
	}
	undoDailyJob, err := h.takeDailyJob(r.Context(), owner, applicationJobRef(r.PathValue("id")))
	if writeDailyJobLimit(w, err) {
		return
	}
	app, err := store.ReviewTentativeApplication(r.Context(), owner.ID, r.PathValue("id"), input.Title, input.Company, input.Status, input.AppliedAt)
	if err != nil || app == nil {
		undoDailyJob()
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, 500, "Could not confirm application")
		return
	}
	if app == nil {
		httputil.WriteErrForRequest(w, r, 409, "", "Application is no longer tentative; refresh the pipeline")
		return
	}
	h.attachApplicationFits(r.Context(), owner.ID, []*Application{app})
	h.publishApplication(owner.ID, app, ApplicationChangeSourceWeb)
	httputil.WriteJSON(w, 200, map[string]any{"application": app})
}
