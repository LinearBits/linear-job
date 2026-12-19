package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/internal/jobai"
	"github.com/LinearBits/linear-job/internal/resumefocus"
	"github.com/LinearBits/linear-bits/shared/httputil"
	entitlement "github.com/LinearBits/linear-bits/shared/jobcontract"
)

// SimulateResponse is returned by POST /api/jobs/ai-apply/simulate.
type SimulateResponse struct {
	JobID             string            `json:"jobId"`
	ApplicationID     string            `json:"applicationId,omitempty"`
	RoleTitle         string            `json:"roleTitle"`
	Company           string            `json:"company"`
	Channel           string            `json:"channel"`
	AtsProvider       string            `json:"atsProvider"`
	AtsCompatibility  int               `json:"atsCompatibility"`
	MatchBefore       int               `json:"matchBefore,omitempty"`
	MatchAfter        int               `json:"matchAfter,omitempty"`
	MatchedSkills     []string          `json:"matchedSkills,omitempty"`
	MissingSkills     []string          `json:"missingSkills,omitempty"`
	ContactMapping    map[string]string `json:"contactMapping"`
	SimulatedAnswers  []SimulatedAnswer `json:"simulatedAnswers"`
	TailoredResume    string            `json:"tailoredResume"`
	CoverLetterDraft  string            `json:"coverLetterDraft"`
	PredictedStages   []string          `json:"predictedStages"`
	EstimatedDuration string            `json:"estimatedDuration"`
	ConfidenceScore   float64           `json:"confidenceScore"`
	// AIUnavailable is set when AI drafts were asked for but no AI runtime is
	// available, so the preview shows saved, profile and template answers only.
	AIUnavailable bool `json:"aiUnavailable,omitempty"`
}

// SimulatedAnswer represents a preview of how a screening question will be filled.
type SimulatedAnswer struct {
	Question   string  `json:"question"`
	Answer     string  `json:"answer"`
	Source     string  `json:"source"` // "profile" | "saved" | "ai" | "template" | "none"
	Confidence float64 `json:"confidence"`
	AutoFill   bool    `json:"autoFill"`
}

type simQuestionInput struct {
	Label    string
	Type     string
	Options  []string
	Required bool
}

// handleAIApplySimulate performs a non-destructive dry-run simulation of a job application.
// aiApplySimulateTimeout bounds the AI drafting in one practice run; what is
// not drafted by then falls back to the templates.
const aiApplySimulateTimeout = 90 * time.Second

