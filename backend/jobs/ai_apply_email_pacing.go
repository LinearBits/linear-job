package jobs

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"

	entitlement "github.com/LinearBits/linear-bits/shared/jobcontract"

	"github.com/LinearBits/linear-job/access"
)

// Email applications are paced like browser runs (see ai_apply_pacing.go):
// the same per-mode daily, hourly, per-employer and gap limits, and a gap
// between messages to one employer address across every customer. A send
// that may not go now becomes a queued email run with its hold; the email
// worker sends it once the hold passes. Email has no open-run caps.

type aiApplyEmailPacingStore interface {
	TakeAIApplySlot(ctx context.Context, profileID, origin, siteKey string, pacing *aiApplyClaimPacing) (*AIApplyHold, error)
	ReleaseAIApplyStart(ctx context.Context, profileID, siteKey string) error
	SetAIApplyRunHold(ctx context.Context, profileID, runID string, hold AIApplyHold) error
	ClaimDueAIApplyEmailRuns(ctx context.Context, limit int) ([]dueEmailRun, error)
}

// emailSiteKey paces by employer address: two employers on one mail host
// (say gmail.com) are different employers.
func emailSiteKey(employer string) string {
	return clampLen("email:"+strings.ToLower(strings.TrimSpace(employer)), 300)
}

// emailSendMayHaveLeft reports whether a send attempt could have reached the
// employer, so its pacing start must be kept.
func emailSendMayHaveLeft(err error) bool {
	return err == nil || errors.Is(err, errEmailApplyPending) || errors.Is(err, errEmailApplyNeedsReview)
}

// takeEmailSlot spends one pacing start for an email send now, or returns the
// hold. release gives the start back when the send was refused before
// anything left. Without pacing storage every send may go.
func (h *Handler) takeEmailSlot(ctx context.Context, profileID, origin, siteKey string) (*AIApplyHold, func(), error) {
	noop := func() {}
	cfg, _, paced := h.aiApplyPacing(ctx)
	store := h.storesView().aiApplyEmailPacingStore
	ok := store != nil
	if !paced || !ok {
		return nil, noop, nil
	}
	personal := 0
	if settingsStore := h.storesView().aiApplyStore; settingsStore != nil {
		settings, err := settingsStore.GetAIApplySettings(ctx, profileID)
		if err != nil {
			return nil, noop, err
		}
		personal = settings.DailyLimit
	}
	hold, err := store.TakeAIApplySlot(ctx, profileID, origin, siteKey, &aiApplyClaimPacing{Config: cfg, PersonalDaily: personal})
	if err != nil || hold != nil {
		return hold, noop, err
	}
	return nil, func() {
		if err := store.ReleaseAIApplyStart(context.WithoutCancel(ctx), profileID, siteKey); err != nil {
			slog.WarnContext(ctx, "jobs: AI Apply start release failed", "profile", profileID, "error", err)
		}
	}, nil
}

// deferEmailRun queues an email application that pacing held back.
func (h *Handler) deferEmailRun(ctx context.Context, store aiApplyStore, profileID, appID, jobID, origin, employer, siteKey string, hold AIApplyHold, initialGrant, queueMax int, confirmNotSubmitted bool) (AIApplyRun, bool, *aiApplySkip, error) {
	ok := h.storesView().aiApplyEmailPacingStore != nil
	if !ok {
		return AIApplyRun{}, false, nil, errors.New("email pacing unavailable")
	}
	// Reserved like a browser run, so concurrent queueing cannot promise more
	// credits or queued slots than the candidate has.
	run, created, err := store.ReserveAIApplyRun(ctx, AIApplyRunInput{
		ProfileID: profileID, ApplicationID: appID, JobID: jobID, Origin: origin, Channel: "email",
		Status: aiRunQueued, ApplyURL: "mailto:" + employer, ATSProvider: "email", SiteKey: siteKey,
		ConfirmNotSubmitted: confirmNotSubmitted, InitialHold: &hold,
	}, initialGrant, queueMax)
	if errors.Is(err, errAIApplyPossibleSubmit) {
		return AIApplyRun{}, false, &aiApplySkip{ID: appID, Reason: aiApplySkipPossibleSubmit}, nil
	}
	if errors.Is(err, errAIApplyQueueFull) {
		return AIApplyRun{}, false, &aiApplySkip{ID: appID, Reason: aiApplyQueueFullMessage}, nil
	}
	if errors.Is(err, errAIApplyQueueCapacity) {
		return AIApplyRun{}, false, &aiApplySkip{ID: appID, Reason: noApplicationCreditsMessage}, nil
	}
	if errors.Is(err, errAIApplyApplicationChanged) {
		return AIApplyRun{}, false, &aiApplySkip{ID: appID, Reason: "already applied"}, nil
	}
	return run, created, nil, err
}

