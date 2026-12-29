package jobs

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgtype"
)

type aiApplySkip struct {
	ID       string           `json:"id"`
	Title    string           `json:"title,omitempty"`
	Reason   string           `json:"reason"`
	Conflict *ReapplyConflict `json:"conflict,omitempty"`
}

type aiApplyGrantCache struct {
	allotment int
	ready     bool
}

func uniqueAIApplyIDs(ids []string) []string {
	seen := make(map[string]bool, len(ids))
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		key := strings.ToLower(id)
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, id)
	}
	return out
}

// handleQueueAIApply queues jobs (by job id) or tracked applications for AI Apply.
func (h *Handler) handleQueueAIApply(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	store, ok := h.aiApplyStore(w)
	if !ok {
		return
	}
	if code, msg := h.requireEntitlement(ctx, p, jobcontract.FlagAutoApply); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	var body struct {
		JobIDs          []string `json:"jobIds"`
		ApplicationIDs  []string `json:"applicationIds"`
		Origin          string   `json:"origin"`
		ResumeID        string   `json:"resumeId"`
		ResumeVariantID string   `json:"resumeVariantId"`
		ForceReapply    bool     `json:"forceReapply"`
		// ConfirmNotSubmitted overrides the possible-previous-submit refusal.
		ConfirmNotSubmitted bool `json:"confirmNotSubmitted"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	body.JobIDs = uniqueAIApplyIDs(body.JobIDs)
	body.ApplicationIDs = uniqueAIApplyIDs(body.ApplicationIDs)
	if len(body.JobIDs)+len(body.ApplicationIDs) == 0 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "pick at least one job")
		return
	}
	if len(body.JobIDs)+len(body.ApplicationIDs) > aiApplyBatchLimit {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", fmt.Sprintf("queue at most %d jobs at a time", aiApplyBatchLimit))
		return
	}
	if !ensureAIApplyEnabledOrErr(w, ctx, store, p.ID) {
		return
	}
	origin := strings.TrimSpace(body.Origin)
	if origin != "manual" && origin != "auto" && origin != "hybrid" {
		settings, err := store.GetAIApplySettings(ctx, p.ID)
		if err == nil && settings.Mode == "hybrid" {
			origin = "hybrid"
		} else {
			origin = "manual"
		}
	}
	if err := h.releaseExpiredAIApplyRuns(ctx, store, p.ID); err != nil {
		slog.WarnContext(r.Context(), "jobs: AI Apply lease release failed", "profile", p.ID, "error", err)
	}
	queued := []AIApplyRun{}
	newlyQueuedIDs := []string{}
	skipped := []aiApplySkip{}
	grant := aiApplyGrantCache{}
	targets := make([]string, 0, len(body.JobIDs)+len(body.ApplicationIDs))
	seenTargets := make(map[string]bool, len(body.JobIDs)+len(body.ApplicationIDs))
	for _, jobID := range body.JobIDs {
		if _, err := database.ParseUUID(jobID); err != nil {
			skipped = append(skipped, aiApplySkip{ID: jobID, Reason: "invalid job id"})
			continue
		}
		job, err := h.repo.GetJob(ctx, jobID)
		if err != nil || job == nil || (job.OwnerProfileID != "" && job.OwnerProfileID != p.ID) {
			skipped = append(skipped, aiApplySkip{ID: jobID, Reason: "job not found"})
			continue
		}
		if result := job.applicationEligibility(); !result.CanApply {
			skipped = append(skipped, aiApplySkip{ID: jobID, Title: job.Title, Reason: result.Reason})
			continue
		}
		app, _, err := h.saveCatalogJob(ctx, p, job.ID, job.Title, job.CompanyName)
		if err != nil || app == nil {
			skipped = append(skipped, aiApplySkip{ID: jobID, Title: job.Title, Reason: untrackedJobReason(err)})
			continue
		}
		if key := strings.ToLower(app.ID); !seenTargets[key] {
			seenTargets[key] = true
			targets = append(targets, app.ID)
		}
	}
	for _, appID := range body.ApplicationIDs {
		if _, err := database.ParseUUID(appID); err != nil {
			skipped = append(skipped, aiApplySkip{ID: appID, Reason: "invalid application id"})
			continue
		}
		if key := strings.ToLower(appID); !seenTargets[key] {
			seenTargets[key] = true
			targets = append(targets, appID)
		}
	}
	for _, appID := range targets {
		opts := aiApplyQueueOptions{ForceReapply: body.ForceReapply, ConfirmNotSubmitted: body.ConfirmNotSubmitted}
		if body.ResumeID != "" || body.ResumeVariantID != "" {
			opts.SelectResume = func(app *Application) {
				h.applyResumeSelection(ctx, p.ID, appID, app.ResumeID, body.ResumeID, body.ResumeVariantID, true, JobMatchData{
					ID: app.JobID, Title: app.JobTitle, CompanyName: app.JobCompany,
				})
			}
			opts.ResumeID, opts.VariantID = strings.TrimSpace(body.ResumeID), strings.TrimSpace(body.ResumeVariantID)
		}
		run, created, skip, err := h.queueAIApplyForApplicationWithOptions(ctx, store, p, appID, origin, &grant, opts)
		if err != nil {
			slog.WarnContext(r.Context(), "jobs: AI Apply queue failed", "profile", p.ID, "application", appID, "error", err)
			skipped = append(skipped, aiApplySkip{ID: appID, Reason: "could not queue"})
			h.notifyRun(ctx, p.ID, &AIApplyRun{ApplicationID: appID}, "AI Apply could not queue: Saved application",
				"Check the saved application before trying again.")
			continue
		}
		if skip != nil {
			skipped = append(skipped, *skip)
			if skip.Reason != "already applied" && skip.Reason != "application not found" {
				title := firstNonBlank(skip.Title, "Saved application")
				h.notifyRun(ctx, p.ID, &AIApplyRun{ApplicationID: appID}, "AI Apply could not queue: "+title, aiApplySkipCopy(skip.Reason))
			}
			continue
		}
		queued = append(queued, run)
		if created {
			newlyQueuedIDs = append(newlyQueuedIDs, run.ID)
		}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"queued": queued, "newlyQueued": len(newlyQueuedIDs), "newlyQueuedIds": newlyQueuedIDs, "skipped": skipped,
	})
}

// ensureAIApplyEnabled automatically turns AI Apply on when a Pro user takes an
// explicit apply action (queuing a job, autopick, retry, or approving a match)
// instead of blocking them with a "paused" error, and records their consent
// when none exists for the current terms, as on an account where AI Apply is
// on by default. Every caller refuses an operator impersonating the member,
// so the consent recorded is the member's.
func ensureAIApplyEnabled(ctx context.Context, store aiApplyStore, profileID string) error {
	settings, err := store.GetAIApplySettings(ctx, profileID)
	if err != nil {
		return err
	}
	wasEnabled := settings.Enabled
	settings.Enabled = true
	if err := recordAIApplyConsent(ctx, store, profileID, wasEnabled, &settings, aiApplyConsentSelf); err != nil {
		return err
	}
	if wasEnabled {
		return nil
	}
	_, err = store.UpsertAIApplySettings(ctx, profileID, settings)
	return err
}

func ensureAIApplyEnabledOrErr(w http.ResponseWriter, ctx context.Context, store aiApplyStore, profileID string) bool {
	if err := ensureAIApplyEnabled(ctx, store, profileID); err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "settings query failed")
		return false
	}
	return true
}

// queueAIApplyForApplication routes one saved application: email-apply jobs
// are sent now from the apply inbox; everything else is queued for the
// browser runner. A non-nil skip explains why nothing was queued.
func (h *Handler) queueAIApplyForApplication(ctx context.Context, store aiApplyStore, p *jobcontract.Profile, appID, origin string, grant *aiApplyGrantCache) (AIApplyRun, bool, *aiApplySkip, error) {
	return h.queueAIApplyForApplicationWithOptions(ctx, store, p, appID, origin, grant, aiApplyQueueOptions{})
}

type aiApplyQueueOptions struct {
	ForceReapply bool
	// ConfirmNotSubmitted queues even when an earlier run may have submitted.
	ConfirmNotSubmitted bool
	// SelectResume, when set, applies the requested résumé once every check
	// has passed, so a refused or skipped application keeps the résumé it had.
	SelectResume        func(*Application)
	ResumeID, VariantID string
}

// queueAIApplyForApplicationWithOptions routes one application.
func (h *Handler) queueAIApplyForApplicationWithOptions(ctx context.Context, store aiApplyStore, p *jobcontract.Profile, appID, origin string, grant *aiApplyGrantCache, opts aiApplyQueueOptions) (AIApplyRun, bool, *aiApplySkip, error) {
	app, err := h.repo.GetApplication(ctx, appID, p.ID)
	if err != nil {
		return AIApplyRun{}, false, nil, err
	}
	if app == nil {
		return AIApplyRun{}, false, &aiApplySkip{ID: appID, Reason: "application not found"}, nil
	}
	skip := func(reason string) (AIApplyRun, bool, *aiApplySkip, error) {
		return AIApplyRun{}, false, &aiApplySkip{ID: appID, Title: app.JobTitle, Reason: reason}, nil
	}
	if app.Status != "saved" {
		return skip("already applied")
	}
	if reason, err := h.applicationEligibilityReason(ctx, app.JobID, p.ID); err != nil {
		return AIApplyRun{}, false, nil, err
	} else if reason != "" {
		return skip(reason)
	}
	existing, err := store.GetOpenAIApplyRunForApplication(ctx, p.ID, appID)
	if err != nil {
		return AIApplyRun{}, false, nil, err
	}
	if existing != nil {
		return *existing, false, nil, nil
	}
	if !opts.ConfirmNotSubmitted {
		if possible, err := aiApplyPossiblySubmitted(ctx, store, p.ID, appID); err != nil {
			return AIApplyRun{}, false, nil, err
		} else if possible {
			return skip(aiApplySkipPossibleSubmit)
		}
	}
	settings, err := store.GetAIApplySettings(ctx, p.ID)
	if err != nil {
		return AIApplyRun{}, false, nil, err
	}
	if !opts.ForceReapply {
		conflict, err := h.checkApplicationReapplyConflict(ctx, p.ID, app, settings.ReapplyCooldownDays)
		if err != nil {
			return AIApplyRun{}, false, nil, err
		}
		if conflict != nil {
			return AIApplyRun{}, false, &aiApplySkip{
				ID:       appID,
				Title:    app.JobTitle,
				Reason:   "reapply_cooldown",
				Conflict: conflict,
			}, nil
		}
	}
	counts, err := store.CountAIApplyRuns(ctx, p.ID)
	if err != nil {
		return AIApplyRun{}, false, nil, err
	}
	queueMax := 0
	if cfg, _, paced := h.aiApplyPacing(ctx); paced {
		queueMax = cfg.limitsFor(origin).QueueMax
	}
	if queueMax > 0 && counts[aiRunQueued] >= queueMax {
		return skip(aiApplyQueueFullMessage)
	}
	initialGrant := h.monthlyApplyCredits(ctx, p)
	var balance int
	trial := h.usesAIApplyTrial(ctx, p)
	if !trial && grant != nil && grant.ready && grant.allotment == initialGrant {
		balance, err = h.repo.GetCreditBalance(ctx, p.ID, initialGrant)
	} else if !trial {
		balance, err = h.creditBalance(ctx, p, initialGrant)
		if err == nil && grant != nil {
			grant.allotment = initialGrant
			grant.ready = true
		}
	}
	if err != nil {
		return AIApplyRun{}, false, nil, err
	}
	holds := counts[aiRunQueued] + counts[aiRunRunning] + counts[aiRunNeedsUser]
	if trial {
		capacity, err := h.trialCredits(ctx, p.ID, pgtype.UUID{})
		if err != nil {
			return AIApplyRun{}, false, nil, err
		}
		balance, holds = capacity.Balance, capacity.Reserved
	} else if counter, ok := store.(aiApplyCreditHoldCounter); ok {
		if holds, err = counter.CountAIApplyCreditHolds(ctx, p.ID); err != nil {
			return AIApplyRun{}, false, nil, err
		}
	}
	if balance-holds <= 0 {
		existing, err := store.GetOpenAIApplyRunForApplication(ctx, p.ID, appID)
		if err != nil {
			return AIApplyRun{}, false, nil, err
		}
		if existing != nil {
			return *existing, false, nil, nil
		}
		return skip(noApplicationCreditsMessage)
	}
	if opts.SelectResume != nil {
		opts.SelectResume(app)
		refreshed, err := h.repo.GetApplication(ctx, appID, p.ID)
		if err != nil {
			return AIApplyRun{}, false, nil, fmt.Errorf("read selected résumé: %w", err)
		}
		if refreshed == nil ||
			(opts.ResumeID != "" && !strings.EqualFold(derefOr(refreshed.ResumeID, ""), opts.ResumeID)) ||
			!strings.EqualFold(derefOr(refreshed.ResumeVariantID, ""), opts.VariantID) {
			return skip("the selected résumé is unavailable")
		}
		app = refreshed
	}
	if settings.AutoTailor && opts.SelectResume == nil {
		h.autoTailorApplication(ctx, p, app)
	}
	if !app.KitReady {
		if err := h.autoBuildMinimalKit(ctx, p.ID, appID); err != nil {
			return AIApplyRun{}, false, nil, fmt.Errorf("kit: %w", err)
		}
	}

	applyURL, source := "", ""
	if app.JobID != "" {
		if job, jerr := h.repo.GetJob(ctx, app.JobID); jerr != nil {
			slog.WarnContext(ctx, "jobs: AI Apply job lookup failed", "job", app.JobID, "error", jerr)
		} else if job != nil {
			applyURL, source = job.ApplyURL, job.Source
		}
	}
	if applyURL == "" && app.Job != nil {
		applyURL, source = app.Job.ApplyURL, app.Job.Source
	}
	if applyURL == "" {
		applyURL = firstNonBlank(app.SourceURL, app.CanonicalURL)
	}
	if applyURL, err = employerApplyURL(ctx, store, p.ID, app, applyURL); err != nil {
		return AIApplyRun{}, false, nil, err
	}

	// Email-apply jobs never need a browser.
	if employer := h.employerApplyEmail(ctx, app, applyURL); employer != "" {
		if trial {
			return skip("Use Email Apply for this job. Your trial covers browser applications.")
		}
		if autoEmailNeedsReview(origin, source) {
			return skip(untrustedAutoEmailMessage)
		}
		siteKey := emailSiteKey(employer)
		hold, release, err := h.takeEmailSlot(ctx, p.ID, origin, siteKey)
		if err != nil {
			return AIApplyRun{}, false, nil, err
		}
		if hold != nil {
			return h.deferEmailRun(ctx, store, p.ID, appID, app.JobID, origin, employer, siteKey, *hold, initialGrant, queueMax, opts.ConfirmNotSubmitted)
		}
		sent, _, sendErr := h.applyApplicationByEmailWithOptions(ctx, p, appID, emailApplyOptions{Automatic: true, HoldDraftLetter: true})
		if !emailSendMayHaveLeft(sendErr) {
			release()
		}
		if errors.Is(sendErr, errCoverLetterNeedsReview) {
			return h.deferEmailRun(ctx, store, p.ID, appID, app.JobID, origin, employer, siteKey, draftLetterHold(), initialGrant, queueMax, opts.ConfirmNotSubmitted)
		}
		if sendErr == nil && sent != nil {
			if sent.ApplyMethod != "email" {
				return skip("already applied")
			}
			run, created, err := store.CreateAIApplyRun(ctx, AIApplyRunInput{
				ProfileID: p.ID, ApplicationID: appID, JobID: app.JobID, Origin: origin, Channel: "email",
				Status: aiRunSubmitted, ApplyURL: "mailto:" + employer, ATSProvider: "email", SiteKey: siteKey,
				Confirmation:  "Emailed " + employer + " from your apply address with your résumé attached.",
				CreditCharged: true,
			})
			if err == nil && created && run.ID != "" {
				if saved := h.persistRunSubmissionProof(ctx, store, p.ID, &run, "mailto:"+employer, run.Confirmation); saved != nil {
					run = *saved
				}
			}
			return run, created, nil, err
		}
		if errors.Is(sendErr, errAIApplyRunOpen) {
			existing, err := store.GetOpenAIApplyRunForApplication(ctx, p.ID, appID)
			if err != nil {
				return AIApplyRun{}, false, nil, err
			}
			if existing != nil {
				return *existing, false, nil, nil
			}
		}
		if safeApplyURL(applyURL) == "" || strings.HasPrefix(strings.ToLower(applyURL), "mailto:") {
			reason := "email application could not be sent"
			var setup *emailApplySetupError
			if errors.As(sendErr, &setup) {
				reason = setup.Error()
			} else if sendErr != nil && sendErr.Error() == noApplicationCreditsMessage {
				reason = noApplicationCreditsMessage
			} else if errors.Is(sendErr, errAIApplyRunOpen) {
				reason = errAIApplyRunOpen.Error()
			} else if errors.Is(sendErr, errEmailApplyPending) {
				reason = "email application delivery is pending; check the application before retrying"
			} else if errors.Is(sendErr, errEmailApplyNeedsReview) {
				reason = "email application delivery needs review before retrying"
			}
			return skip(reason)
		}
		slog.InfoContext(ctx, "jobs: AI Apply email path unavailable, using the browser runner", "application", appID, "error", sendErr)
	}

	safe := safeApplyURL(applyURL)
	if safe == "" {
		return skip("no apply link for this job")
	}
	if aiApplyJobBoardURL(safe) {
		return skip(aiApplySkipJobBoard)
	}
	snapshot, err := h.queuedResumeSnapshot(ctx, p.ID, app)
	if err != nil {
		return skip("the selected résumé is unavailable")
	}
	provider := detectApplyATS(safe, source)
	run, created, err := store.ReserveAIApplyRun(ctx, AIApplyRunInput{
		ProfileID: p.ID, ApplicationID: appID, JobID: app.JobID, Origin: origin, Channel: "browser",
		FreeTrial: trial,
		Status:    aiRunQueued, ApplyURL: safe, ATSProvider: provider, SiteKey: aiApplySiteKey(safe, provider),
		ResumeSnapshot:      snapshot,
		ConfirmNotSubmitted: opts.ConfirmNotSubmitted,
	}, initialGrant, queueMax)
	switch {
	case errors.Is(err, errAIApplyPossibleSubmit):
		return skip(aiApplySkipPossibleSubmit)
	case errors.Is(err, errAIApplyQueueFull):
		return skip(aiApplyQueueFullMessage)
	case errors.Is(err, errAIApplyQueueCapacity):
		return skip(noApplicationCreditsMessage)
	case errors.Is(err, errAIApplyApplicationChanged):
		return skip("already applied")
	}
	if err == nil && created {
		h.PublishApplicationChange(ctx, p.ID, appID, ApplicationChangeSourceAIApply)
	}
	return run, created, nil, err
}

func (h *Handler) employerApplyEmail(ctx context.Context, app *Application, applyURL string) string {
	if app.JobID != "" {
		if stored, jobApplyURL, err := h.repo.GetJobApplyEmail(ctx, app.JobID); err == nil {
			if employer := ResolveApplyEmail(stored, jobApplyURL); employer != "" {
				return employer
			}
		}
	}
	return ExtractMailto(applyURL)
}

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
	if !ensureAIApplyEnabledOrErr(w, r.Context(), store, p.ID) {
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
