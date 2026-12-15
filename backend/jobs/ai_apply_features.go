package jobs

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	sharedcrypto "github.com/LinearBits/linear-bits/shared/crypto"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// PreflightCheck represents an individual readiness check item for AI Apply.
type PreflightCheck struct {
	ID       string `json:"id"`
	Category string `json:"category"`
	Label    string `json:"label"`
	Passed   bool   `json:"passed"`
	Detail   string `json:"detail"`
	Severity string `json:"severity"` // "blocker" | "warning" | "info"
}

// PreflightTargetSummary summarizes the channel and ATS breakdown of targeted roles.
type PreflightTargetSummary struct {
	UnavailableCount int `json:"unavailableCount"`
	// Total is every distinct queued target; Inspected is how many of them the
	// browser/email/provider breakdown below looked at (a long queue is only counted).
	Total                int      `json:"total"`
	Inspected            int      `json:"inspected"`
	BrowserCount         int      `json:"browserCount"`
	EmailCount           int      `json:"emailCount"`
	MissingApplyURLCount int      `json:"missingApplyUrlCount"`
	Providers            []string `json:"providers"`
}

// PreflightResponse is returned by POST /api/jobs/ai-apply/preflight.
type PreflightResponse struct {
	Ready                    bool                    `json:"ready"`
	Score                    int                     `json:"score"`
	TargetJobs               int                     `json:"targetJobs"`
	Checks                   []PreflightCheck        `json:"checks"`
	Warnings                 []string                `json:"warnings"`
	Blockers                 []string                `json:"blockers"`
	AtsCompatibility         map[string]int          `json:"atsCompatibility"`
	EstimatedMinutes         int                     `json:"estimatedMinutes"`
	TargetSummary            *PreflightTargetSummary `json:"targetSummary,omitempty"`
	UnansweredQuestionsCount int                     `json:"unansweredQuestionsCount"`
	CreditsBalance           int                     `json:"creditsBalance"`
	RunnerConnected          bool                    `json:"runnerConnected"`
}

var atsCompatibilityRatings = map[string]int{
	"greenhouse":      98,
	"lever":           96,
	"ashby":           95,
	"smartrecruiters": 94,
	"workable":        94,
	"bamboohr":        92,
	"workday":         90,
	"icims":           88,
	"breezy":          92,
	"rippling":        93,
	"gem":             91,
	"taleo":           82,
	"successfactors":  80,
	"jobvite":         85,
	"email":           99,
}