// drainPacedEmailRuns sends deferred email applications whose hold passed.
func (h *Handler) drainPacedEmailRuns(ctx context.Context) {
	pacer := h.storesView().aiApplyEmailPacingStore
	ok := pacer != nil
	store := h.storesView().aiApplyStore
	ok2 := store != nil
	if !ok || !ok2 {
		return
	}
	due, err := pacer.ClaimDueAIApplyEmailRuns(ctx, emailApplyBatchLimit)
	if err != nil {
		slog.WarnContext(ctx, "jobs: AI Apply email pacing claim failed", "error", err)
		return
	}
	for _, d := range due {
		h.sendDeferredEmailRun(ctx, pacer, store, d)
	}
	if pruner := h.storesView().aiApplyStartsPruner; pruner != nil {
		if _, err := pruner.PruneAIApplyStarts(ctx, 5000); err != nil {
			slog.WarnContext(ctx, "jobs: AI Apply start prune failed", "error", err)
		}
	}
}

func (h *Handler) sendDeferredEmailRun(ctx context.Context, pacer aiApplyEmailPacingStore, store aiApplyStore, d dueEmailRun) {
	finish := func(status, reason, confirmation string, charged bool) *AIApplyRun {
		run, err := store.FinishAIApplyRun(ctx, d.ProfileID, d.ID, status, reason, confirmation, charged, []string{aiRunRunning}, aiApplyEmailPacer)
		if err != nil {
			slog.WarnContext(ctx, "jobs: AI Apply email run finish failed", "run", d.ID, "error", err)
		}
		if run != nil {
			h.PublishApplicationChange(ctx, d.ProfileID, d.ApplicationID, ApplicationChangeSourceAIApply)
		}
		return run
	}
	retryLater := func(check string, err error) {
		slog.WarnContext(ctx, "jobs: AI Apply email run held after a failed check", "run", d.ID, "check", check, "error", err)
		h.holdEmailRun(ctx, pacer, d, AIApplyHold{aiHoldSitePacing, time.Now().Add(aiApplyBusyRetry)})
	}
	settings, err := store.GetAIApplySettings(ctx, d.ProfileID)
	if err != nil {
		retryLater("settings", err)
		return
	}
	if !settings.Enabled {
		h.holdEmailRun(ctx, pacer, d, AIApplyHold{aiHoldModePaused, time.Now().Add(time.Hour)})
		return
	}
	p, err := h.profileByID(ctx, d.ProfileID)
	if errors.Is(err, errProfileNotFound) {
		finish(aiRunFailed, "profile unavailable", "", false)
		return
	}
	if err != nil {
		retryLater("profile", err)
		return
	}
	if code, msg := access.Require(ctx, h.engine, p, entitlement.FlagAutoApply); planRefusal(code) {
		finish(aiRunCanceled, "AI Apply is not included in your plan", "", false)
		return
	} else if code != 0 {
		retryLater("plan", errors.New(msg))
		return
	}
	// An application sent or tracked some other way since it was queued must
	// not spend a pacing slot or report a second "Applied".
	if app, err := h.repo.GetApplication(ctx, d.ApplicationID, d.ProfileID); err != nil {
		retryLater("application", err)
		return
	} else if app == nil {
		finish(aiRunCanceled, "application removed", "", false)
		return
	} else if app.Status != "saved" {
		finish(aiRunCanceled, "already applied", "", false)
		return
	}
	run, err := store.GetAIApplyRun(ctx, d.ProfileID, d.ID)
	if err != nil {
		retryLater("run", err)
		return
	}
	hold, release, err := h.takeEmailSlot(ctx, d.ProfileID, d.Origin, d.SiteKey)
	if err != nil {
		retryLater("pacing", err)
		return
	}
	if hold != nil {
		h.holdEmailRun(ctx, pacer, d, *hold)
		return
	}
	employer := strings.TrimPrefix(d.ApplyURL, "mailto:")
	sent, _, sendErr := h.applyApplicationByEmailWithOptions(ctx, p, d.ApplicationID, emailApplyOptions{
		Automatic: true, Run: run, HoldDraftLetter: true,
	})
	if !emailSendMayHaveLeft(sendErr) {
		release()
	}
	switch {
	case errors.Is(sendErr, errEmailApplyRunStopped):
		// Canceled while the email was being prepared; nothing was sent.
	case errors.Is(sendErr, errCoverLetterNeedsReview):
		if err := h.holdEmailRunForReview(ctx, store, d, run); err != nil {
			retryLater("review", err)
		}
	case sendErr == nil && sent != nil && sent.ApplyMethod != "email":
		finish(aiRunCanceled, "already applied", "", false)
	case sendErr == nil && sent != nil:
		// Delivery completion settles this run itself (and sends the
		// "Emailed application" notification); finish only if it has not.
		confirmation := "Emailed " + employer + " from your apply address with your résumé attached."
		run := finish(aiRunSubmitted, "", confirmation, true)
		if run == nil {
			run, _ = store.GetAIApplyRun(ctx, d.ProfileID, d.ID)
		}
		if run != nil && run.Status == aiRunSubmitted {
			h.persistRunSubmissionProof(ctx, store, d.ProfileID, run, d.ApplyURL, confirmation)
		}
	case errors.Is(sendErr, errEmailApplyNeedsReview):
		// Settled by the Email reviews resolution.
		finish(aiRunNeedsUser, "email-review", "", false)
	case errors.Is(sendErr, errEmailApplyPending):
		// The delivery retries on its own and settles this run when it lands.
		finish(aiRunNeedsUser, "email-pending", "", false)
	default:
		// The reason is shown to the candidate, and sendErr can wrap database
		// or provider text: it is logged, and only our own messages are shown.
		reason := "email application could not be sent"
		var unavailable *applicationUnavailableError
		var setup *emailApplySetupError
		switch {
		case sendErr == nil:
		case errors.As(sendErr, &setup):
			reason = setup.Error()
		case errors.As(sendErr, &unavailable):
			reason = clampLen(unavailable.Error(), 200)
		case sendErr.Error() == noApplicationCreditsMessage:
			reason = noApplicationCreditsMessage
		default:
			slog.WarnContext(ctx, "jobs: AI Apply email run failed", "run", d.ID, "error", sendErr)
			if detail := sendErr.Error(); strings.Contains(detail, "inbox") || strings.Contains(detail, "employer email") || strings.Contains(detail, "kit") {
				reason = emailApplyBadRequestMessage(detail)
			}
		}
		if run := finish(aiRunFailed, reason, "", false); run != nil {
			h.notifyRun(ctx, d.ProfileID, run, "AI Apply could not apply: "+run.JobTitle,
				"Retry it from AI Apply or apply yourself ("+reason+").")
		}
	}
}

// holdEmailRunForReview parks an email run until the candidate approves the
// cover letter AI wrote; the approval queues it again with that letter.
func (h *Handler) holdEmailRunForReview(ctx context.Context, store aiApplyStore, d dueEmailRun, run *AIApplyRun) error {
	learning, ok := h.learningStore()
	if !ok || run == nil {
		return errors.New("email review unavailable")
	}
	pending, err := h.answersForReview(ctx, learning, d.ProfileID, run, true)
	if err != nil {
		return err
	}
	if len(pending) == 0 {
		return errors.New("the cover letter changed while it was being checked")
	}
	_, err = h.stopRunForReview(ctx, store, d.ProfileID, run, aiApplyEmailPacer, pending)
	return err
}

func (h *Handler) holdEmailRun(ctx context.Context, pacer aiApplyEmailPacingStore, d dueEmailRun, hold AIApplyHold) {
	if err := pacer.SetAIApplyRunHold(ctx, d.ProfileID, d.ID, hold); err != nil {
		slog.WarnContext(ctx, "jobs: AI Apply email hold failed", "run", d.ID, "error", err)
	}
}
