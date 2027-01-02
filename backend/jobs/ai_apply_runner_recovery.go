package jobs

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// aiApplyInFlightCheckDays is how far back a claim looks for another run of
// the same role in flight when the reapply cooldown is off.
const aiApplyInFlightCheckDays = 1

type aiApplyLateSubmitStore interface {
	SubmitLateRunnerAIApplyRun(ctx context.Context, profileID, id, runnerID, confirmation string) (*AIApplyRun, bool, error)
}

type aiApplyInterruptedRequeueStore interface {
	RequeueInterruptedAIApplyRun(ctx context.Context, profileID, runID, runnerID string) (*AIApplyRun, error)
}

type aiApplyClaimPriorStore interface {
	ListAIApplyClaimPriors(ctx context.Context, profileID, runID string, since time.Time) ([]priorSubmittedRow, error)
}

const (
	// aiApplyInterruptedReason is the runner's reason when Chrome restarted
	// the extension mid-application.
	aiApplyInterruptedReason      = "interrupted"
	aiApplyDuplicateSentReason    = "already applied to this role"
	aiApplyDuplicateRunningReason = "another AI Apply run is already applying to this role"
	aiApplyDuplicateCheckFailed   = "Could not check for an earlier application to this role. Retry later."
	aiApplyClaimPriorInProgress   = "in_progress"
)

// runnerFinishRun loads the path's run for a finish in any status: a late
// submitted report (lateRunnerSubmit) may find it released.
func (h *Handler) runnerFinishRun(w http.ResponseWriter, r *http.Request, store aiApplyStore, profileID string) (*AIApplyRun, bool) {
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid run id")
		return nil, false
	}
	run, err := store.GetAIApplyRun(r.Context(), profileID, id)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "run query failed")
		return nil, false
	}
	if run == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return nil, false
	}
	return run, true
}

// runnerMayFinish is runnerRun's status check plus runnerHoldsActiveLease.
func runnerMayFinish(w http.ResponseWriter, r *http.Request, run *AIApplyRun, runnerID string) bool {
	if run.Status != aiRunRunning && run.Status != aiRunNeedsUser {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "this run is "+run.Status)
		return false
	}
	return runnerHoldsActiveLease(w, r, run, runnerID)
}

// lateRunnerSubmit reports whether a submitted finish is the run's own
// runner reporting success after its lease lapsed: the run still names that
// runner (nobody claimed it since) and is running on a lapsed lease, back in
// the queue, waiting as uncertain-submit, or timed out.
// SubmitLateRunnerAIApplyRun re-checks all of it under the row lock.
func lateRunnerSubmit(store aiApplyStore, run *AIApplyRun, runnerID string, now time.Time) bool {
	if _, ok := store.(aiApplyLateSubmitStore); !ok || runnerID == "" || run.runnerID != clampLen(runnerID, 100) || run.Channel != "browser" {
		return false
	}
	switch run.Status {
	case aiRunRunning:
		return run.LeaseExpiresAt == nil || !run.LeaseExpiresAt.After(now)
	case aiRunQueued:
		return true
	case aiRunNeedsUser:
		return run.Reason == "uncertain-submit"
	case aiRunFailed:
		return run.Reason == "timeout"
	}
	return false
}

// requeueInterruptedRun queues again a run the browser dropped before Submit
// (the caller has ruled out a possible submit). Nil when it is out of attempts
// or the lease moved on, so the caller fails it.
func (h *Handler) requeueInterruptedRun(ctx context.Context, profileID string, run *AIApplyRun, runnerID string) *AIApplyRun {
	store := h.storesView().aiApplyInterruptedRequeueStore
	ok := store != nil
	if !ok {
		return nil
	}
	requeued, err := store.RequeueInterruptedAIApplyRun(ctx, profileID, run.ID, runnerID)
	if err != nil {
		slog.WarnContext(ctx, "jobs: AI Apply interrupted requeue failed", "run", run.ID, "error", err)
		return nil
	}
	return requeued
}

// returnUncheckedRun answers a claim whose pre-apply check could not run: the
// run goes back in the queue, and fails with reason only once out of attempts.
func (h *Handler) returnUncheckedRun(ctx context.Context, w http.ResponseWriter, r *http.Request, store aiApplyStore, profileID, runnerID string, run *AIApplyRun, reason string, checkErr error) {
	if h.requeueInterruptedRun(ctx, profileID, run, runnerID) == nil {
		h.closeUnavailableRun(ctx, store, profileID, run, runnerID, aiRunFailed, reason)
	} else {
		h.releaseRunStart(ctx, profileID, run)
	}
	httputil.LogAndWriteErrForRequest(w, r, checkErr, http.StatusServiceUnavailable, "could not check the next application; try again shortly")
}

// claimDuplicateReason re-runs the reapply check when a runner claims a run,
// so two saved copies of one role cannot both be submitted: it compares the
// application with ones sent since the run was created and with other runs
// that started before it and are running, or may have submitted. A reapply
// cooldown of 0 turns off only the first comparison. It returns the reason
// to cancel the run with, or "" to go ahead; a failed check returns
// aiApplyDuplicateCheckFailed and the error.
func (h *Handler) claimDuplicateReason(ctx context.Context, profileID string, cooldownDays int, run *AIApplyRun, app *Application) (string, error) {
	if app == nil || run == nil {
		return "", nil
	}
	history, err := h.claimHistory(ctx, profileID, run.ID, cooldownDays, time.Now().UTC())
	if err != nil {
		return aiApplyDuplicateCheckFailed, err
	}
	conflict := history.match(applicationReapplyTarget(app))
	switch {
	case conflict == nil:
		return "", nil
	case conflict.PriorStatus == aiApplyClaimPriorInProgress:
		return aiApplyDuplicateRunningReason, nil
	}
	return aiApplyDuplicateSentReason, nil
}
