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
	store := h.storesView().aiApplySweepStore
	ok := store != nil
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
		slog.WarnContext(ctx, "jobs: AI Apply lease sweep failed", "error", err)
	}
	expired, err := store.ExpireWaitingAIApplyRuns(ctx)
	if err != nil {
		slog.WarnContext(ctx, "jobs: AI Apply needs-user expiry failed", "error", err)
	}
	// The runs have already moved, so the candidate hears about them even when
	// this pass is out of time or the server is shutting down.
	notifyCtx, cancelNotify := context.WithTimeout(context.WithoutCancel(ctx), aiApplySweepTimeout)
	defer cancelNotify()
	for _, swept := range append(released, expired...) {
		h.notifySweptRun(notifyCtx, swept)
	}
	h.sendNeedsYouDigests(ctx)
}

type aiApplyProfileReleaseStore interface {
	ReleaseProfileExpiredAIApplyRuns(ctx context.Context, profileID string) ([]aiApplySweptRun, error)
}

// releaseExpiredAIApplyRuns releases the profile's lapsed leases when it calls
// in, and tells the candidate about each run it moved as the sweep would.
func (h *Handler) releaseExpiredAIApplyRuns(ctx context.Context, store aiApplyStore, profileID string) error {
	release, ok := store.(aiApplyProfileReleaseStore)
	if !ok {
		return store.ReleaseExpiredAIApplyRuns(ctx, profileID)
	}
	swept, err := release.ReleaseProfileExpiredAIApplyRuns(ctx, profileID)
	for _, run := range swept {
		h.notifySweptRun(context.WithoutCancel(ctx), run)
	}
	return err
}

// notifySweptRun publishes the change and tells the candidate what the sweep
// did to a run. A run put back in the queue needs nothing from them.
func (h *Handler) notifySweptRun(ctx context.Context, swept aiApplySweptRun) {
	h.PublishApplicationChange(ctx, swept.ProfileID, swept.ApplicationID, ApplicationChangeSourceAIApply)
	run := &AIApplyRun{ID: swept.RunID, ApplicationID: swept.ApplicationID, JobID: swept.JobID}
	title := firstNonBlank(swept.JobTitle, "an application")
	company := firstNonBlank(normalizeRunCompany(swept.JobCompany, swept.ApplyURL), "the employer")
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