func (h *Handler) handleAIApplySimulate(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if code, msg := h.requireEntitlement(ctx, p, entitlement.FlagAutoApply); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}

	var body struct {
		JobID         string `json:"jobId"`
		ApplicationID string `json:"applicationId"`
		ResumeID      string `json:"resumeId"`
		UseAI         bool   `json:"useAi"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	jobID := strings.TrimSpace(body.JobID)
	appID := strings.TrimSpace(body.ApplicationID)
	if jobID == "" && appID == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "jobId or applicationId is required")
		return
	}

	var job *JobDetail
	var app *Application
	if appID != "" {
		if loaded, err := h.repo.GetApplication(ctx, appID, p.ID); err == nil && loaded != nil {
			app = loaded
			if jobID == "" && app.JobID != "" {
				jobID = app.JobID
			}
		}
	}
	if jobID != "" {
		if loaded, err := h.repo.GetJob(ctx, jobID); err == nil && loaded != nil {
			if loaded.OwnerProfileID == "" || loaded.OwnerProfileID == p.ID {
				if visible, verr := h.jobVisibleTo(ctx, jobID, p.ID); verr == nil && visible {
					job = loaded
				}
			}
		}
	}
	if job == nil && app == nil {
		httputil.WriteErr(w, http.StatusNotFound, "job or application not found")
		return
	}

	vault, _ := h.repo.GetApplicantProfile(ctx, p.ID)
	if vault == nil {
		vault = &ApplicantProfile{FullName: firstNonBlank(p.DisplayName, "Applicant"), Email: p.Email}
	}

	roleTitle := "Role Application"
	company := "Target Employer"
	department := ""
	description := ""
	applyURL := ""
	applyEmail := ""
	source := ""
	if job != nil {
		roleTitle = firstNonBlank(job.Title, roleTitle)
		company = firstNonBlank(job.CompanyName, company)
		department = job.Department
		description = job.Description
		applyURL = job.ApplyURL
		applyEmail = job.ApplyEmail
		source = job.Source
	}
	if app != nil {
		roleTitle = firstNonBlank(app.JobTitle, roleTitle)
		company = firstNonBlank(app.JobCompany, company)
		if description == "" {
			description = app.CapturedDescription
		}
		if applyURL == "" {
			applyURL = firstNonBlank(app.SourceURL, app.CanonicalURL)
		}
		if source == "" {
			source = app.ATSProvider
		}
	}

	channel := "browser"
	atsProvider := detectApplyATS(applyURL, source)
	if ResolveApplyEmail(applyEmail, applyURL) != "" {
		channel = "email"
		atsProvider = "email"
	}

	compat, ok := atsCompatibilityRatings[atsProvider]
	if !ok {
		compat = 85
	}

	// Predicted stages grounded in channel + ATS
	var stages []string
	estDuration := "1m 35s"
	if channel == "email" {
		stages = []string{
			"Send from your apply address",
			"Attach your résumé",
			"Attach your cover letter (no unfilled placeholders)",
			"Email the employer",
			"Save a delivery receipt",
		}
		estDuration = "~15s (Email)"
	} else if atsProvider == "workday" {
		stages = []string{
			"Sign in or create your Workday account",
			"My Information: your contact details",
			"My Experience: upload your résumé",
			"Application Questions: screening answers",
			"Voluntary Disclosures: only what you saved",
			"Review and submit",
		}
		estDuration = "~2m 30s (Workday)"
	} else {
		stages = []string{
			"Open the application and check it is the employer's site",
			"Fill your contact details",
			"Upload your résumé and cover letter",
			"Answer screening questions: saved answers, then profile, then AI",
			"Voluntary demographic questions: only what you saved",
			"Submit and save the confirmation",
		}
	}

	// Real contact mapping from ApplicantProfile
	contactMapping := map[string]string{
		"Full name":           firstNonBlank(vault.FullName, "(Missing)"),
		"Apply email":         firstNonBlank(vault.ApplyInboxAddress, vault.Email, "(Missing)"),
		"Phone":               firstNonBlank(vault.Phone, "(Not set)"),
		"Location":            firstNonBlank(vault.Location, vault.City, vault.Country, "(Not set)"),
		"LinkedIn":            firstNonBlank(vault.LinkedInURL, "(Not set)"),
		"GitHub or portfolio": firstNonBlank(vault.GitHubURL, vault.PortfolioURL, "(Not set)"),
		"Work authorized":     formatOptBool(vault.WorkAuthorized),
		"Needs sponsorship":   formatOptBool(vault.NeedsSponsorship),
	}

	// Real cover letter preview
	coverLetter := ""
	if app != nil && app.CoverLetterID != nil && *app.CoverLetterID != "" {
		if letter, err := h.repo.GetCoverLetter(ctx, *app.CoverLetterID, p.ID); err == nil && letter != nil && !hasUnresolvedTemplateFields(letter.Body) {
			coverLetter = letter.Body
		}
	}

	// Real résumé match & tailoring preview
	resumeID := strings.TrimSpace(body.ResumeID)
	if resumeID == "" && app != nil && app.ResumeID != nil {
		resumeID = *app.ResumeID
	}
	mapping := h.resumeMappingFor(ctx, p.ID, resumeID)
	jobData := JobMatchData{
		ID:          jobID,
		Title:       roleTitle,
		Department:  department,
		Description: description,
		CompanyName: company,
	}
	var matchBefore, matchAfter int
	var matchedSkills, missingSkills []string
	tailoredSummary := "No parsed résumé attached yet; upload a résumé in Résumé Studio to unlock keyword tailoring."
	if len(mapping) > 0 {
		before := evaluateJobMatch(mapping, jobData)
		matchBefore = before.Score
		matchedSkills = before.MatchedSkills
		missingSkills = before.MissingSkills
		focus := buildTailorFocus(roleTitle, before.MatchedSkills, before.MissingSkills)
		if reordered, err := resumefocus.ReorderMappingForFocus(mapping, focus); err == nil && len(reordered) > 0 {
			after := evaluateJobMatch(reordered, jobData)
			matchAfter = after.Score
		} else {
			matchAfter = matchBefore
		}
		tailoredSummary = fmt.Sprintf("Match score %d%% → %d%% · %d matched skill(s), %d skill gap(s) surfaced.",
			matchBefore, matchAfter, len(matchedSkills), len(missingSkills))
	}

	// Real answer library + profile + optional AI resolution on realistic questions
	library, _ := h.repo.ListAnswers(ctx, p.ID)
	libraryIndex := indexAnswerLibrary(library)
	exactIndex := libraryIndex.exact
	questions := buildSimulationQuestions(job, company, atsProvider)

	var aiDrafter func(context.Context, aiQuestion) string
	aiUnavailable := false
	aiCtx := ctx
	if body.UseAI {
		// The same runtime the runner uses: platform AI only when the plan includes it.
		aiClient := h.aiApplyAIClient(ctx, p)
		aiUnavailable = aiClient == nil
		if aiClient != nil {
			// A practice run drafts a letter and a dozen answers; a slow
			// model must not hold the request open.
			var cancel context.CancelFunc
			aiCtx, cancel = context.WithTimeout(ctx, aiApplySimulateTimeout)
			defer cancel()
			resumeSummary := clampLen(string(mapping), 12000)
			aiDrafter = func(dctx context.Context, q aiQuestion) string {
				draft, derr := jobai.AnswerScreeningQuestion(dctx, aiClient, q.Label, roleTitle, company, clampLen(description, 6000), resumeSummary)
				if derr != nil {
					return ""
				}
				return strings.TrimSpace(draft)
			}
			if coverLetter == "" && len(mapping) > 0 && description != "" {
				if draft, derr := jobai.GenerateCoverLetter(aiCtx, aiClient, mapping, roleTitle, company, clampLen(description, 6000), "professional"); derr == nil && strings.TrimSpace(draft) != "" && !hasUnresolvedTemplateFields(draft) {
					coverLetter = strings.TrimSpace(draft)
				}
			}
		}
	}
	if coverLetter == "" {
		coverLetter = buildGroundedCoverLetterPreview(vault, roleTitle, company, matchedSkills)
	}

	simRun := &AIApplyRun{JobID: jobID}
	simApp := &Application{JobTitle: roleTitle, JobCompany: company}
	tmplDrafter := templateDrafter(simRun, simApp)

	simulatedAnswers := make([]SimulatedAnswer, 0, len(questions))
	totalConf := 0.0
	for _, sq := range questions {
		q := aiQuestion{Label: sq.Label, Type: sq.Type, Options: sq.Options, Required: sq.Required}
		var ans, src string
		var conf float64

		if !jobSpecificQuestion(q.Label) {
			if exact, ok := exactAnswerFromIndex(q, exactIndex); ok {
				ans, src, conf = exact, "saved", 0.96
			}
		}
		if src == "" {
			if text, ok := answerFromProfile(q, vault, coverLetter); ok {
				ans, src, conf = text, "profile", 0.99
			} else if fuzzy, ok := libraryIndex.lookup(q); ok {
				ans, src, conf = fuzzy, "saved", 0.89
			} else if aiDrafter != nil && canDraftAIApplyQuestion(q) {
				if drafted := aiDrafter(aiCtx, q); drafted != "" && !hasUnresolvedTemplateFields(drafted) {
					ans, src, conf = drafted, "ai", 0.86
				}
			}
		}
		if src == "" && canDraftAIApplyQuestion(q) {
			if tmpl := tmplDrafter(ctx, q); tmpl != "" && !hasUnresolvedTemplateFields(tmpl) {
				ans, src, conf = tmpl, "template", 0.74
			}
		}
		if src == "" {
			src = "none"
			ans = "(Left for candidate input)"
			conf = 0.0
		} else if len(q.Options) > 0 {
			if picked := pickOption(ans, q.Options); picked != "" {
				ans = picked
			}
		}

		totalConf += conf
		simulatedAnswers = append(simulatedAnswers, SimulatedAnswer{
			Question:   q.Label,
			Answer:     ans,
			Source:     src,
			Confidence: conf,
			AutoFill:   src != "none",
		})
	}

	avgConfidence := 0.0
	if len(simulatedAnswers) > 0 {
		avgConfidence = totalConf / float64(len(simulatedAnswers))
	}

	httputil.WriteJSON(w, http.StatusOK, SimulateResponse{
		JobID:             jobID,
		ApplicationID:     appID,
		RoleTitle:         roleTitle,
		Company:           company,
		Channel:           channel,
		AtsProvider:       atsProvider,
		AtsCompatibility:  compat,
		MatchBefore:       matchBefore,
		MatchAfter:        matchAfter,
		MatchedSkills:     matchedSkills,
		MissingSkills:     missingSkills,
		ContactMapping:    contactMapping,
		SimulatedAnswers:  simulatedAnswers,
		TailoredResume:    tailoredSummary,
		CoverLetterDraft:  coverLetter,
		PredictedStages:   stages,
		EstimatedDuration: estDuration,
		ConfidenceScore:   avgConfidence,
		AIUnavailable:     aiUnavailable,
	})
}

func formatOptBool(b *bool) string {
	if b == nil {
		return "(Unset)"
	}
	if *b {
		return "Yes"
	}
	return "No"
}

func buildSimulationQuestions(job *JobDetail, company, atsProvider string) []simQuestionInput {
	out := make([]simQuestionInput, 0, 8)
	seen := map[string]bool{}
	add := func(q simQuestionInput) {
		norm := normalizeQuestion(q.Label)
		if norm == "" || seen[norm] {
			return
		}
		seen[norm] = true
		out = append(out, q)
	}

	if job != nil && len(job.ScreeningQuestions) > 0 {
		var rawList []json.RawMessage
		if err := json.Unmarshal(job.ScreeningQuestions, &rawList); err == nil {
			for _, item := range rawList {
				var asStr string
				if json.Unmarshal(item, &asStr) == nil && strings.TrimSpace(asStr) != "" {
					add(simQuestionInput{Label: strings.TrimSpace(asStr), Type: "text", Required: true})
					continue
				}
				var obj struct {
					Label    string   `json:"label"`
					Question string   `json:"question"`
					Text     string   `json:"text"`
					Type     string   `json:"type"`
					Required bool     `json:"required"`
					Options  []string `json:"options"`
				}
				if json.Unmarshal(item, &obj) == nil {
					label := firstNonBlank(obj.Label, obj.Question, obj.Text)
					if label != "" {
						qtype := firstNonBlank(obj.Type, "text")
						add(simQuestionInput{Label: label, Type: qtype, Options: obj.Options, Required: obj.Required})
					}
				}
				if len(out) >= 12 {
					break
				}
			}
		}
	}

	add(simQuestionInput{Label: "Are you legally authorized to work in this country?", Type: "select", Options: []string{"Yes", "No"}, Required: true})
	add(simQuestionInput{Label: "Will you now or in the future require visa sponsorship?", Type: "select", Options: []string{"Yes", "No"}, Required: true})
	add(simQuestionInput{Label: "Desired compensation", Type: "text"})
	add(simQuestionInput{Label: "LinkedIn Profile URL", Type: "text"})
	add(simQuestionInput{Label: "Are you willing to relocate?", Type: "select", Options: []string{"Yes", "No"}})
	if atsProvider != "email" {
		add(simQuestionInput{Label: "Why do you want to work at " + company + "?", Type: "textarea"})
	}
	return out
}

func buildGroundedCoverLetterPreview(vault *ApplicantProfile, roleTitle, company string, matchedSkills []string) string {
	name := firstNonBlank(vault.FullName, "Candidate")
	skillsClause := "my engineering background"
	if len(matchedSkills) > 0 {
		limit := min(len(matchedSkills), 4)
		skillsClause = "hands-on experience with " + strings.Join(matchedSkills[:limit], ", ")
	}
	return fmt.Sprintf(
		"Dear Hiring Team at %s,\n\nI am writing to express my interest in the %s role. Bringing %s, I would be excited to contribute to %s's roadmap and collaborate closely with the team.\n\nThank you for your time and consideration.\n\nSincerely,\n%s",
		company, roleTitle, skillsClause, company, name,
	)
}
