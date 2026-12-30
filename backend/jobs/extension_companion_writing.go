package jobs

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/httputil"

	"github.com/LinearBits/linear-job/internal/jobai"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// handleExtensionListCoverLetters lists saved cover letters for quick copy/attach.
func (h *Handler) handleExtensionListCoverLetters(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	letters, err := h.repo.ListCoverLetters(r.Context(), profileID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if letters == nil {
		letters = []CoverLetter{}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"coverLetters": letters})
}

// handleExtensionGenerateCoverLetter drafts a role-specific cover letter for
// any live job posting (personal or entitled platform AI, with a factual
// fallback when AI is unavailable) and optionally saves it to the vault.
func (h *Handler) handleExtensionGenerateCoverLetter(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	var body struct {
		ResumeID       string `json:"resumeId"`
		VariantID      string `json:"variantId"`
		JobID          string `json:"jobId"`
		JobTitle       string `json:"jobTitle"`
		Title          string `json:"title"`
		Company        string `json:"company"`
		JobDescription string `json:"jobDescription"`
		Description    string `json:"description"`
		Tone           string `json:"tone"`
		Save           bool   `json:"save"`
		CustomBody     string `json:"body"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	title := clampLen(firstNonBlank(body.JobTitle, body.Title), maxTitleLen)
	company := clampLen(strings.TrimSpace(body.Company), maxTitleLen)
	jd := clampChars(firstNonBlank(body.JobDescription, body.Description), maxJDChars)
	tone := normalizeTone(body.Tone)

	var jobIDPtr *string
	if jid := strings.TrimSpace(body.JobID); jid != "" {
		// ListJobsForMatch does not filter by owner: another member's private
		// clip must neither feed the letter nor be linked to the saved copy.
		if visible, err := h.jobVisibleTo(ctx, jid, profileID); err != nil || !visible {
			jid = ""
		}
		if _, err := database.ParseUUID(jid); err == nil {
			jobIDPtr = &jid
			if title == "" || jd == "" {
				if jobs, jerr := h.listJobsForMatch(ctx, []string{jid}, profileID); jerr == nil && len(jobs) > 0 {
					if title == "" {
						title = jobs[0].Title
					}
					if company == "" {
						company = jobs[0].CompanyName
					}
					if jd == "" {
						jd = jobs[0].Description
					}
				}
			}
		}
	}
	if title == "" && company == "" && strings.TrimSpace(body.CustomBody) == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "jobTitle or company required")
		return
	}

	_, mapping, _, _ := h.resolveExtensionResumeMapping(ctx, profileID, body.ResumeID, body.VariantID)

	source := "template"
	modelName := ""
	text := clampLen(strings.TrimSpace(body.CustomBody), maxCoverLetterLen)
	if text != "" {
		source = "manual"
	} else {
		var pObj *ApplicantProfile
		if p, perr := h.repo.GetApplicantProfile(ctx, profileID); perr == nil {
			pObj = p
		}
		if p, err := h.profileByID(ctx, profileID); err == nil && len(mapping) > 0 {
			if ai, err := h.resolveAllowedAI(ctx, p); err == nil && ai != nil {
				slot, ok := h.takeUsage(w, r, profileID, usageAICoverLetters)
				if !ok {
					return
				}
				if generated, gerr := jobai.GenerateCoverLetter(ctx, ai, mapping, firstNonBlank(title, "this role"), firstNonBlank(company, "your team"), jd, tone); gerr == nil && strings.TrimSpace(generated) != "" && !hasUnresolvedTemplateFields(generated) {
					text = strings.TrimSpace(generated)
					source = "ai"
					modelName = ai.Provider() + "/" + ai.Model()
				} else {
					h.releaseUsage(ctx, profileID, slot)
				}
			}
		}
		if text == "" {
			text = fallbackExtensionCoverLetter(pObj, mapping, title, company, jd, tone)
		}
	}

	resp := map[string]any{
		"jobTitle":   title,
		"jobCompany": company,
		"tone":       tone,
		"source":     source,
		"body":       text,
	}
	if body.Save {
		if hasUnresolvedTemplateFields(text) {
			httputil.WriteErrForRequest(w, r, http.StatusUnprocessableEntity, "", "finish template fields before saving")
			return
		}
		docTitle := strings.TrimSpace(company + " — " + title)
		if docTitle == "—" || docTitle == "" {
			docTitle = "Tailored Cover Letter"
		}
		// jobtrace_cover_letters.source takes only "ai" or "manual"; a template
		// draft is stored as "manual", as application kits store theirs.
		storedSource := source
		if storedSource != "ai" {
			storedSource = "manual"
		}
		letter, err := h.repo.CreateCoverLetter(ctx, profileID, jobIDPtr, clampLen(docTitle, maxTitleLen), title, company, text, tone, storedSource, modelName)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
			return
		}
		resp["coverLetter"] = letter
	}
	httputil.WriteJSON(w, http.StatusOK, resp)
}

func fallbackExtensionCoverLetter(profile *ApplicantProfile, mapping json.RawMessage, title, company, jd, tone string) string {
	roleLabel := strings.TrimSpace(title)
	opportunity := "this opportunity"
	if roleLabel != "" {
		opportunity = "the " + roleLabel + " position"
	}
	orgLabel := firstNonBlank(company, "your organization")
	candidateName := ""
	currentRole := ""
	if profile != nil {
		candidateName = strings.TrimSpace(profile.FullName)
		if len(profile.Extra) > 0 {
			var extra map[string]any
			if err := json.Unmarshal(profile.Extra, &extra); err == nil {
				if ct, ok := extra["currentTitle"].(string); ok {
					currentRole = strings.TrimSpace(ct)
				}
			}
		}
	}
	var matched []string
	if len(mapping) > 0 && strings.TrimSpace(jd) != "" {
		res := evaluateJobMatch(mapping, JobMatchData{
			Title:       roleLabel,
			CompanyName: orgLabel,
			Description: jd,
		})
		if len(res.MatchedSkills) > 4 {
			matched = res.MatchedSkills[:4]
		} else {
			matched = res.MatchedSkills
		}
	}
	opening := "Dear hiring team,"
	if strings.TrimSpace(company) != "" {
		opening = fmt.Sprintf("Dear %s hiring team,", company)
	}
	lead := fmt.Sprintf("I am writing to apply for %s at %s.", opportunity, orgLabel)
	if tone == "enthusiastic" {
		lead = fmt.Sprintf("I am excited to apply for %s at %s.", opportunity, orgLabel)
	} else if tone == "concise" {
		lead = fmt.Sprintf("I am applying for %s at %s.", opportunity, orgLabel)
	}
	if candidateName == "" {
		candidateName = strings.TrimSpace(contactFromResumeMapping(mapping).name)
	}
	skillSentence := "I would welcome a conversation about the work and the skills your team is looking for."
	if len(matched) > 0 {
		skillSentence = fmt.Sprintf("My experience includes %s, which this role calls for. I would be glad to discuss how I have used them.",
			joinEnglish(resumeSkillSpellings(mapping, matched)))
	}
	if currentRole != "" {
		skillSentence = fmt.Sprintf("My profile lists my current role as %s. %s", currentRole, skillSentence)
	}
	closing := fmt.Sprintf("I would appreciate the opportunity to learn more about the role at %s. Thank you for your consideration.", orgLabel)
	signoff := "Sincerely,"
	if candidateName != "" {
		signoff = "Sincerely,\n" + candidateName
	}
	if tone == "concise" {
		return strings.Join([]string{opening, "", lead + " " + skillSentence, "", closing, "", signoff}, "\n")
	}
	return strings.Join([]string{
		opening,
		"",
		lead,
		"",
		skillSentence,
		"",
		closing,
		"",
		signoff,
	}, "\n")
}

// handleExtensionSuggestAnswer drafts a tailored screening answer grounded in
// the candidate's saved answers, vault, active résumé, and job posting.
func (h *Handler) handleExtensionSuggestAnswer(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	var body struct {
		Question       string   `json:"question"`
		Type           string   `json:"type"`
		Options        []string `json:"options"`
		JobTitle       string   `json:"jobTitle"`
		Title          string   `json:"title"`
		Company        string   `json:"company"`
		JobDescription string   `json:"jobDescription"`
		Description    string   `json:"description"`
		ResumeID       string   `json:"resumeId"`
		VariantID      string   `json:"variantId"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	question := clampLen(strings.TrimSpace(body.Question), maxLongFieldLen)
	if question == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "question required")
		return
	}
	title := clampLen(firstNonBlank(body.JobTitle, body.Title), maxTitleLen)
	company := clampLen(strings.TrimSpace(body.Company), maxTitleLen)
	jd := clampChars(firstNonBlank(body.JobDescription, body.Description), maxJDChars)

	cleanOpts := make([]string, 0, min(len(body.Options), 30))
	for _, opt := range body.Options {
		if len(cleanOpts) >= 30 {
			break
		}
		if trimmed := clampLen(strings.TrimSpace(opt), 160); trimmed != "" {
			cleanOpts = append(cleanOpts, trimmed)
		}
	}
	fieldType := strings.ToLower(strings.TrimSpace(body.Type))
	switch fieldType {
	case "select", "radio", "checkbox", "checkbox-group", "listbox", "textarea", "text":
	default:
		fieldType = "text"
	}

	questionField := aiQuestion{Label: question, Type: fieldType, Options: cleanOpts}
	if saved, err := h.repo.ListAnswers(ctx, profileID); err == nil {
		if answer, ok := answerFromLibrary(questionField, saved); ok {
			if matchedOpt := matchSuggestedOption(cleanOpts, answer); matchedOpt != "" {
				answer = matchedOpt
			}
			httputil.WriteJSON(w, http.StatusOK, map[string]any{
				"answer": answer,
				"source": "library",
			})
			return
		}
	}
	vault, _ := h.repo.GetApplicantProfile(ctx, profileID)
	if answer, ok := answerFromProfile(questionField, vault, ""); ok {
		if matchedOpt := matchSuggestedOption(cleanOpts, answer); matchedOpt != "" {
			answer = matchedOpt
		}
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"answer": answer, "source": "profile"})
		return
	}
	if neverDraft(question) {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"answer": "", "source": "none"})
		return
	}

	_, mapping, _, _ := h.resolveExtensionResumeMapping(ctx, profileID, body.ResumeID, body.VariantID)
	resumeSummary := string(mapping)

	if p, err := h.profileByID(ctx, profileID); err == nil {
		if ai, err := h.resolveAllowedAI(ctx, p); err == nil && ai != nil {
			slot, ok := h.takeUsage(w, r, profileID, usageAIAnswers)
			if !ok {
				return
			}
			aiQuestionText := question
			if len(cleanOpts) > 0 {
				aiQuestionText += "\nValid options (choose the best exact option label): " + strings.Join(cleanOpts, " | ")
			}
			if draft, aerr := jobai.AnswerScreeningQuestion(ctx, ai, aiQuestionText, title, company, jd, resumeSummary); aerr == nil && strings.TrimSpace(draft) != "" && !hasUnresolvedTemplateFields(draft) {
				trimmedDraft := strings.TrimSpace(draft)
				if matchedOpt := matchSuggestedOption(cleanOpts, trimmedDraft); matchedOpt != "" {
					trimmedDraft = matchedOpt
				}
				httputil.WriteJSON(w, http.StatusOK, map[string]any{
					"answer": trimmedDraft,
					"source": "ai",
				})
				return
			}
			h.releaseUsage(ctx, profileID, slot)
		}
	}

	draft := vaultAwareAnswerDraft(question, title, company, jd, mapping)
	source := "template"
	if draft == "" {
		source = "none"
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"answer": draft,
		"source": source,
	})
}

