package jobs

import (
	"context"
	"log/slog"
	"strconv"
	"time"

	"github.com/LinearBits/linear-job/access"
)

const (
	aiApplySweepInterval = time.Minute
	aiApplySweepTimeout  = 30 * time.Second
)

type aiApplySweepStore interface {
	ReleaseAllExpiredAIApplyRuns(ctx context.Context) ([]aiApplySweptRun, error)
	ExpireWaitingAIApplyRuns(ctx context.Context) ([]aiApplySweptRun, error)
}

type aiApplyCreditHoldCounter interface {
	CountAIApplyCreditHolds(ctx context.Context, profileID string) (int, error)
}

// RunAIApplySweepWorker releases lapsed runner leases for every profile each
// minute, rather than only when that profile next calls in, and fails runs
// that waited on the candidate past aiApplyNeedsUserExpiryDays, so neither
// holds a credit forever. The candidate hears about each run it moves.
func (h *Handler) RunAIApplySweepWorker(ctx context.Context, enabled access.Switch) {
	if h == nil || h.repo == nil {
		return
	}
	store, ok := h.repo.(aiApplySweepStore)
	if !ok {
		return
	}
	pass := func() {
		if enabled.On(ctx) {
			h.sweepAIApplyRuns(ctx, store)
		}
	}
	pass()
	ticker := time.NewTicker(aiApplySweepInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			pass()
		}
	}
}

func (h *Handler) sweepAIApplyRuns(ctx context.Context, store aiApplySweepStore) {
	ctx, cancel := context.WithTimeout(ctx, aiApplySweepTimeout)
	defer cancel()
	released, err := store.ReleaseAllExpiredAIApplyRuns(ctx)
	if err != nil {
		slog.Warn("jobs: AI Apply lease sweep failed", "error", err)
	}
	expired, err := store.ExpireWaitingAIApplyRuns(ctx)
	if err != nil {
		slog.Warn("jobs: AI Apply needs-user expiry failed", "error", err)
	}
	for _, swept := range append(released, expired...) {
		h.notifySweptRun(ctx, swept)
	}
}

// notifySweptRun tells the candidate what the sweep did to a run. A run put
// back in the queue needs nothing from them.
func (h *Handler) notifySweptRun(ctx context.Context, swept aiApplySweptRun) {
	run := &AIApplyRun{ID: swept.RunID, ApplicationID: swept.ApplicationID, JobID: swept.JobID}
	title := firstNonBlank(swept.JobTitle, "an application")
	company := firstNonBlank(swept.JobCompany, "the employer")
	switch {
	case swept.Status == aiRunNeedsUser:
		h.notifyRun(ctx, swept.ProfileID, run, "AI Apply needs you: "+title,
			"AI Apply stopped hearing from your browser at "+company+" ("+needsUserCopy(swept.Reason)+").")
	case swept.Status == aiRunFailed && swept.Reason == aiApplyNeedsUserExpiredReason:
		h.notifyRun(ctx, swept.ProfileID, run, "AI Apply stopped waiting: "+title,
			"It waited "+strconv.Itoa(aiApplyNeedsUserExpiryDays)+" days for you, so its credit is free again. Retry it from AI Apply or apply yourself.")
	case swept.Status == aiRunFailed:
		h.notifyRun(ctx, swept.ProfileID, run, "AI Apply could not apply: "+title, failedRunBody(false, swept.Reason))
	}
}
