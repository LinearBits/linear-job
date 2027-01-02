package jobs

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"strings"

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
	Targets          []PreflightTarget `json:"targets,omitempty"`
	UnavailableCount int               `json:"unavailableCount"`
	// Total is every distinct queued target; Inspected is how many of them the
	// browser/email/provider breakdown below looked at (a long queue is only counted).
	Total                int      `json:"total"`
	Inspected            int      `json:"inspected"`
	BrowserCount         int      `json:"browserCount"`
	EmailCount           int      `json:"emailCount"`
	MissingApplyURLCount int      `json:"missingApplyUrlCount"`
	Providers            []string `json:"providers"`
}

type PreflightTarget struct {
	Title       string `json:"title"`
	Company     string `json:"company"`
	Destination string `json:"destination"`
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
	CreditsReserved          int                     `json:"creditsReserved"`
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
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	store, ok := h.aiApplyStore(w, r)
	if !ok {
		return
	}

	var body struct {
		JobIDs          []string `json:"jobIds"`
		ApplicationIDs  []string `json:"applicationIds"`
		ResumeID        string   `json:"resumeId"`
		ResumeVariantID string   `json:"resumeVariantId"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}

	var vault *ApplicantProfile
	if isDBChecked(h.repo) {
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
	} else if *vault.WorkAuthorized && len(workCountries(vault)) == 0 {
		workAuthDetail = "Add the countries you can work in; questions that name a country will wait for you until then"
		warnings = append(warnings, workAuthDetail)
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
	summary, loadedApps := h.inspectPreflightTargetsWithApps(ctx, p.ID, body.JobIDs, body.ApplicationIDs)
	if summary.UnavailableCount > 0 {
		blockers = append(blockers, fmt.Sprintf("%d selected jobs are old, closed, or unavailable. Remove them before applying.", summary.UnavailableCount))
	}
	if summary.MissingApplyURLCount > 0 {
		warnings = append(warnings, fmt.Sprintf("%d job%s %s no apply link or email address", summary.MissingApplyURLCount, pluralSuffix(summary.MissingApplyURLCount), haveOrHas(summary.MissingApplyURLCount)))
	}

	// 4. Real Document / Résumé Readiness
	var hasResume bool
	var resumeDetail string
	if body.ResumeID != "" || body.ResumeVariantID != "" {
		selection := &Application{ResumeID: &body.ResumeID, ResumeVariantID: &body.ResumeVariantID}
		file := h.resolveResumeAttachment(ctx, p.ID, selection)
		hasResume = file != nil && len(file.Content) > 0
		resumeDetail = "The selected résumé is unavailable."
		if hasResume {
			resumeDetail = "Selected résumé · " + file.Filename
		}
	} else {
		hasResume, resumeDetail = h.checkPreflightResumeWithApps(ctx, p.ID, vault, body.ApplicationIDs, loadedApps)
	}
	if hasResume && len(body.JobIDs) > 0 && len(body.ApplicationIDs) > 0 && body.ResumeID == "" && body.ResumeVariantID == "" {
		if ok, detail := h.checkPreflightResumeWithApps(ctx, p.ID, vault, nil, nil); !ok {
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
			warnings = append(warnings, "Connect the Linear Jobs Companion extension and turn on its AI Apply runner")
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

	credits, err := h.profileCredits(ctx, p)
	if err != nil {
		slog.WarnContext(r.Context(), "jobs: preflight credit balance failed", "profile", p.ID, "error", err)
	}
	creditsBalance := credits.available()
	creditsNeeded := 1
	if summary.Total > 0 {
		creditsNeeded = max(0, summary.Total-h.preflightCreditsHeld(ctx, store, p.ID, body.ApplicationIDs))
	}
	creditsPassed := creditsBalance >= creditsNeeded
	creditsDetail := fmt.Sprintf("%d credit%s left", creditsBalance, pluralSuffix(creditsBalance))
	switch {
	case creditsNeeded == 0:
		creditsDetail = "Credits for these applications are already held"
	case credits.allHeld():
		blockers = append(blockers, creditsHeldMessage)
		creditsDetail = "No free credits left"
	case creditsBalance <= 0:
		blockers = append(blockers, "You are out of application credits")
		creditsDetail = "No credits left"
	case !creditsPassed:
		warnings = append(warnings, fmt.Sprintf("%d credit%s left for %d job%s", creditsBalance, pluralSuffix(creditsBalance), creditsNeeded, pluralSuffix(creditsNeeded)))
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
		CreditsReserved:          credits.reserved,
		RunnerConnected:          runnerConnected,
	})
}

// preflightCreditsHeld counts the targets with an open AI Apply run: that run
// already holds, or spent, the credit the application needs.
func (h *Handler) preflightCreditsHeld(ctx context.Context, store aiApplyStore, profileID string, applicationIDs []string) int {
	if len(applicationIDs) == 0 {
		return 0
	}
	open, err := store.ListOpenAIApplyApplications(ctx, profileID)
	if err != nil {
		slog.WarnContext(ctx, "jobs: preflight open runs lookup failed", "profile", profileID, "error", err)
		return 0
	}
	targets := make(map[string]bool, len(applicationIDs))
	for _, id := range applicationIDs {
		targets[strings.ToLower(strings.TrimSpace(id))] = true
	}
	held := 0
	for _, item := range open {
		if targets[item.ApplicationID] {
			held++
		}
	}
	return held
}