func vaultAwareAnswerDraft(question, title, company, jd string, mapping json.RawMessage) string {
	if !isMotivationQuestion(question) {
		return ""
	}
	org := firstNonBlank(company, "your team")
	opportunity := "this opportunity"
	if strings.TrimSpace(title) != "" {
		opportunity = "the " + strings.TrimSpace(title) + " role"
	}
	var skills []string
	if len(mapping) > 0 && jd != "" {
		res := evaluateJobMatch(mapping, JobMatchData{Title: title, CompanyName: org, Description: jd})
		if len(res.MatchedSkills) > 3 {
			skills = res.MatchedSkills[:3]
		} else {
			skills = res.MatchedSkills
		}
	}
	if len(skills) > 0 {
		return fmt.Sprintf("I am interested in %s at %s. My résumé lists %s, which I would be glad to discuss in relation to this work.", opportunity, org, strings.Join(skills, ", "))
	}
	return fallbackAnswerDraft(question, JobMatchData{Title: title, CompanyName: company})
}

func matchSuggestedOption(options []string, draft string) string {
	if len(options) == 0 || strings.TrimSpace(draft) == "" {
		return ""
	}
	norm := strings.ToLower(strings.TrimSpace(draft))
	for _, opt := range options {
		if strings.ToLower(strings.TrimSpace(opt)) == norm {
			return opt
		}
	}
	for _, opt := range options {
		oNorm := strings.ToLower(strings.TrimSpace(opt))
		if strings.HasPrefix(oNorm, norm+" ") || strings.HasPrefix(norm, oNorm+" ") {
			return opt
		}
	}
	return ""
}

