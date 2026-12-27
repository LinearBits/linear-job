package jobs

import (
	"context"
	"encoding/base64"
	"log/slog"
	"net/http"
	"net/url"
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
	if !runnerHoldsActiveLease(w, run, body.RunnerID) {
		return
	}
	if len(body.PasswordRef) > aiApplyMaxPasswordRef {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid passwordRef")
		return
	}
	siteKey := firstNonBlank(clampLen(body.SiteKey, 300), run.SiteKey)
	if siteKey == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "siteKey required")
		return
	}
	status := body.Status
	if status != "created" && status != "verified" && status != "failed" {
		status = "created"
	}
	vault, err := h.ensureApplyInbox(ctx, profileID)
	if err != nil {
		writeApplyInboxErr(w, err, "apply inbox unavailable")
		return
	}
	login := vault.ApplyInboxAddress
	if body.LoginWith == "username" {
		siteUsername, err := h.aiApplySiteUsername(ctx, store, profileID, vault.FullName)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "username setup failed")
			return
		}
		login = siteUsername
	}
	in := SiteAccountInput{
		LoginEmail: vault.ApplyInboxAddress,
		SiteKey:    siteKey,
		SiteLabel:  clampLen(firstNonBlank(body.SiteLabel, runnerSiteLabel(run, siteKey)), 200),
		LoginURL:   stripQuery(safeApplyURL(body.LoginURL)),
		Username:   login,
		Status:     status,
		CreatedBy:  "ai",
	}
	existing, err := store.GetSiteAccountByKey(ctx, profileID, siteKey)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "account query failed")
		return
	}
	if body.PasswordRef == "" && existing == nil {
		httputil.WriteErr(w, http.StatusBadRequest, "passwordRef required for a new account")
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
			httputil.WriteErr(w, http.StatusBadRequest, "invalid passwordRef")
			return
		}
		enc, err := sharedcrypto.EncryptSecretScoped(plain, AIApplySiteAccountScope(profileID, siteKey))
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusServiceUnavailable, "secure storage unavailable")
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
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "account save failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"account": account})
}

// runnerSiteLabel names an account the runner reported. A site key other than
// the run's (the employer redirected to another ATS) is named from the key.
func runnerSiteLabel(run *AIApplyRun, siteKey string) string {
	if siteKey == run.SiteKey {
		return aiApplySiteLabel(run.JobCompany, run.ATSProvider)
	}
	provider, tenant, _ := strings.Cut(siteKey, ":")
	if label := atsLabels[provider]; label != "" {
		return label + " · " + tenant
	}
	return tenant
}

