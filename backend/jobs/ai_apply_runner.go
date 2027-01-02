package jobs

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	sharedcrypto "github.com/LinearBits/linear-bits/shared/crypto"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/telemetry"
	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// The browser runner's half of AI Apply, under /api/extension/v1/ai-apply and
// authenticated by the extension's bearer token. See browser/extensions/job-companion/API.md.

const (
	aiApplyLease            = 10 * time.Minute
	aiApplyMaxPages         = 12
	aiApplyMaxQuestions     = 60
	aiApplyMaxOptions       = 300 // a full country list
	aiApplyMaxAIAnswers     = 8
	aiApplyDescriptionLimit = 20000
	aiApplyClaimSkips       = 5
	// The runner's fetch must finish well inside Chrome's 30 s service-worker
	// limit, so AI drafts run in parallel under one deadline.
	aiApplyDraftDeadline  = 18 * time.Second
	aiApplyDraftParallel  = 4
	aiApplyMaxPasswordRef = 512
)

var aiApplyStepNames = map[string]bool{
	"open": true, "apply-button": true, "signup": true, "signin": true, "verify": true, "fill": true,
	"upload": true, "answers": true, "next": true, "submit": true, "confirm": true, "captcha": true, "error": true,
}

func (h *Handler) runnerStatusContext(w http.ResponseWriter, r *http.Request) (string, aiApplyStore, bool) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return "", nil, false
	}
	store, ok := h.aiApplyStore(w, r)
	if !ok {
		return "", nil, false
	}
	return profileID, store, true
}

func (h *Handler) runnerContext(w http.ResponseWriter, r *http.Request) (string, aiApplyStore, bool) {
	p, store, ok := h.runnerProfileContext(w, r)
	if !ok {
		return "", nil, false
	}
	return p.ID, store, true
}

// runnerProfileContext is runnerContext for handlers that also need the
// profile it already loaded to check the entitlement.
func (h *Handler) runnerProfileContext(w http.ResponseWriter, r *http.Request) (*jobcontract.Profile, aiApplyStore, bool) {
	profileID, store, ok := h.runnerStatusContext(w, r)
	if !ok {
		return nil, nil, false
	}
	p, err := h.profileByID(r.Context(), profileID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "profile lookup failed")
		return nil, nil, false
	}
	if code, msg := h.requireEntitlement(r.Context(), p, jobcontract.FlagAutoApply); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return nil, nil, false
	}
	return p, store, true
}

// runnerRun loads the path's run and checks it belongs to this profile and is
// still being worked by a runner (running or waiting on the candidate).
func (h *Handler) runnerRun(w http.ResponseWriter, r *http.Request, store aiApplyStore, profileID string) (*AIApplyRun, bool) {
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
	if run.Status != aiRunRunning && run.Status != aiRunNeedsUser {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "this run is "+run.Status)
		return nil, false
	}
	return run, true
}

// runnerHolds checks the calling runner holds the run's lease. A runner whose
// lease lapsed and was claimed elsewhere gets 409 and stops.
func runnerHolds(w http.ResponseWriter, r *http.Request, run *AIApplyRun, runnerID string) bool {
	if strings.TrimSpace(runnerID) == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "runnerId required")
		return false
	}
	if run.runnerID != clampLen(runnerID, 100) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "another AI Apply runner took over this run")
		return false
	}
	return true
}

func runnerHoldsActiveLease(w http.ResponseWriter, r *http.Request, run *AIApplyRun, runnerID string) bool {
	if !runnerHolds(w, r, run, runnerID) {
		return false
	}
	if run.Status != aiRunRunning || run.LeaseExpiresAt == nil || !run.LeaseExpiresAt.After(time.Now()) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "this run is no longer leased")
		return false
	}
	return true
}