// handleExtensionCreateAnswer saves a newly drafted screening Q&A pair directly
// into the candidate's Linear Job Answer Library.
func (h *Handler) handleExtensionCreateAnswer(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	var body struct {
		Category  string `json:"category"`
		Question  string `json:"question"`
		Answer    string `json:"answer"`
		IsDefault bool   `json:"isDefault"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	question := clampLen(strings.TrimSpace(body.Question), maxLongFieldLen)
	answerText := clampLen(strings.TrimSpace(body.Answer), maxLongFieldLen)
	if question == "" || answerText == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "question and answer required")
		return
	}
	if hasUnresolvedTemplateFields(answerText) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "finish template fields before saving")
		return
	}
	created, err := h.repo.CreateAnswer(r.Context(), profileID, normalizeAnswerCategory(body.Category), question, answerText, body.IsDefault)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"answer": created})
}

// resumeSkillSpellings swaps the matcher's lowercase skill keys for the way
// the résumé itself writes them ("postgresql" → "PostgreSQL").
func resumeSkillSpellings(mapping json.RawMessage, keys []string) []string {
	var shape struct {
		Skills []struct {
			Name string `json:"name"`
		} `json:"skills"`
	}
	spelled := map[string]string{}
	if json.Unmarshal(mapping, &shape) == nil {
		for _, skill := range shape.Skills {
			name := strings.TrimSpace(skill.Name)
			if name != "" {
				spelled[strings.ToLower(name)] = name
				// The match reports canonical tokens ("postgresql" for "Postgres").
				if canon := normalizeSkillToken(name); spelled[canon] == "" {
					spelled[canon] = name
				}
			}
		}
	}
	out := make([]string, len(keys))
	for i, key := range keys {
		out[i] = firstNonBlank(spelled[strings.ToLower(key)], spelled[normalizeSkillToken(key)], displaySkillName(key))
	}
	return out
}

// skillDisplayNames spells canonical (lower-case) skill tokens the way people
// write them, for skills the résumé does not spell itself.
var skillDisplayNames = map[string]string{
	"aws": "AWS", "gcp": "GCP", "azure": "Azure", "sql": "SQL", "nosql": "NoSQL", "api": "API", "apis": "APIs",
	"rest": "REST", "graphql": "GraphQL", "html": "HTML", "css": "CSS", "ml": "ML", "ai": "AI", "llm": "LLM",
	"llms": "LLMs", "nlp": "NLP", "etl": "ETL", "ci/cd": "CI/CD", "k8s": "K8s", "dbt": "dbt", "ios": "iOS",
	"c++": "C++", "c#": "C#", ".net": ".NET", "php": "PHP", "json": "JSON", "saas": "SaaS", "sre": "SRE",
	"gpu": "GPU", "cuda": "CUDA", "javascript": "JavaScript", "typescript": "TypeScript",
	"postgresql": "PostgreSQL", "postgres": "Postgres", "mysql": "MySQL", "mongodb": "MongoDB",
	"nodejs": "Node.js", "node.js": "Node.js", "node": "Node.js", "nextjs": "Next.js", "next.js": "Next.js",
	"pytorch": "PyTorch", "tensorflow": "TensorFlow", "scikit-learn": "scikit-learn", "numpy": "NumPy",
	"pandas": "pandas", "golang": "Go", "go": "Go", "github": "GitHub", "gitlab": "GitLab",
	"devops": "DevOps", "mlops": "MLOps", "fastapi": "FastAPI", "openai": "OpenAI", "bigquery": "BigQuery",
	"dynamodb": "DynamoDB", "elasticsearch": "Elasticsearch", "rabbitmq": "RabbitMQ", "vue": "Vue",
}

// displaySkillName returns a readable spelling for a skill token: a known
// spelling, or the token with its first letter capitalized when it is all
// lower-case ("python" → "Python"); anything already mixed-case is kept.
func displaySkillName(token string) string {
	t := strings.TrimSpace(token)
	if t == "" {
		return t
	}
	if known, ok := skillDisplayNames[strings.ToLower(t)]; ok {
		return known
	}
	if t != strings.ToLower(t) {
		return t
	}
	r, size := utf8.DecodeRuneInString(t)
	return string(unicode.ToUpper(r)) + t[size:]
}

// joinEnglish writes "a", "a and b" or "a, b and c".
func joinEnglish(items []string) string {
	switch len(items) {
	case 0:
		return ""
	case 1:
		return items[0]
	}
	return strings.Join(items[:len(items)-1], ", ") + " and " + items[len(items)-1]
}
