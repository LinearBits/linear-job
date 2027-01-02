package jobs

import (
	"errors"
	"log/slog"
	"net/http"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

func (h *Handler) handleCancelAIApplyRun(w http.ResponseWriter, r *http.Request) {
	p, store, run, ok := h.aiApplyRunFromPath(w, r)
	if !ok {
		return
	}
	updated, err := h.cancelAIApplyRun(r.Context(), store, p.ID, run)
	if errors.Is(err, errEmailApplyDelivering) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", emailApplyDeliveringMessage)
		return
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "cancel failed")
		return
	}
	if updated == nil {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "this run already finished")
		return
	}
	h.PublishApplicationChange(r.Context(), p.ID, run.ApplicationID, ApplicationChangeSourceAIApply)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"run": updated})
}

func (h *Handler) handleRetryAIApplyRun(w http.ResponseWriter, r *http.Request) {
	p, store, run, ok := h.aiApplyRunFromPath(w, r)
	if !ok {
		return
	}
	if code, msg := h.requireEntitlement(r.Context(), p, jobcontract.FlagAutoApply); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	var body struct {
		ConfirmNotSubmitted bool `json:"confirmNotSubmitted"`
	}
	if !decodeOptionalJSONBody(w, r, &body) {
		return
	}
	if run.Reason == "resume_changed" {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "review the changed résumé, cancel this run and queue the job again")
		return
	}
	needsOutcomeReview := run.Reason == "uncertain-submit"
	for i := len(run.Steps) - 1; i >= 0; i-- {
		step := run.Steps[i]
		if step.Step == "retry" {
			break
		}
		if step.Step == "submit" || step.Step == "confirm" {
			needsOutcomeReview = true
			break
		}
	}
	if needsOutcomeReview && !body.ConfirmNotSubmitted {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "check the employer site and confirmation email before retrying")
		return
	}
	app, err := h.repo.GetApplication(r.Context(), run.ApplicationID, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if app == nil || app.Status != "saved" {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "this application is no longer waiting to be sent")
		return
	}
	if reason, err := h.applicationEligibilityReason(r.Context(), app.JobID, p.ID); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not verify job availability")
		return
	} else if reason != "" {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", reason)
		return
	}
	if _, err := h.creditBalance(r.Context(), p, h.monthlyApplyCredits(r.Context(), p)); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "credit balance unavailable")
		return
	}
	if !ensureAIApplyEnabledOrErr(w, r, r.Context(), store, p.ID) {
		return
	}
	updated, err := store.RequeueAIApplyRun(r.Context(), p.ID, run.ID, body.ConfirmNotSubmitted)
	if errors.Is(err, errAIApplyPossibleSubmit) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "check the employer site and confirmation email before retrying")
		return
	}
	if errors.Is(err, errAIApplyQueueCapacity) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", noApplicationCreditsMessage)
		return
	}
	if errors.Is(err, errAIApplyRunOpen) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", err.Error())
		return
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "retry failed")
		return
	}
	if updated == nil {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "only failed, canceled, or waiting runs can be retried")
		return
	}
	h.PublishApplicationChange(r.Context(), p.ID, run.ApplicationID, ApplicationChangeSourceAIApply)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"run": updated})
}

// handleCompleteAIApplyRun records that the candidate confirmed submission
// after a handoff or a lost post-submit result. A run that reached Submit
// spends its credit (CompleteAIApplyRun); a pure handoff spends none. A run
// whose submit is uncertain can be settled without Pro: it was sent, or not,
// while the plan still held AI Apply.
func (h *Handler) handleCompleteAIApplyRun(w http.ResponseWriter, r *http.Request) {
	p, store, run, ok := h.aiApplyRunFromPath(w, r)
	if !ok {
		return
	}
	if run.Status != aiRunNeedsUser || run.Reason != "uncertain-submit" {
		if code, msg := h.requireEntitlement(r.Context(), p, jobcontract.FlagAutoApply); code != 0 {
			httputil.WriteErrForRequest(w, r, code, "", msg)
			return
		}
	}
	if aiApplyStepsHavePossibleSubmit(run.Steps) {
		if err := h.ensureMonthlyCredits(r.Context(), p, h.monthlyApplyCredits(r.Context(), p)); err != nil {
			slog.WarnContext(r.Context(), "jobs: AI Apply monthly grant failed before completion", "profile", p.ID, "run", run.ID, "error", err)
		}
	}
	updated, err := store.CompleteAIApplyRun(r.Context(), p.ID, run.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "completion failed")
		return
	}
	if updated == nil {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "This run can no longer be marked finished. Check the application in your tracker instead.")
		return
	}
	updated = h.persistRunSubmissionProof(r.Context(), store, p.ID, updated, updated.ApplyURL, firstNonBlank(updated.Confirmation, "Candidate-confirmed submission"))
	h.PublishApplicationChange(r.Context(), p.ID, run.ApplicationID, ApplicationChangeSourceAIApply)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"run": updated})
}