// handleRunnerVerification returns the newest verification code or link that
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
	if !runnerHoldsActiveLease(w, run, r.Header.Get("X-AI-Apply-Runner-Id")) {
		return
	}
	now := time.Now()
	since := now.Add(-10 * time.Minute)
	if raw := strings.TrimSpace(r.URL.Query().Get("since")); raw != "" {
		parsed, err := time.Parse(time.RFC3339, raw)
		if err != nil {
			httputil.WriteErr(w, http.StatusBadRequest, "since must be RFC3339")
			return
		}
		since = parsed
	}
	// Allow for clock skew between the browser and the mail provider, but never
	// reach back far enough to pick up an older site's code.
	since = since.Add(-30 * time.Second)
	if floor := now.Add(-30 * time.Minute); since.Before(floor) {
		since = floor
	}
	mails, err := store.RecentInboundApplyMail(ctx, profileID, since, 10)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "inbox query failed")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	for _, m := range mails {
		code, link := extractVerificationForRun(m, run)
		if code == "" && link == "" {
			continue
		}
		httputil.WriteJSON(w, http.StatusOK, map[string]any{
			"found": true, "code": code, "link": link, "from": m.From,
			"subject": clampLen(m.Subject, 200), "receivedAt": m.ReceivedAt,
		})
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"found": false})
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
	if !runnerHoldsActiveLease(w, run, body.RunnerID) {
		return
	}
	if !aiApplyStepNames[body.Step] {
		httputil.WriteErr(w, http.StatusBadRequest, "unknown step")
		return
	}
	providers, valid := aiApplyEventProviders(body.Step, body.Providers)
	if !valid {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid AI provider event")
		return
	}
	if run.Status != aiRunRunning {
		httputil.WriteErr(w, http.StatusConflict, "this run is "+run.Status)
		return
	}
	if body.Step == "submit" && h.holdRunForReview(w, r, store, profileID, run, body.RunnerID, body.CoverLetterField == nil || *body.CoverLetterField) {
		return
	}
	updated, err := store.AppendAIApplyStep(r.Context(), profileID, run.ID, body.RunnerID, AIApplyStep{
		At: time.Now().UTC(), Step: body.Step, Detail: clampLen(body.Detail, 300), URL: stripQuery(body.URL), Providers: providers,
	}, aiApplyLease)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "event save failed")
		return
	}
	if updated == nil || updated.Status != aiRunRunning {
		httputil.WriteErr(w, http.StatusConflict, "this run is no longer running")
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
	if !late && !runnerMayFinish(w, run, body.RunnerID) {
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
		updated, err = h.finishSubmittedRun(ctx, store, profileID, run, body.RunnerID, confirmation, confirmationURL, confirmationSnippet, late)
	case aiRunNeedsUser:
		reason = h.fullFieldReason(ctx, profileID, run, reason)
		if held, herr := h.holdMissingCoverLetter(ctx, store, profileID, run, body.RunnerID, reason); herr != nil {
			httputil.LogAndWriteErr(w, herr, http.StatusInternalServerError, "review hold failed")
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
		httputil.WriteErr(w, http.StatusBadRequest, "outcome must be submitted, needs_user, or failed")
		return
	}
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "finish failed")
		return
	}
	if updated == nil {
		httputil.WriteErr(w, http.StatusConflict, "this run already finished")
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

const unknownFieldPrefix = "unknown-field:"

// missingFile is the file field a run stopped on. It shares its reason with a
// question the runner could not answer; the runner's last step tells them apart.
func missingFile(steps []AIApplyStep, reason string) (string, bool) {
	field, ok := strings.CutPrefix(reason, unknownFieldPrefix)
	return field, ok && len(steps) > 0 && steps[len(steps)-1].Step == "upload"
}

func needsUserStepCopy(steps []AIApplyStep, reason string) string {
	if field, missing := missingFile(steps, reason); missing {
		return "the form needs a file for “" + strings.TrimSpace(field) + "”; attach it there"
	}
	return needsUserCopy(reason)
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
		slog.Warn("jobs: AI Apply question label unavailable", "run", run.ID, "error", err)
		return reason
	}
	if row := askedQuestion(rows, label); row != nil {
		return clampLen(unknownFieldPrefix+row.Label, 300)
	}
	return reason
}

func needsUserCopy(reason string) string {
	switch {
	case reason == "captcha":
		return "the site asked for a CAPTCHA"
	case reason == "consent":
		return "a privacy or terms box needs your OK"
	case reason == "signature":
		return "the employer form needs your signature"
	case reason == "attestation":
		return "a legal declaration needs your personal confirmation"
	case reason == "verification":
		return "the site's verification step did not arrive in your inbox"
	case reason == "account" || reason == "account-site":
		return "the site's sign-in needs you"
	case reason == "email-pending":
		return "the email is still being delivered"
	case reason == "email-review":
		return "the email needs a check in Email reviews"
	case reason == "rate-limited":
		return "the employer site kept limiting requests"
	case reason == "blocked":
		return "the employer site blocked automated applications"
	case reason == "no-submit-button":
		return "AI Apply could not find the Submit button"
	case reason == "stuck":
		return "the page stopped moving forward"
	case reason == "changed-page":
		return "the application page changed; check the open tab before continuing"
	case reason == "stopped":
		return "the runner was turned off mid-application"
	case reason == "uncertain-submit":
		return "the runner lost contact near Submit; check the employer site or confirmation email before retrying"
	case reason == aiApplyReviewReason:
		return "answers it wrote need your approval before it submits"
	case reason == aiApplySkipJobBoard:
		return "the apply page is on a job board, where AI Apply does not apply for you"
	case reason == "external-apply":
		return "the employer's Apply button opens another site; continue there yourself"
	case strings.HasPrefix(reason, unknownFieldPrefix):
		return "it needs your answer to “" + strings.TrimSpace(strings.TrimPrefix(reason, unknownFieldPrefix)) + "”"
	case reason == "":
		return "the page needs you"
	}
	return reason
}

