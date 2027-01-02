package jobs

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const aiApplyBatchActionMax = 50

// AIApplyBatchFailure reports one run that could not complete in a batch request.
type AIApplyBatchFailure struct {
	ID    string `json:"id"`
	Error string `json:"error"`
}

// AIApplyBatchResponse is returned by POST /api/jobs/ai-apply/runs/batch.
type AIApplyBatchResponse struct {
	Action    string                `json:"action"`
	Succeeded []string              `json:"succeeded"`
	Failed    []AIApplyBatchFailure `json:"failed"`
	Runs      []AIApplyRun          `json:"runs"`
}

type aiApplyPriorityStore interface {
	PrioritizeAIApplyRun(ctx context.Context, profileID, runID string) (*AIApplyRun, error)
}

func runNeedsOutcomeReview(run *AIApplyRun) bool {
	if run == nil {
		return false
	}
	if run.Reason == "uncertain-submit" {
		return true
	}
	for i := len(run.Steps) - 1; i >= 0; i-- {
		step := run.Steps[i]
		if step.Step == "retry" {
			break
		}
		if step.Step == "submit" || step.Step == "confirm" {
			return true
		}
	}
	return false
}

// handleBatchAIApplyRuns executes bulk cancel, retry, or prioritize across up
// to 50 owned runs, returning partial successes and explicit per-run reasons.
func (h *Handler) handleBatchAIApplyRuns(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok || h.refuseWhileImpersonating(w, r) {
		return
	}
	store, ok := h.aiApplyStore(w, r)
	if !ok {
		return
	}
	var body struct {
		Action string   `json:"action"`
		RunIDs []string `json:"runIds"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	action := strings.ToLower(strings.TrimSpace(body.Action))
	if action != "cancel" && action != "retry" && action != "prioritize" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "action must be cancel, retry, or prioritize")
		return
	}
	if action != "cancel" {
		if code, msg := h.requireEntitlement(ctx, p, jobcontract.FlagAutoApply); code != 0 {
			httputil.WriteErrForRequest(w, r, code, "", msg)
			return
		}
	}
	if len(body.RunIDs) == 0 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "runIds required")
		return
	}
	if len(body.RunIDs) > aiApplyBatchActionMax {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "at most 50 runs can be updated at once")
		return
	}
	uniqueIDs := make([]string, 0, len(body.RunIDs))
	seen := make(map[string]bool, len(body.RunIDs))
	for _, raw := range body.RunIDs {
		id := strings.TrimSpace(raw)
		if id == "" || seen[id] {
			continue
		}
		if _, err := database.ParseUUID(id); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid run id")
			return
		}
		seen[id] = true
		uniqueIDs = append(uniqueIDs, id)
	}
	if len(uniqueIDs) == 0 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "runIds required")
		return
	}

	if action == "retry" {
		if _, err := h.creditBalance(ctx, p, h.monthlyApplyCredits(ctx, p)); err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "credit balance unavailable")
			return
		}
		if !ensureAIApplyEnabledOrErr(w, r, ctx, store, p.ID) {
			return
		}
	}

	resp := AIApplyBatchResponse{
		Action:    action,
		Succeeded: []string{},
		Failed:    []AIApplyBatchFailure{},
		Runs:      []AIApplyRun{},
	}

	// Prioritize in reverse order so the first selected run lands at the very top.
	orderedIDs := uniqueIDs
	if action == "prioritize" && len(uniqueIDs) > 1 {
		orderedIDs = make([]string, len(uniqueIDs))
		for i, id := range uniqueIDs {
			orderedIDs[len(uniqueIDs)-1-i] = id
		}
	}

	for _, id := range orderedIDs {
		run, err := store.GetAIApplyRun(ctx, p.ID, id)
		if err != nil {
			resp.Failed = append(resp.Failed, AIApplyBatchFailure{ID: id, Error: "could not load run"})
			continue
		}
		if run == nil {
			resp.Failed = append(resp.Failed, AIApplyBatchFailure{ID: id, Error: "not found"})
			continue
		}
		updated, failure := h.executeBatchRunAction(ctx, store, p.ID, run, action)
		if failure != "" {
			resp.Failed = append(resp.Failed, AIApplyBatchFailure{ID: id, Error: failure})
		} else {
			resp.Succeeded = append(resp.Succeeded, updated.ID)
		}
		if updated == nil {
			continue
		}
		resp.Runs = append(resp.Runs, *updated)
		h.PublishApplicationChange(ctx, p.ID, updated.ApplicationID, ApplicationChangeSourceAIApply)
	}

	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, resp)
}

// executeBatchRunAction returns the changed run, a failure text, or both when a
// cancel left the run waiting for the candidate instead.
func (h *Handler) executeBatchRunAction(ctx context.Context, store aiApplyStore, profileID string, run *AIApplyRun, action string) (*AIApplyRun, string) {
	switch action {
	case "cancel":
		updated, err := h.cancelAIApplyRun(ctx, store, profileID, run)
		switch {
		case errors.Is(err, errEmailApplyDelivering):
			return nil, emailApplyDeliveringMessage
		case err != nil:
			return nil, "cancel failed"
		case updated == nil:
			return nil, "this run already finished"
		case updated.Status == aiRunCanceled:
			return updated, ""
		case updated.Reason == "email-review":
			return updated, "delivery stopped; confirm in Email reviews whether the email was sent"
		}
		return updated, "this application may already have been submitted; check the employer site, then mark it finished or retry"

	case "retry":
		if run.Channel != "browser" {
			return nil, "email runs are resolved from email review"
		}
		if run.Reason == aiApplyReviewReason {
			return nil, "approve written answers individually before submitting"
		}
		if run.Reason == "resume_changed" {
			return nil, "review the changed résumé, cancel this run and queue the job again"
		}
		if runNeedsOutcomeReview(run) {
			return nil, "review outcome individually before retrying"
		}
		app, err := h.repo.GetApplication(ctx, run.ApplicationID, profileID)
		if err != nil {
			return nil, "could not read application"
		}
		if app == nil || app.Status != "saved" {
			return nil, "this application is no longer waiting to be sent"
		}
		if reason, err := h.applicationEligibilityReason(ctx, app.JobID, profileID); err != nil {
			return nil, "could not verify job availability"
		} else if reason != "" {
			return nil, reason
		}
		updated, err := store.RequeueAIApplyRun(ctx, profileID, run.ID, false)
		switch {
		case errors.Is(err, errAIApplyPossibleSubmit):
			return nil, "review outcome individually before retrying"
		case errors.Is(err, errAIApplyQueueCapacity):
			return nil, noApplicationCreditsMessage
		case errors.Is(err, errAIApplyRunOpen):
			return nil, err.Error()
		case err != nil:
			return nil, "retry failed"
		case updated == nil:
			return nil, "only failed, canceled, or waiting runs can be retried"
		}
		return updated, ""

	case "prioritize":
		if run.Status != aiRunQueued {
			return nil, "only queued runs can be prioritized"
		}
		if run.Channel == "email" {
			return nil, "email applications are sent when their wait ends and cannot be moved"
		}
		pStore := h.storesView().aiApplyPriorityStore
		ok := pStore != nil
		if !ok {
			return nil, "queue prioritization is unavailable"
		}
		updated, err := pStore.PrioritizeAIApplyRun(ctx, profileID, run.ID)
		if err != nil {
			return nil, "prioritize failed"
		}
		if updated == nil {
			return nil, "only queued runs can be prioritized"
		}
		return updated, ""
	default:
		return nil, "unsupported action"
	}
}

const emailApplyDeliveringMessage = "This email is already being delivered"

type aiApplyEmailCancelStore interface {
	CancelEmailAIApplyRun(ctx context.Context, profileID, runID, reason string) (*AIApplyRun, error)
}

// cancelAIApplyRun cancels an open run for the candidate. A run that may have
// reached the employer comes back as needs_user instead of canceled: see
// FinishAIApplyRun and CancelEmailAIApplyRun.
func (h *Handler) cancelAIApplyRun(ctx context.Context, store aiApplyStore, profileID string, run *AIApplyRun) (*AIApplyRun, error) {
	if run.Channel != "email" {
		return store.FinishAIApplyRun(ctx, profileID, run.ID, aiRunCanceled, "canceled by you", "", false,
			[]string{aiRunQueued, aiRunRunning, aiRunNeedsUser}, "")
	}
	emails := h.storesView().aiApplyEmailCancelStore
	ok := emails != nil
	if !ok {
		return nil, errors.New("email runs cannot be canceled here")
	}
	return emails.CancelEmailAIApplyRun(ctx, profileID, run.ID, canceledByCandidate)
}