// handleAIApplyPreflight validates application prerequisites before queuing runs.
func (h *Handler) handleAIApplyPreflight(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if code, msg := h.requireEntitlement(ctx, p, jobcontract.FlagAutoApply); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	store, ok := h.aiApplyStore(w)
	if !ok {
		return
	}

	var body struct {
		JobIDs         []string `json:"jobIds"`
		ApplicationIDs []string `json:"applicationIds"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}

	var vault *ApplicantProfile
	if _, ok := h.repo.(*Repository); ok {
		if ensured, err := h.ensureApplyInbox(ctx, p.ID); err == nil {
			vault = &ensured
		}
	}
	if vault == nil {
		vault, _ = h.repo.GetApplicantProfile(ctx, p.ID)
	}
	if vault == nil {
		vault = &ApplicantProfile{}
	}

	checks := make([]PreflightCheck, 0, 10)
	warnings := make([]string, 0)
	blockers := make([]string, 0)

	// 1. Identity & Contact Checks
	hasName := strings.TrimSpace(vault.FullName) != ""
	nameDetail := "Add your name in your applicant profile"
	if hasName {
		nameDetail = vault.FullName
	} else {
		blockers = append(blockers, "Add your full name to your applicant profile")
	}
	checks = append(checks, PreflightCheck{
		ID:       "profile-name",
		Category: "Contact",
		Label:    "Full name",
		Passed:   hasName,
		Detail:   nameDetail,
		Severity: "blocker",
	})

	contactEmail := firstNonBlank(vault.ApplyInboxAddress, vault.Email)
	hasEmail := contactEmail != ""
	emailDetail := "No apply address or contact email yet"
	if hasEmail {
		emailDetail = contactEmail
	} else {
		blockers = append(blockers, "Set up your apply address or a contact email")
	}
	if hasEmail {
		health := h.currentApplyInboxHealth(ctx, vault, p.Email)
		if !health.Active {
			hasEmail = false
			emailDetail = "Mail delivery is not ready yet"
			blockers = append(blockers, "Your apply inbox cannot receive verification emails or employer replies yet")
		}
	}
	checks = append(checks, PreflightCheck{
		ID:       "profile-email",
		Category: "Contact",
		Label:    "Apply address",
		Passed:   hasEmail,
		Detail:   emailDetail,
		Severity: "blocker",
	})

	hasPhone := strings.TrimSpace(vault.Phone) != ""
	phoneDetail := "No phone number yet"
	if hasPhone {
		phoneDetail = vault.Phone
	} else {
		warnings = append(warnings, "Add a phone number; most application forms ask for one")
	}
	checks = append(checks, PreflightCheck{
		ID:       "profile-phone",
		Category: "Contact",
		Label:    "Phone",
		Passed:   hasPhone,
		Detail:   phoneDetail,
		Severity: "warning",
	})

	locationStr := firstNonBlank(vault.Location, vault.City, vault.Country)
	hasLocation := locationStr != ""
	locationDetail := "No city or location yet"
	if hasLocation {
		locationDetail = locationStr
	} else {
		warnings = append(warnings, "Add your city; location questions will wait for you until then")
	}
	checks = append(checks, PreflightCheck{
		ID:       "profile-location",
		Category: "Contact",
		Label:    "Location",
		Passed:   hasLocation,
		Detail:   locationDetail,
		Severity: "warning",
	})

	// 2. Work Authorization
	hasWorkAuth := vault.WorkAuthorized != nil && vault.NeedsSponsorship != nil
	workAuthDetail := "Answers eligibility and sponsorship questions"
	if !hasWorkAuth {
		workAuthDetail = "Set work authorization and sponsorship in your applicant profile"
		warnings = append(warnings, "Set work authorization and sponsorship; forms that ask will pause for you")
	}
	checks = append(checks, PreflightCheck{
		ID:       "profile-work-auth",
		Category: "Eligibility",
		Label:    "Work authorization",
		Passed:   hasWorkAuth,
		Detail:   workAuthDetail,
		Severity: "warning",
	})

	// 3. Target Job Breakdown (every target counted; the first 25 of each kind inspected)
	summary := h.inspectPreflightTargets(ctx, p.ID, body.JobIDs, body.ApplicationIDs)
	if summary.UnavailableCount > 0 {
		blockers = append(blockers, fmt.Sprintf("%d selected jobs are old, closed, or unavailable. Remove them before applying.", summary.UnavailableCount))
	}
	if summary.MissingApplyURLCount > 0 {
		warnings = append(warnings, fmt.Sprintf("%d job%s %s no apply link or email address", summary.MissingApplyURLCount, pluralSuffix(summary.MissingApplyURLCount), haveOrHas(summary.MissingApplyURLCount)))
	}

	// 4. Real Document / Résumé Readiness
	hasResume, resumeDetail := h.checkPreflightResume(ctx, p.ID, vault, body.ApplicationIDs)
	if hasResume && len(body.JobIDs) > 0 && len(body.ApplicationIDs) > 0 {
		if ok, detail := h.checkPreflightResume(ctx, p.ID, vault, nil); !ok {
			hasResume, resumeDetail = false, detail
		}
	}
	if !hasResume {
		blockers = append(blockers, "Upload a résumé in Résumé Studio so AI Apply can attach it")
	}
	checks = append(checks, PreflightCheck{
		ID:       "profile-resume",
		Category: "Documents",
		Label:    "Résumé",
		Passed:   hasResume,
		Detail:   resumeDetail,
		Severity: "blocker",
	})

	// 5. Answer Library & Open Unanswered Questions
	answerCount, openRequestCount := h.checkPreflightAnswers(ctx, p.ID)
	answersPassed := answerCount > 0 && openRequestCount == 0
	answersDetail := fmt.Sprintf("%d saved answer%s", answerCount, pluralSuffix(answerCount))
	if openRequestCount > 0 {
		answersDetail = fmt.Sprintf("%d saved answer%s · %d question%s waiting", answerCount, pluralSuffix(answerCount), openRequestCount, pluralSuffix(openRequestCount))
		warnings = append(warnings, fmt.Sprintf("%d form question%s %s waiting for your answer", openRequestCount, pluralSuffix(openRequestCount), isOrAre(openRequestCount)))
	} else if answerCount == 0 {
		warnings = append(warnings, "Your Answer Library is empty; saved answers to common questions mean fewer pauses")
	}
	checks = append(checks, PreflightCheck{
		ID:       "answer-library",
		Category: "Answers",
		Label:    "Saved answers",
		Passed:   answersPassed,
		Detail:   answersDetail,
		Severity: "warning",
	})

	// 6. Engine, Credits & Runner Device Check
	settings, err := store.GetAIApplySettings(ctx, p.ID)
	enabled := err == nil && settings.Enabled
	mode := "disabled"
	if err == nil {
		mode = settings.Mode
	}
	if !enabled {
		warnings = append(warnings, "AI Apply is paused; turn it on to start applying")
	}
	checks = append(checks, PreflightCheck{
		ID:       "settings-enabled",
		Category: "Engine",
		Label:    "AI Apply is on",
		Passed:   enabled,
		Detail:   aiApplyModeLabel(mode),
		Severity: "warning",
	})

	runnerConnected := h.extensionRunner(ctx, p.ID).Connected
	runnerPassed := runnerConnected || (summary.Total > 0 && summary.BrowserCount == 0)
	runnerDetail := "Paired. Check the extension is online with its runner on"
	if !runnerConnected {
		if summary.Total > 0 && summary.BrowserCount == 0 {
			runnerDetail = "Email applications only; no extension needed"
		} else {
			runnerDetail = "Not connected; browser applications wait in the queue"
			warnings = append(warnings, "Connect the Linear Job Companion extension and turn on its AI Apply runner")
		}
	}
	checks = append(checks, PreflightCheck{
		ID:       "runner-connected",
		Category: "Runner",
		Label:    "Companion extension",
		Passed:   runnerPassed,
		Detail:   runnerDetail,
		Severity: "warning",
	})

	creditsBalance, err := h.availableCredits(ctx, p)
	if err != nil {
		slog.Warn("jobs: preflight credit balance failed", "profile", p.ID, "error", err)
	}
	creditsPassed := creditsBalance >= max(1, summary.Total)
	creditsDetail := fmt.Sprintf("%d credit%s left", creditsBalance, pluralSuffix(creditsBalance))
	if creditsBalance <= 0 {
		blockers = append(blockers, "You are out of application credits")
		creditsDetail = "No credits left"
	} else if !creditsPassed {
		warnings = append(warnings, fmt.Sprintf("%d credit%s left for %d job%s", creditsBalance, pluralSuffix(creditsBalance), summary.Total, pluralSuffix(summary.Total)))
	}
	checks = append(checks, PreflightCheck{
		ID:       "credits-balance",
		Category: "Quota",
		Label:    "Credits",
		Passed:   creditsPassed,
		Detail:   creditsDetail,
		Severity: "blocker",
	})

	secretsReady := sharedcrypto.SecretsEncryptionConfigured()
	if !secretsReady && summary.BrowserCount > 0 {
		warnings = append(warnings, "AI Apply cannot create employer site accounts right now; sites that need one will pause for you to sign in")
	}
	if summary.BrowserCount > 0 || secretsReady {
		secretDetail := "Site passwords are encrypted"
		if !secretsReady {
			secretDetail = "Not available right now; sites that need an account pause for you"
		}
		checks = append(checks, PreflightCheck{
			ID:       "secrets-ready",
			Category: "Security",
			Label:    "Site passwords",
			Passed:   secretsReady,
			Detail:   secretDetail,
			Severity: "warning",
		})
	}

	passedCount := 0
	for _, c := range checks {
		if c.Passed {
			passedCount++
		}
	}
	score := 0
	if len(checks) > 0 {
		score = (passedCount * 100) / len(checks)
	}

	// No queued jobs is a check of the profile alone: it reports zero jobs, not one.
	targetCount := summary.Total
	if targetCount == 0 {
		targetCount = len(body.JobIDs) + len(body.ApplicationIDs)
	}
	estMinutes := 0
	if targetCount > 0 {
		// Targets only counted are timed like a browser form, the slower kind.
		estMinutes = max(1, summary.BrowserCount*2+(summary.EmailCount+4)/5+(summary.Total-summary.Inspected)*2)
		if summary.Total == 0 {
			estMinutes = targetCount * 2
		}
	}

	var targetSummaryPtr *PreflightTargetSummary
	if summary.Total > 0 {
		targetSummaryPtr = &summary
	}

	httputil.WriteJSON(w, http.StatusOK, PreflightResponse{
		Ready:                    len(blockers) == 0,
		Score:                    score,
		TargetJobs:               targetCount,
		Checks:                   checks,
		Warnings:                 warnings,
		Blockers:                 blockers,
		AtsCompatibility:         atsCompatibilityRatings,
		EstimatedMinutes:         estMinutes,
		TargetSummary:            targetSummaryPtr,
		UnansweredQuestionsCount: openRequestCount,
		CreditsBalance:           creditsBalance,
		RunnerConnected:          runnerConnected,
	})
}

// Preflight reads up to maxPreflightInspected applications and as many jobs
// one by one for the breakdown; past that it only counts distinct ids, up to
// maxPreflightCounted, so a long queue costs no more reads.
const (
	maxPreflightInspected = 25
	maxPreflightCounted   = 5000
)

func (h *Handler) inspectPreflightTargets(ctx context.Context, profileID string, jobIDs, appIDs []string) PreflightTargetSummary {
	summary := PreflightTargetSummary{Providers: []string{}}
	seenProvider := map[string]bool{}
	addTarget := func(channel, provider string, hasTarget bool) {
		summary.Total++
		summary.Inspected++
		if !hasTarget {
			summary.MissingApplyURLCount++
			return
		}
		if channel == "email" {
			summary.EmailCount++
		} else {
			summary.BrowserCount++
		}
		if provider != "" && !seenProvider[provider] {
			seenProvider[provider] = true
			summary.Providers = append(summary.Providers, provider)
		}
	}

	// Applications first: a job named both directly and through its
	// application (the queue sends both) is one target, not two.
	// Ids past the inspected ones are counted unread: an application's job is
	// then unknown, so a client naming both for a long queue counts both.
	seenApp := map[string]bool{}
	coveredJob := map[string]bool{}
	for _, aid := range appIDs {
		aid = strings.TrimSpace(aid)
		if aid == "" || seenApp[aid] {
			continue
		}
		if len(seenApp) >= maxPreflightCounted {
			break
		}
		seenApp[aid] = true
		if len(seenApp) > maxPreflightInspected {
			summary.Total++
			continue
		}
		app, err := h.repo.GetApplication(ctx, aid, profileID)
		if err != nil || app == nil {
			summary.Total++
			summary.Inspected++
			summary.UnavailableCount++
			continue
		}
		if app.JobID != "" {
			coveredJob[app.JobID] = true
		}
		if reason, err := h.applicationEligibilityReason(ctx, app.JobID, profileID); err != nil || reason != "" {
			summary.Total++
			summary.Inspected++
			summary.UnavailableCount++
			continue
		}
		applyURL := firstNonBlank(app.SourceURL, app.CanonicalURL)
		if app.Job != nil && app.Job.ApplyURL != "" {
			applyURL = app.Job.ApplyURL
		}
		if h.employerApplyEmail(ctx, app, applyURL) != "" {
			addTarget("email", "email", true)
			continue
		}
		safe := safeApplyURL(applyURL)
		source := app.ATSProvider
		if app.Job != nil && app.Job.Source != "" {
			source = app.Job.Source
		}
		provider := detectApplyATS(safe, source)
		addTarget("browser", provider, safe != "")
	}

	seenJob := 0
	for _, jid := range jobIDs {
		jid = strings.TrimSpace(jid)
		if jid == "" || coveredJob[jid] {
			continue
		}
		if seenJob >= maxPreflightCounted {
			break
		}
		coveredJob[jid] = true
		seenJob++
		if seenJob > maxPreflightInspected {
			summary.Total++
			continue
		}
		job, err := h.repo.GetJob(ctx, jid)
		if err != nil || job == nil || (job.OwnerProfileID != "" && job.OwnerProfileID != profileID) || !job.applicationEligibility().CanApply {
			summary.Total++
			summary.Inspected++
			summary.UnavailableCount++
			continue
		}
		if ResolveApplyEmail(job.ApplyEmail, job.ApplyURL) != "" {
			addTarget("email", "email", true)
			continue
		}
		safe := safeApplyURL(job.ApplyURL)
		provider := detectApplyATS(safe, job.Source)
		addTarget("browser", provider, safe != "")
	}

	return summary
}

func (h *Handler) checkPreflightResume(ctx context.Context, profileID string, _ *ApplicantProfile, appIDs []string) (bool, string) {
	if h.resumes == nil {
		return false, "Résumé attachment service is unavailable"
	}
	// Each check loads (or, for a tailored variant, renders) a whole document
	// and the page sends every open run, so like the target breakdown this
	// checks the first aiApplyBatchLimit, each distinct résumé once.
	checked, selected := 0, 0
	seen := make(map[string]bool)
	resolved := make(map[string]bool)
	for _, aid := range appIDs {
		aid = strings.TrimSpace(aid)
		folded := strings.ToLower(aid)
		if aid == "" || seen[folded] {
			continue
		}
		seen[folded] = true
		selected++
		if checked >= aiApplyBatchLimit {
			continue
		}
		app, err := h.repo.GetApplication(ctx, aid, profileID)
		if err != nil || app == nil {
			return false, "Could not verify a selected application's résumé; refresh and retry"
		}
		key := resumeSelectionKey(app)
		if !resolved[key] {
			if att := h.resolveResumeAttachment(ctx, profileID, app); att == nil || len(att.Content) == 0 {
				return false, "A selected application has no usable résumé attachment; choose a résumé in its application kit"
			}
			resolved[key] = true
		}
		checked++
	}
	if checked > 0 && checked < selected {
		return true, fmt.Sprintf("Résumé attachments available for the first %d of %d selected applications", checked, selected)
	}
	if checked > 0 {
		return true, fmt.Sprintf("Résumé attachments available for all %d selected applications", checked)
	}
	if att := h.resolveResumeAttachment(ctx, profileID, &Application{}); att != nil && len(att.Content) > 0 {
		return true, fmt.Sprintf("Primary résumé attachment available (%s)", att.Filename)
	}
	return false, "No usable résumé attachment found; upload or export one in Résumé Studio"
}

// resumeSelectionKey names the document resolveResumeAttachment picks for app.
func resumeSelectionKey(app *Application) string {
	switch {
	case app.ResumeVariantID != nil && *app.ResumeVariantID != "":
		return "variant:" + *app.ResumeVariantID
	case app.ResumeID != nil && *app.ResumeID != "":
		return "resume:" + *app.ResumeID
	}
	return "latest"
}

func (h *Handler) checkPreflightAnswers(ctx context.Context, profileID string) (int, int) {
	answers, err := h.repo.ListAnswers(ctx, profileID)
	answerCount := 0
	if err == nil {
		answerCount = len(answers)
	}
	openRequests := 0
	if ls, ok := h.learningStore(); ok {
		if reqs, err := ls.ListAnswerRequests(ctx, profileID, maxAnswerRequests, answeredRequestLabels(answers)...); err == nil {
			openRequests = len(reqs)
		}
	}
	return answerCount, openRequests
}

// extensionRunner reports whether a companion with an unexpired token is
// paired, and when one was last used.
func (h *Handler) extensionRunner(ctx context.Context, profileID string) aiApplyRunner {
	runner := aiApplyRunner{}
	ext, ok := h.repo.(extensionDataStore)
	if !ok {
		return runner
	}
	devices, err := ext.ListExtensionDevices(ctx, profileID)
	if err != nil {
		return runner
	}
	now := time.Now()
	for _, d := range devices {
		if !d.ExpiresAt.After(now) {
			continue
		}
		runner.Connected = true
		if d.LastUsedAt != nil && (runner.LastSeenAt == nil || d.LastUsedAt.After(*runner.LastSeenAt)) {
			runner.LastSeenAt = d.LastUsedAt
		}
	}
	return runner
}

func haveOrHas(n int) string {
	if n == 1 {
		return "has"
	}
	return "have"
}

func isOrAre(n int) string {
	if n == 1 {
		return "is"
	}
	return "are"
}

// aiApplyModeLabel names an AI Apply mode the way the settings card does.
func aiApplyModeLabel(mode string) string {
	switch mode {
	case "manual":
		return "Manual: you pick the jobs"
	case "hybrid":
		return "Hybrid: auto + review"
	case "auto":
		return "Automatic: picks for you"
	case "disabled", "":
		return "Off"
	default:
		return mode
	}
}
