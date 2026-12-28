package jobs

import (
	"context"
	"log/slog"
	"time"
)

type aiApplySubmitFunc func(ctx context.Context, profileID, id, runnerID, confirmation string) (*AIApplyRun, bool, error)

// lateSubmitFallback is the late submit for a browser run its runner still
// owns, or nil.
func lateSubmitFallback(store aiApplyStore, run *AIApplyRun, runnerID string) aiApplySubmitFunc {
	late, ok := store.(aiApplyLateSubmitStore)
	if !ok || runnerID == "" || run.runnerID != clampLen(runnerID, 100) || run.Channel != "browser" {
		return nil
	}
	return late.SubmitLateRunnerAIApplyRun
}

func (h *Handler) finishSubmittedRun(ctx context.Context, store aiApplyStore, profileID string, run *AIApplyRun, runnerID, confirmation, confirmationURL, confirmationSnippet string, late bool) (*AIApplyRun, error) {
	// A run that crosses into a new calendar month spends that month's grant.
	if p, err := h.profileByID(ctx, profileID); err != nil {
		slog.WarnContext(ctx, "jobs: AI Apply profile lookup failed before submit", "profile", profileID, "run", run.ID, "error", err)
	} else if err := h.ensureMonthlyCredits(ctx, p, h.monthlyApplyCredits(ctx, p)); err != nil {
		slog.WarnContext(ctx, "jobs: AI Apply monthly grant failed before submit", "profile", profileID, "run", run.ID, "error", err)
	}
	// The submit and its credit charge commit together (see
	// SubmitRunnerAIApplyRun), so an apply can never go out unpaid because a
	// separate charge call failed afterwards.
	// Live or late is decided again by the database's clock: a submit at the
	// lease boundary, or across clock skew, that misses one path tries the
	// other rather than being lost and applied again.
	submit, fallback := store.SubmitRunnerAIApplyRun, lateSubmitFallback(store, run, runnerID)
	if late {
		submit, fallback = fallback, store.SubmitRunnerAIApplyRun
	}
	updated, claimed, err := submit(ctx, profileID, run.ID, runnerID, confirmation)
	if err == nil && updated == nil && fallback != nil {
		updated, claimed, err = fallback(ctx, profileID, run.ID, runnerID, confirmation)
	}
	if err != nil {
		return nil, err
	}
	if updated == nil {
		return nil, nil
	}
	if claimed && !updated.CreditCharged {
		// Only reachable when the balance was spent outside the run's
		// reservation; the employer already has the application.
		slog.WarnContext(ctx, "jobs: AI Apply submit found no credit to spend", "profile", profileID, "run", run.ID)
	}
	// Proof and notification must not die with the runner's request.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
	defer cancel()
	updated = h.persistRunSubmissionProof(ctx, store, profileID, updated, confirmationURL, confirmationSnippet)
	h.notifyRun(ctx, profileID, run, "Applied: "+run.JobTitle,
		"AI Apply submitted your application to "+firstNonBlank(run.JobCompany, "the employer")+" from your apply address.")
	return updated, nil
}