func (h *Handler) handleRunnerStatus(w http.ResponseWriter, r *http.Request) {
	profileID, store, ok := h.runnerStatusContext(w, r)
	if !ok {
		return
	}
	p, err := h.profileByID(r.Context(), profileID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusServiceUnavailable, "could not check your plan; try again shortly")
		return
	}
	// entitled:false turns the runner off, so a failed plan lookup is not one.
	code, _ := h.requireEntitlement(r.Context(), p, jobcontract.FlagAutoApply)
	if code != 0 && !planRefusal(code) {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "could not check your plan; try again shortly")
		return
	}
	entitled := code == 0
	// A runner that died mid-run would otherwise hold its run forever: the
	// extension only claims when this reports queued work.
	if err := h.releaseExpiredAIApplyRuns(r.Context(), store, profileID); err != nil {
		slog.WarnContext(r.Context(), "jobs: AI Apply lease release failed", "profile", profileID, "error", err)
	}
	settings, err := store.GetAIApplySettings(r.Context(), profileID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "settings query failed")
		return
	}
	counts, err := store.CountAIApplyRuns(r.Context(), profileID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "runs query failed")
		return
	}
	out := map[string]any{
		"entitled":  entitled,
		"enabled":   settings.Enabled && entitled,
		"mode":      settings.Mode,
		"queued":    counts[aiRunQueued],
		"needsUser": counts[aiRunNeedsUser],
	}
	if cfg, pacedStore, paced := h.aiApplyPacing(r.Context()); paced {
		if usage, err := pacedStore.AIApplyUsageSummary(r.Context(), profileID); err == nil {
			view := pacingView(cfg, settings, usage, time.Now())
			out["pacing"] = view
		}
	}
	httputil.WriteJSON(w, http.StatusOK, out)
}

type runnerResumeInfo struct {
	Available   bool   `json:"available"`
	Filename    string `json:"filename,omitempty"`
	ContentType string `json:"contentType,omitempty"`
	Path        string `json:"path,omitempty"`
}

type runnerAccount struct {
	SiteKey   string `json:"siteKey"`
	SiteLabel string `json:"siteLabel"`
	// Username is the login to type into a sign-in form: the stored account's
	// login, or the apply email for a new account (what older runners type
	// everywhere).
	Username string `json:"username"`
	// Email and SiteUsername are the candidate's sign-up identity: a sign-up
	// form gets the email in its email field and SiteUsername in a separate
	// username field.
	Email        string `json:"email"`
	SiteUsername string `json:"siteUsername"`
	Password     string `json:"password"`
	Exists       bool   `json:"exists"`
	// PasswordRef accompanies a fresh sign-up password: its ciphertext under
	// this run's scope. The runner echoes it on /account so the server stores
	// exactly the password typed without the plaintext travelling back.
	PasswordRef string `json:"passwordRef,omitempty"`
}

type runnerJob struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Company     string `json:"company"`
	Location    string `json:"location"`
	ApplyURL    string `json:"applyUrl"`
	Description string `json:"description"`
}

type runnerPacket struct {
	Job     runnerJob        `json:"job"`
	Profile ApplicantProfile `json:"profile"`
	// CoverLetter is empty, with policy.coverLetterHeld set, while a letter AI
	// wrote waits for the candidate's approval.
	CoverLetter string           `json:"coverLetter"`
	Resume      runnerResumeInfo `json:"resume"`
	Photo       runnerResumeInfo `json:"photo"`
	Account     runnerAccount    `json:"account"`
	Policy      map[string]any   `json:"policy"`
	// ApprovedAnswers are the answers the candidate approved on a review
	// hold; the runner fills them in verbatim.
	ApprovedAnswers []ReviewedAnswer `json:"approvedAnswers"`
}

