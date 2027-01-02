package jobs

import (
	"context"
	"encoding/base64"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	sharedcrypto "github.com/LinearBits/linear-bits/shared/crypto"
	"github.com/LinearBits/linear-bits/shared/httputil"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

// handleRunnerAccount records an employer-site account the runner created or
// signed into. A sign-up stores the password named by the claim's passwordRef.
func (h *Handler) handleRunnerAccount(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	profileID, store, ok := h.runnerContext(w, r)
	if !ok {
		return
	}
	run, ok := h.runnerRun(w, r, store, profileID)
	if !ok {
		return
	}
	var body struct {
		RunnerID    string `json:"runnerId"`
		SiteKey     string `json:"siteKey"`
		SiteLabel   string `json:"siteLabel"`
		LoginURL    string `json:"loginUrl"`
		Status      string `json:"status"`
		PasswordRef string `json:"passwordRef"`
		// LoginWith says which identifier the sign-up form took: "username"
		// when it had a username field, otherwise the email.
		LoginWith string `json:"loginWith"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if !runnerHoldsActiveLease(w, r, run, body.RunnerID) {
		return
	}
	if len(body.PasswordRef) > aiApplyMaxPasswordRef {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid passwordRef")
		return
	}
	siteKey := firstNonBlank(clampLen(body.SiteKey, 300), run.SiteKey)
	if siteKey == "" || siteKey != run.SiteKey {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "siteKey does not match this run")
		return
	}
	status := body.Status
	if status != "created" && status != "verified" && status != "failed" {
		status = "created"
	}
	vault, err := h.ensureApplyInbox(ctx, profileID)
	if err != nil {
		writeApplyInboxErr(w, r, err, "apply inbox unavailable")
		return
	}
	login := vault.ApplyInboxAddress
	if body.LoginWith == "username" {
		siteUsername, err := h.aiApplySiteUsername(ctx, store, profileID, vault.FullName)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "username setup failed")
			return
		}
		login = siteUsername
	}
	in := SiteAccountInput{
		LoginEmail: vault.ApplyInboxAddress,
		SiteKey:    siteKey,
		SiteLabel:  clampLen(firstNonBlank(body.SiteLabel, aiApplySiteLabel(run.JobCompany, run.ATSProvider)), 200),
		LoginURL:   stripQuery(safeApplyURL(body.LoginURL)),
		Username:   login,
		Status:     status,
		CreatedBy:  "ai",
	}
	existing, err := store.GetSiteAccountByKey(ctx, profileID, siteKey)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "account query failed")
		return
	}
	if body.PasswordRef == "" && existing == nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "passwordRef required for a new account")
		return
	}
	if body.PasswordRef != "" {
		// Only the password generated for this run decrypts under its scope.
		var plain string
		ref, decodeErr := base64.StdEncoding.DecodeString(body.PasswordRef)
		if decodeErr == nil {
			plain, err = sharedcrypto.DecryptSecretScoped(ref, aiApplySignupScope(profileID, run.ID))
		}
		if decodeErr != nil || err != nil || plain == "" {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid passwordRef")
			return
		}
		enc, err := sharedcrypto.EncryptSecretScoped(plain, AIApplySiteAccountScope(profileID, siteKey))
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusServiceUnavailable, "secure storage unavailable")
			return
		}
		in.PasswordEnc = enc
	}
	if existing != nil {
		// A sign-in report keeps the stored login; a fresh sign-up (one with a
		// passwordRef) replaces the account, so it records the login just used.
		if body.PasswordRef == "" {
			in.Username = existing.Username
			in.LoginEmail = existing.LoginEmail
		}
		in.CreatedBy = existing.CreatedBy
	}
	account, err := store.UpsertSiteAccount(ctx, profileID, in)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "account save failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"account": account})
}

// handleRunnerVerification returns an unambiguous verification code or link that
// reached the candidate's apply inbox since the runner asked for it.
func (h *Handler) handleRunnerVerification(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	profileID, store, ok := h.runnerContext(w, r)
	if !ok {
		return
	}
	run, ok := h.runnerRun(w, r, store, profileID)
	if !ok {
		return
	}
	if !runnerHoldsActiveLease(w, r, run, r.Header.Get("X-AI-Apply-Runner-Id")) {
		return
	}
	now := time.Now()
	since := now.Add(-10 * time.Minute)
	var after time.Time
	if raw := strings.TrimSpace(r.URL.Query().Get("after")); raw != "" {
		parsed, err := time.Parse(time.RFC3339Nano, raw)
		if err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "after must be RFC3339")
			return
		}
		after = parsed
	}
	if raw := strings.TrimSpace(r.URL.Query().Get("since")); raw != "" {
		parsed, err := time.Parse(time.RFC3339, raw)
		if err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "since must be RFC3339")
			return
		}
		since = parsed
	}
	// A code from an earlier attempt must never be reused after a retry.
	since = since.Add(-30 * time.Second)
	if floor := now.Add(-10 * time.Minute); since.Before(floor) {
		since = floor
	}
	if run.StartedAt != nil && since.Before(*run.StartedAt) {
		since = *run.StartedAt
	}
	if after.After(since) {
		since = after
	}
	const mailLimit = 50
	mails, err := store.RecentInboundApplyMail(ctx, profileID, since, mailLimit)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "inbox query failed")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	if !after.IsZero() {
		mails = slices.DeleteFunc(mails, func(m inboundApplyMail) bool {
			return !m.ReceivedAt.After(after)
		})
	}
	match, ambiguous := matchRunnerVerification(run, mails)
	if match != nil && !ambiguous {
		// Include runs that finished while this runner was polling the inbox.
		other, err := store.ListAIApplyActiveChanges(ctx, profileID, since.Add(-aiApplyLease), aiApplyActivePageMax)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "verification lookup failed")
			return
		}
		ambiguous = len(mails) == mailLimit || len(other) == aiApplyActivePageMax ||
			competingVerification(run, *match, other)
	}
	if ambiguous {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"found": false, "ambiguous": true})
		return
	}
	if match == nil {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"found": false})
		return
	}
	code, link := extractVerificationForRun(*match, run)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"found": true, "code": code, "link": link, "from": match.From,
		"subject": clampLen(match.Subject, 200), "receivedAt": match.ReceivedAt,
	})
}

func aiApplyEventProviders(step string, input []string) ([]string, bool) {
	if len(input) > aiApplyMaxAIAnswers || (step != "answers" && len(input) > 0) {
		return nil, false
	}
	out := make([]string, 0, len(input))
	seen := make(map[string]bool, len(input))
	for _, provider := range input {
		if provider != "platform" {
			definition, ok := profile.AIProviderByID(provider)
			if !ok || definition.ID != provider {
				return nil, false
			}
		}
		if !seen[provider] {
			out = append(out, provider)
			seen[provider] = true
		}
	}
	return out, true
}

// handleRunnerEvent logs a step and renews the lease. 409 tells the runner the
// candidate canceled the run.
func (h *Handler) handleRunnerEvent(w http.ResponseWriter, r *http.Request) {
	profileID, store, ok := h.runnerContext(w, r)
	if !ok {
		return
	}
	run, ok := h.runnerRun(w, r, store, profileID)
	if !ok {
		return
	}
	var body struct {
		RunnerID  string   `json:"runnerId"`
		Step      string   `json:"step"`
		Detail    string   `json:"detail"`
		URL       string   `json:"url"`
		Providers []string `json:"providers"`
		// CoverLetterField, on submit, is false when the form had no empty
		// cover letter field. Older runners leave it out.
		CoverLetterField *bool `json:"coverLetterField"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if !runnerHoldsActiveLease(w, r, run, body.RunnerID) {
		return
	}
	if !aiApplyStepNames[body.Step] {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "unknown step")
		return
	}
	providers, valid := aiApplyEventProviders(body.Step, body.Providers)
	if !valid {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid AI provider event")
		return
	}
	if run.Status != aiRunRunning {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "this run is "+run.Status)
		return
	}
	if body.Step == "submit" && run.ResumeSnapshot != nil && run.ResumeSnapshot.UploadedAt == nil {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "the selected résumé has not been attached")
		return
	}
	if body.Step == "submit" && h.holdRunForReview(w, r, store, profileID, run, body.RunnerID, body.CoverLetterField == nil || *body.CoverLetterField) {
		return
	}
	updated, err := store.AppendAIApplyStep(r.Context(), profileID, run.ID, body.RunnerID, AIApplyStep{
		At: time.Now().UTC(), Step: body.Step, Detail: clampLen(body.Detail, 300), URL: stripQuery(body.URL), Providers: providers,
	}, aiApplyLease)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "event save failed")
		return
	}
	if updated == nil || updated.Status != aiRunRunning {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "this run is no longer running")
		return
	}
	h.PublishApplicationChange(r.Context(), profileID, run.ApplicationID, ApplicationChangeSourceAIApply)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"leaseExpiresAt": updated.LeaseExpiresAt})
}