// failedRunCopy words why a run stopped for good, for the "could not apply"
// notification; the runner's codes never reach the candidate raw.
func failedRunCopy(reason string) string {
	switch reason {
	case "", "failed":
		return "the page did not finish"
	case "closed":
		return "the tab was closed before it finished"
	case "timeout":
		return "the application took too long"
	case "error":
		return "the page hit an error"
	case "invalid-url":
		return "the apply link is not a web page"
	case "invalid-packet":
		return "the application details were incomplete"
	case "interrupted":
		return "Chrome restarted the extension mid-application"
	case "max-pages":
		return "the application had more pages than AI Apply follows"
	case "posting-closed":
		return "the employer page says this job is closed"
	case "no-form":
		return "no application form was found; it may already be submitted"
	}
	return needsUserCopy(reason)
}

// failedRunBody words the "could not apply" notice. A run that may have
// reached Submit never tells the candidate to apply again on their own.
func failedRunBody(possibleSubmit bool, reason string) string {
	if possibleSubmit {
		return "It may already have been submitted: check the employer site and your apply inbox for a confirmation before you retry (" + failedRunCopy(reason) + ")."
	}
	return "Retry it from AI Apply or apply yourself (" + failedRunCopy(reason) + ")."
}

func runNotificationDetails(run *AIApplyRun, body string) (*string, string) {
	var jobID *string
	if run.JobID != "" {
		jobID = &run.JobID
	}
	if run.ID != "" {
		body = "ai-apply-run:" + run.ID + "\n" + body
	}
	return jobID, clampLen(body, 500)
}

func (h *Handler) notifyRun(ctx context.Context, profileID string, run *AIApplyRun, title, body string) {
	jobID, body := runNotificationDetails(run, body)
	appID := run.ApplicationID
	notifyCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if _, err := h.repo.CreateNotification(notifyCtx, profileID, "ai_apply", clampLen(title, 200), body, jobID, &appID); err != nil {
		slog.Warn("jobs: AI Apply notification failed", "profile", profileID, "run", run.ID, "error", err)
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
		slog.Warn("jobs: AI Apply site pacing update failed", "site", siteKey, "error", err)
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
		slog.Warn("jobs: AI Apply site pacing update failed", "site", run.SiteKey, "error", err)
		return nil, false
	}
	requeued, err = store.RequeueBlockedAIApplyRun(ctx, profileID, run.ID, runnerID, AIApplyHold{aiHoldSiteCooldown, until})
	if err != nil {
		slog.Warn("jobs: AI Apply blocked requeue failed", "run", run.ID, "error", err)
	}
	// Out of retries (or the lease moved on): the strike stands and the
	// caller fails the run without striking the site again.
	return requeued, true
}

// releaseRunStart gives back the pacing start a claim recorded for a run the
// server closed before the runner opened the employer's page.
func (h *Handler) releaseRunStart(ctx context.Context, profileID string, run *AIApplyRun) {
	store, ok := h.repo.(aiApplyEmailPacingStore)
	if !ok || run == nil {
		return
	}
	if err := store.ReleaseAIApplyStart(context.WithoutCancel(ctx), profileID, run.SiteKey); err != nil {
		slog.Warn("jobs: AI Apply start release failed", "run", run.ID, "error", err)
	}
}