// handleRunnerClaim leases the next queued run and returns everything the
// runner needs to complete it.
func (h *Handler) handleRunnerClaim(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, store, ok := h.runnerProfileContext(w, r)
	if !ok {
		return
	}
	profileID := p.ID
	var body struct {
		RunnerID string `json:"runnerId"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if strings.TrimSpace(body.RunnerID) == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "runnerId required")
		return
	}
	// A runner may claim directly without polling status first.
	if err := h.releaseExpiredAIApplyRuns(ctx, store, profileID); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "claim failed")
		return
	}
	settings, err := store.GetAIApplySettings(ctx, profileID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "settings query failed")
		return
	}
	if !settings.Enabled {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	// Without secret storage no site password can be handed out; refuse before
	// leasing so a misconfigured server does not fail the candidate's queue.
	if !sharedcrypto.SecretsEncryptionConfigured() {
		h.notifyQueueHold(ctx, profileID, "Secure site accounts are unavailable. Your applications will wait until they are available.")
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", errSecretsUnavailable.Error())
		return
	}
	vault, err := h.ensureApplyInbox(ctx, profileID)
	if err != nil {
		h.notifyQueueHold(ctx, profileID, "Your apply inbox is unavailable. Check inbox setup before retrying.")
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusServiceUnavailable, "apply inbox is not ready")
		return
	}
	if !h.currentApplyInboxHealth(ctx, &vault, p.Email).Active {
		h.notifyQueueHold(ctx, profileID, "Apply inbox delivery is unavailable. Your applications will wait until delivery is restored.")
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "Apply inbox delivery is not ready. Your queued applications will wait until it is restored.")
		return
	}
	trial := h.usesAIApplyTrial(ctx, p)
	var balance int
	if trial {
		var credits aiApplyTrial
		credits, err = h.trialCredits(ctx, profileID, pgtype.UUID{})
		balance = credits.Balance
	} else {
		balance, err = h.creditBalance(ctx, p, h.monthlyApplyCredits(ctx, p))
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "credit check failed")
		return
	}
	if balance <= 0 {
		h.notifyQueueHold(ctx, profileID, noApplicationCreditsMessage)
		httputil.WriteErrForRequest(w, r, http.StatusPaymentRequired, "", noApplicationCreditsMessage)
		return
	}
	cfg, pacedStore, paced := h.aiApplyPacing(ctx)
	for range aiApplyClaimSkips {
		// Each running run holds one credit until it finishes, so two runners
		// can never both submit on the last credit.
		var run *AIApplyRun
		var hold *AIApplyHold
		if paced {
			run, hold, err = pacedStore.ClaimPacedAIApplyRun(ctx, profileID, body.RunnerID, aiApplyLease, balance,
				&aiApplyClaimPacing{Config: cfg, PersonalDaily: settings.DailyLimit, TrialOnly: trial})
		} else {
			run, err = store.ClaimAIApplyRun(ctx, profileID, body.RunnerID, aiApplyLease, balance)
		}
		if hold != nil {
			writeAIApplyHold(w, *hold)
			return
		}
		if errors.Is(err, errAIApplyNoHeadroom) {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "claim failed")
			return
		}
		if run == nil {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		app, err := h.repo.GetApplication(ctx, run.ApplicationID, profileID)
		if err != nil {
			h.returnUncheckedRun(ctx, w, r, store, profileID, body.RunnerID, run, "Could not load application. Retry later.", err)
			return
		}
		if app == nil {
			h.closeUnavailableRun(ctx, store, profileID, run, body.RunnerID, aiRunCanceled, "application removed")
			continue
		}
		if app.Status != "saved" {
			if _, err := store.FinishAIApplyRun(ctx, profileID, run.ID, aiRunCanceled, "already applied", "", false, []string{aiRunRunning}, body.RunnerID); err != nil {
				slog.WarnContext(r.Context(), "jobs: AI Apply stale run close failed", "run", run.ID, "error", err)
			}
			h.releaseRunStart(ctx, profileID, run)
			continue
		}
		if aiApplyJobBoardURL(run.ApplyURL) {
			h.closeJobBoardRun(ctx, store, profileID, run, body.RunnerID)
			continue
		}
		reason, availabilityErr := h.applicationEligibilityReason(ctx, app.JobID, profileID)
		if availabilityErr != nil {
			h.returnUncheckedRun(ctx, w, r, store, profileID, body.RunnerID, run, "Could not verify job availability. Retry later.", availabilityErr)
			return
		}
		if reason != "" {
			h.closeUnavailableRun(ctx, store, profileID, run, body.RunnerID, aiRunFailed, reason)
			continue
		}
		if reason, err := h.claimDuplicateReason(ctx, profileID, settings.ReapplyCooldownDays, run, app); reason != "" {
			if err != nil {
				h.returnUncheckedRun(ctx, w, r, store, profileID, body.RunnerID, run, reason, err)
				return
			}
			h.closeUnavailableRun(ctx, store, profileID, run, body.RunnerID, aiRunCanceled, reason)
			continue
		}
		packet, err := h.buildRunnerPacket(ctx, store, p, settings, run, app)
		if err != nil {
			// The run's reason is shown to the candidate; err is logged below.
			h.closeUnavailableRun(ctx, store, profileID, run, body.RunnerID, aiRunFailed, "could not prepare the application")
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not prepare the application")
			return
		}
		h.PublishApplicationChange(ctx, profileID, run.ApplicationID, ApplicationChangeSourceAIApply)
		w.Header().Set("Cache-Control", "no-store")
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"run": run, "packet": packet})
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) closeUnavailableRun(ctx context.Context, store aiApplyStore, profileID string, run *AIApplyRun, runnerID, status, reason string) {
	closed, err := store.FinishAIApplyRun(ctx, profileID, run.ID, status, reason, "", false, []string{aiRunRunning}, runnerID)
	h.releaseRunStart(ctx, profileID, run)
	if err != nil {
		slog.WarnContext(ctx, "jobs: AI Apply could not close unavailable run", "run", run.ID, "error", err)
		return
	}
	if closed == nil || closed.Status != status {
		return
	}
	h.PublishApplicationChange(ctx, profileID, run.ApplicationID, ApplicationChangeSourceAIApply)
	h.notifyRun(ctx, profileID, closed, "AI Apply stopped: "+firstNonBlank(run.JobTitle, "an application"), aiApplySkipCopy(reason))
}

type aiApplyQueueHoldStore interface {
	NotifyAIApplyQueueHold(ctx context.Context, profileID, body string) error
}

func (h *Handler) notifyQueueHold(ctx context.Context, profileID, body string) {
	store := h.storesView().aiApplyQueueHoldStore
	ok := store != nil
	if !ok {
		return
	}
	if err := store.NotifyAIApplyQueueHold(ctx, profileID, body); err != nil {
		slog.WarnContext(ctx, "jobs: AI Apply queue alert failed", "profile", profileID, "error", err)
	}
}

func (h *Handler) buildRunnerPacket(ctx context.Context, store aiApplyStore, p *jobcontract.Profile, settings AIApplySettings, run *AIApplyRun, app *Application) (runnerPacket, error) {
	vault, err := h.ensureApplyInbox(ctx, p.ID)
	if err != nil {
		return runnerPacket{}, fmt.Errorf("apply inbox: %w", err)
	}
	packet := runnerPacket{
		Profile: applicantProfileForApplication(vault),
		Policy: map[string]any{
			"acceptRequiredConsents": settings.AcceptRequiredConsents,
			"maxPages":               aiApplyMaxPages,
			"reviewBeforeSubmit":     settings.ReviewBeforeSubmit && !run.Approved,
		},
		ApprovedAnswers: packetApprovedAnswers(run),
	}
	packet.Profile.ApplyInboxLocalPart = ""
	packet.Profile.Extra = nil
	packet.Job = runnerJob{ID: run.JobID, Title: app.JobTitle, Company: app.JobCompany, ApplyURL: run.ApplyURL}
	if run.JobID != "" {
		if job, err := h.repo.GetJob(ctx, run.JobID); err == nil && job != nil {
			packet.Job.Location = job.Location
			packet.Job.Description = clampLen(job.Description, aiApplyDescriptionLimit)
		}
	}
	letter, err := h.applicationCoverLetter(ctx, p.ID, app)
	if err != nil {
		return runnerPacket{}, fmt.Errorf("cover letter: %w", err)
	}
	if letter != nil {
		text, draft := letterForRun(letter, run)
		switch {
		case hasUnresolvedTemplateFields(text), draft:
			packet.Policy["coverLetterHeld"] = true
		default:
			packet.CoverLetter = text
		}
	}
	if snapshot := run.ResumeSnapshot; snapshot != nil {
		packet.Resume = runnerResumeInfo{
			Available: true, Filename: snapshot.Filename, ContentType: snapshot.ContentType,
			Path: "/ai-apply/runs/" + run.ID + "/resume",
		}
	} else if filename, contentType, ok := h.resolveResumeAttachmentMeta(ctx, p.ID, app); ok {
		packet.Resume = runnerResumeInfo{
			Available: true, Filename: filename, ContentType: contentType,
			Path: "/ai-apply/runs/" + run.ID + "/resume",
		}
	}
	if vault.HasPhoto {
		packet.Photo = runnerResumeInfo{Available: true, Path: "/ai-apply/runs/" + run.ID + "/photo"}
	}
	// Prefer any candidate-chosen shared username, falling back to generating one.
	siteUsername := ""
	if credStore, ok := h.aiApplyCredentialsStore(); ok {
		if rec, cerr := credStore.GetAIApplyCredentials(ctx, p.ID); cerr == nil {
			siteUsername = rec.Username
		}
	}
	if siteUsername == "" {
		generated, gerr := h.aiApplySiteUsername(ctx, store, p.ID, firstNonBlank(vault.FullName, p.DisplayName))
		if gerr != nil {
			slog.WarnContext(ctx, "jobs: AI Apply site username unavailable", "profile", p.ID, "error", gerr)
		} else {
			siteUsername = generated
		}
	}
	account, err := h.runnerAccount(ctx, store, p.ID, run, vault.ApplyInboxAddress, siteUsername, app.JobCompany)
	if err != nil {
		return runnerPacket{}, err
	}
	packet.Account = account
	if account.Password != "" {
		source := "site-account"
		switch {
		case account.PasswordRef != "":
			source = "generated"
		}
		telemetry.Event(ctx, "ai_apply.password.handout", "profileId", p.ID, "runId", run.ID, "siteKey", run.SiteKey, "source", source)
	}
	return packet, nil
}

// runnerAccount returns the stored account for the run's site, or a new
// random password for this site to sign up with. Every site gets its own, so
// a page that captures one cannot open the candidate's other accounts.
func (h *Handler) runnerAccount(ctx context.Context, store aiApplyStore, profileID string, run *AIApplyRun, email, siteUsername, company string) (runnerAccount, error) {
	out := runnerAccount{
		SiteKey:      run.SiteKey,
		SiteLabel:    aiApplySiteLabel(company, run.ATSProvider),
		Username:     email,
		Email:        email,
		SiteUsername: siteUsername,
	}
	if run.SiteKey != "" {
		existing, err := store.GetSiteAccountByKey(ctx, profileID, run.SiteKey)
		if err != nil {
			return out, err
		}
		if existing != nil {
			if plain, err := h.siteAccountPassword(profileID, existing); err == nil {
				out.Username = existing.Username
				out.Email = firstNonBlank(existing.LoginEmail, out.Email)
				out.Password = plain
				out.Exists = existing.Status != "failed"
				out.SiteLabel = firstNonBlank(existing.SiteLabel, out.SiteLabel)
				return out, nil
			}
			slog.WarnContext(ctx, "jobs: AI Apply stored site password unreadable; signing up afresh", "profile", profileID, "site", run.SiteKey)
		}
	}
	plain, refB64, err := signupPasswordForRun(profileID, run.ID)
	if err != nil {
		return out, fmt.Errorf("site password: %w", err)
	}
	out.Password = plain
	out.PasswordRef = refB64
	return out, nil
}

func (h *Handler) handleRunnerResume(w http.ResponseWriter, r *http.Request) {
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
	attachment, err := h.runnerResumeAttachment(r.Context(), profileID, run)
	if errors.Is(err, errResumeChanged) {
		held, holdErr := store.FinishAIApplyRun(r.Context(), profileID, run.ID, aiRunNeedsUser,
			"resume_changed", "", false, []string{aiRunRunning}, run.runnerID)
		if holdErr != nil {
			httputil.LogAndWriteErrForRequest(w, r, holdErr, http.StatusServiceUnavailable, "résumé review unavailable")
			return
		}
		if held == nil {
			httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "this run is no longer running")
			return
		}
		h.PublishApplicationChange(r.Context(), profileID, run.ApplicationID, ApplicationChangeSourceAIApply)
		h.notifyRun(r.Context(), profileID, held, "AI Apply needs you: "+run.JobTitle,
			"The résumé changed. Review it, cancel this run and queue the job again.")
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "resume_changed", "The selected résumé changed. Review it before applying.")
		return
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusServiceUnavailable, "résumé file unavailable")
		return
	}
	if attachment == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "no résumé file on record")
		return
	}
	writeResumeAttachment(w, attachment)
}