func stripQuery(raw string) string {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || parsed.Host == "" {
		return ""
	}
	parsed.RawQuery, parsed.Fragment, parsed.User = "", "", nil
	return clampLen(parsed.String(), 500)
}

// handleRunnerFinish closes a run. "submitted" marks the application applied
// (apply method "ai") and spends one application credit. It does not check the
// plan: a run claimed on Pro may already have reached the employer, and its
// result must be kept when Pro ends meanwhile.
func (h *Handler) handleRunnerFinish(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	profileID, store, ok := h.runnerStatusContext(w, r)
	if !ok {
		return
	}
	run, ok := h.runnerFinishRun(w, r, store, profileID)
	if !ok {
		return
	}
	var body struct {
		RunnerID            string `json:"runnerId"`
		Outcome             string `json:"outcome"`
		Reason              string `json:"reason"`
		Confirmation        string `json:"confirmation"`
		ConfirmationURL     string `json:"confirmationUrl"`
		ConfirmationSnippet string `json:"confirmationSnippet"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if runnerEchoesReviewHold(run, body.RunnerID, body.Outcome, body.Reason) {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"run": run})
		return
	}
	late := body.Outcome == aiRunSubmitted && lateRunnerSubmit(store, run, body.RunnerID, time.Now())
	if !late && !runnerMayFinish(w, r, run, body.RunnerID) {
		return
	}
	reason := clampLen(strings.TrimSpace(body.Reason), 300)
	confirmation := clampLen(strings.TrimSpace(body.Confirmation), 500)
	confirmationURL := stripQuery(body.ConfirmationURL)
	confirmationSnippet := clampLen(strings.TrimSpace(body.ConfirmationSnippet), 1000)
	var updated *AIApplyRun
	struck := false
	var err error
	switch body.Outcome {
	case aiRunSubmitted:
		if !runnerAuthorizedSubmit(run) {
			httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "the current attempt has no approved submit event")
			return
		}
		if confirmation == "" && confirmationURL == "" && confirmationSnippet == "" {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "submission confirmation required")
			return
		}
		updated, err = h.finishSubmittedRun(ctx, store, profileID, run, body.RunnerID, confirmation, confirmationURL, confirmationSnippet, late)
	case aiRunNeedsUser:
		reason = h.fullFieldReason(ctx, profileID, run, reason)
		if held, herr := h.holdMissingCoverLetter(ctx, store, profileID, run, body.RunnerID, reason); herr != nil {
			httputil.LogAndWriteErrForRequest(w, r, herr, http.StatusInternalServerError, "review hold failed")
			return
		} else if held != nil {
			httputil.WriteJSON(w, http.StatusOK, map[string]any{"run": held})
			return
		}
		updated, err = store.FinishAIApplyRun(ctx, profileID, run.ID, aiRunNeedsUser, reason, "", false, []string{aiRunRunning}, body.RunnerID)
		if err == nil && updated != nil {
			h.notifyRun(ctx, profileID, run, "AI Apply needs you: "+run.JobTitle,
				"Finish the application at "+firstNonBlank(run.JobCompany, "the employer")+" in the tab AI Apply left open ("+needsUserStepCopy(run.Steps, reason)+").")
		}
	case aiRunFailed:
		// Anything that ends after Submit (a timeout, an error, a closed tab, an
		// older runner's failure) may have reached the employer.
		if aiApplyStepsHavePossibleSubmit(run.Steps) {
			updated, err = store.FinishAIApplyRun(ctx, profileID, run.ID, aiRunNeedsUser, "uncertain-submit", "", false,
				[]string{aiRunRunning, aiRunNeedsUser}, body.RunnerID)
			if err == nil && updated != nil {
				h.notifyRun(ctx, profileID, run, "AI Apply needs you: "+run.JobTitle,
					"Finish the application at "+firstNonBlank(run.JobCompany, "the employer")+" in the tab AI Apply left open ("+needsUserCopy("uncertain-submit")+").")
			}
			break
		}
		var requeued *AIApplyRun
		requeued, struck = h.requeueBlockedRun(ctx, profileID, run, body.RunnerID, reason)
		if requeued != nil {
			if struck {
				h.notifyRun(ctx, profileID, requeued, "AI Apply will retry: "+run.JobTitle,
					"The employer site temporarily blocked the request ("+needsUserCopy(reason)+"). The application is back in the queue.")
			}
			h.PublishApplicationChange(context.WithoutCancel(ctx), profileID, requeued.ApplicationID, ApplicationChangeSourceAIApply)
			httputil.WriteJSON(w, http.StatusOK, map[string]any{"run": requeued})
			return
		}
		updated, err = store.FinishAIApplyRun(ctx, profileID, run.ID, aiRunFailed, firstNonBlank(reason, "failed"), "", false,
			[]string{aiRunRunning, aiRunNeedsUser}, body.RunnerID)
		if err == nil && updated != nil {
			if updated.Status == aiRunNeedsUser && updated.Reason == "uncertain-submit" {
				h.notifyRun(ctx, profileID, run, "AI Apply needs you: "+run.JobTitle,
					"Finish the application at "+firstNonBlank(run.JobCompany, "the employer")+" in the tab AI Apply left open ("+needsUserCopy("uncertain-submit")+").")
			} else {
				h.notifyRun(ctx, profileID, run, "AI Apply could not apply: "+run.JobTitle,
					failedRunBody(aiApplyStepsHavePossibleSubmit(updated.Steps), reason))
			}
		}
	default:
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "outcome must be submitted, needs_user, or failed")
		return
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "finish failed")
		return
	}
	if updated == nil {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "this run already finished")
		return
	}
	if !struck {
		paceOutcome, paceReason := body.Outcome, reason
		if updated.Status == aiRunNeedsUser && updated.Reason == "uncertain-submit" {
			paceOutcome, paceReason = aiRunNeedsUser, "uncertain-submit"
		}
		h.paceSiteAfterRun(ctx, run.SiteKey, paceOutcome, paceReason)
	}
	h.PublishApplicationChange(context.WithoutCancel(ctx), profileID, run.ApplicationID, ApplicationChangeSourceAIApply)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"run": updated})
}

func runnerAuthorizedSubmit(run *AIApplyRun) bool {
	for _, step := range slices.Backward(run.Steps) {
		switch step.Step {
		case "retry":
			return false
		case "submit":
			return true
		}
	}
	return false
}

// aiApplyStepsHavePossibleSubmit mirrors aiApplyPossibleSubmitSQL: true when
// a submit or confirm step was recorded after the most recent retry step.
func aiApplyStepsHavePossibleSubmit(steps []AIApplyStep) bool {
	lastSubmit, lastRetry := 0, 0
	for i, s := range steps {
		pos := i + 1
		switch s.Step {
		case "submit", "confirm":
			lastSubmit = pos
		case "retry":
			lastRetry = pos
		}
	}
	return lastSubmit > lastRetry
}

// fullFieldReason restores a question that older extensions cut to 80
// characters, so an answer to it is saved under the label the form asks.
func (h *Handler) fullFieldReason(ctx context.Context, profileID string, run *AIApplyRun, reason string) string {
	label, ok := strings.CutPrefix(reason, unknownFieldPrefix)
	learning, stored := h.learningStore()
	if !ok || !stored || utf8.RuneCountInString(label) < cutLabelMin {
		return reason
	}
	rows, err := learning.ListRunAnswers(ctx, profileID, run.ID)
	if err != nil {
		slog.WarnContext(ctx, "jobs: AI Apply question label unavailable", "run", run.ID, "error", err)
		return reason
	}
	if row := askedQuestion(rows, label); row != nil {
		return clampLen(unknownFieldPrefix+row.Label, 300)
	}
	return reason
}

func (h *Handler) notifyRun(ctx context.Context, profileID string, run *AIApplyRun, title, body string) {
	jobID, body := runNotificationDetails(run, body)
	appID := run.ApplicationID
	notifyCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if _, err := h.repo.CreateNotification(notifyCtx, profileID, "ai_apply", clampLen(title, 200), body, jobID, &appID); err != nil {
		slog.WarnContext(ctx, "jobs: AI Apply notification failed", "profile", profileID, "run", run.ID, "error", err)
	}
}

// writeAIApplyHold answers a claim that pacing held back with no run and when
// to look again, so the runner sleeps instead of polling. It is a 200 with a
// null run (older runners read that as "nothing to do") rather than a 204, so
// the hold reaches the runner without exposing custom headers.
func writeAIApplyHold(w http.ResponseWriter, hold AIApplyHold) {
	wait := time.Until(hold.Until)
	if wait < 30*time.Second {
		wait = 30 * time.Second
	}
	if wait > 15*time.Minute {
		wait = 15 * time.Minute
	}
	w.Header().Set("Retry-After", strconv.Itoa(int(wait.Seconds())))
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"run": nil,
		"hold": map[string]any{
			"reason": hold.Reason, "until": hold.Until, "retryAfterSeconds": int(wait.Seconds()),
		},
	})
}

// paceSiteAfterRun rests an employer site that pushed back and takes a strike
// off one that accepted a submission.
func (h *Handler) paceSiteAfterRun(ctx context.Context, siteKey, outcome, reason string) {
	if siteKey == "" {
		return
	}
	cfg, store, ok := h.aiApplyPacing(ctx)
	if !ok {
		return
	}
	var err error
	switch {
	case outcome == aiRunSubmitted:
		err = store.EaseAIApplySite(ctx, siteKey)
	case siteStrikeReason(reason):
		_, err = store.StrikeAIApplySite(ctx, siteKey, reason, cfg.Site)
	}
	if err != nil {
		slog.WarnContext(ctx, "jobs: AI Apply site pacing update failed", "site", siteKey, "error", err)
	}
}

// requeueBlockedRun handles a run that met a rate-limit or block page: the
// site rests for every candidate and the run waits in the queue until then,
// up to aiApplyBlockedRetries visits. A CAPTCHA is not retried: it waits for
// the candidate. A browser restart (interrupted) is queued again as it is.
// struck reports whether the site was already rested here.
func (h *Handler) requeueBlockedRun(ctx context.Context, profileID string, run *AIApplyRun, runnerID, reason string) (requeued *AIApplyRun, struck bool) {
	if reason == aiApplyInterruptedReason {
		return h.requeueInterruptedRun(ctx, profileID, run, runnerID), false
	}
	if run.SiteKey == "" || (reason != "rate-limited" && reason != "blocked") {
		return nil, false
	}
	cfg, store, ok := h.aiApplyPacing(ctx)
	if !ok {
		return nil, false
	}
	until, err := store.StrikeAIApplySite(ctx, run.SiteKey, reason, cfg.Site)
	if err != nil {
		slog.WarnContext(ctx, "jobs: AI Apply site pacing update failed", "site", run.SiteKey, "error", err)
		return nil, false
	}
	requeued, err = store.RequeueBlockedAIApplyRun(ctx, profileID, run.ID, runnerID, AIApplyHold{aiHoldSiteCooldown, until})
	if err != nil {
		slog.WarnContext(ctx, "jobs: AI Apply blocked requeue failed", "run", run.ID, "error", err)
	}
	// Out of retries (or the lease moved on): the strike stands and the
	// caller fails the run without striking the site again.
	return requeued, true
}

// releaseRunStart gives back the pacing start a claim recorded for a run the
// server closed before the runner opened the employer's page.
func (h *Handler) releaseRunStart(ctx context.Context, profileID string, run *AIApplyRun) {
	store := h.storesView().aiApplyEmailPacingStore
	ok := store != nil
	if !ok || run == nil {
		return
	}
	if err := store.ReleaseAIApplyStart(context.WithoutCancel(ctx), profileID, run.SiteKey); err != nil {
		slog.WarnContext(ctx, "jobs: AI Apply start release failed", "run", run.ID, "error", err)
	}
}
