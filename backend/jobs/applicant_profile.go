package jobs

import (
	"context"
	"encoding/json"
	"log/slog"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-job/internal/jobai"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

type impersonationState interface {
	IsImpersonating(context.Context) bool
}

func (h *Handler) handleGetApplicantProfile(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if state, ok := h.auth.(impersonationState); ok && state.IsImpersonating(r.Context()) {
		profile, err := h.repo.GetApplicantProfile(r.Context(), p.ID)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"profile": redactForImpersonation(profile)})
		return
	}
	provisioned, err := h.ensureApplyInbox(r.Context(), p.ID)
	if err != nil {
		slog.Warn("jobs: applicant profile apply inbox provisioning failed", "profile", p.ID, "error", err)
		profile, getErr := h.repo.GetApplicantProfile(r.Context(), p.ID)
		if getErr != nil {
			httputil.LogAndWriteErr(w, getErr, http.StatusInternalServerError, "query failed")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"profile": profile})
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"profile": provisioned})
}

func (h *Handler) handlePutApplicantProfile(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	var raw json.RawMessage
	if !decodeJSONBody(w, r, &raw) {
		return
	}
	var body ApplicantProfile
	var sent map[string]json.RawMessage
	if json.Unmarshal(raw, &sent) != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	delete(sent, "createdAt")
	delete(sent, "updatedAt")
	for _, field := range []string{"currentSalary", "expectedBonus"} {
		value, sentValue := sent[field]
		if !sentValue {
			continue
		}
		var amount *float64
		if err := json.Unmarshal(value, &amount); err != nil || (amount != nil && (*amount < 0 || *amount > maxSalaryValue)) {
			httputil.WriteErr(w, http.StatusBadRequest, "Enter a pay amount between 0 and 10,000,000.")
			return
		}
		if amount != nil {
			sent[field], _ = json.Marshal(int(math.Round(*amount)))
		}
	}
	normalized, _ := json.Marshal(sent)
	if json.Unmarshal(normalized, &body) != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	if !validProfileExtra(body.Extra) {
		httputil.WriteErr(w, http.StatusBadRequest, "extra must be an object")
		return
	}
	stored, err := h.repo.GetApplicantProfile(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if missingAny(sent, profileExtraKeys) {
		keepOmittedProfileFields(&body, stored, sent)
	}
	keepExtensionExtra(&body, stored)
	keepVaultExtra(&body, stored)
	if msg := normalizeVaultFields(&body); msg != "" {
		httputil.WriteErr(w, http.StatusBadRequest, msg)
		return
	}
	storedStartDate := ""
	if stored != nil {
		storedStartDate = stored.StartDate
	}
	if err := normalizeProfileFieldsKeeping(&body, time.Now().UTC(), storedStartDate); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, err.Error())
		return
	}
	body.Email = clampLen(strings.TrimSpace(body.Email), maxShortFieldLen)
	body.FullName = clampLen(strings.TrimSpace(body.FullName), maxShortFieldLen)
	body.Phone = clampLen(strings.TrimSpace(body.Phone), maxShortFieldLen)
	body.Location = clampLen(strings.TrimSpace(body.Location), maxShortFieldLen)
	body.Address = clampLen(strings.TrimSpace(body.Address), maxShortFieldLen)
	body.SalaryExpectation = clampLen(strings.TrimSpace(body.SalaryExpectation), maxShortFieldLen)
	body.LinkedInURL = strings.TrimSpace(body.LinkedInURL)
	body.GitHubURL = strings.TrimSpace(body.GitHubURL)
	body.PortfolioURL = strings.TrimSpace(body.PortfolioURL)
	if msg := checkProfileContact(&body, stored); msg != "" {
		httputil.WriteErr(w, http.StatusBadRequest, msg)
		return
	}
	body.Gender = clampLen(strings.TrimSpace(body.Gender), maxShortFieldLen)
	body.VeteranStatus = clampLen(strings.TrimSpace(body.VeteranStatus), maxShortFieldLen)
	body.DisabilityStatus = clampLen(strings.TrimSpace(body.DisabilityStatus), maxShortFieldLen)
	saved, err := h.patchApplicantProfile(ctx, p.ID, body, profileWriteFields(sent))
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"profile": saved})
}

// checkProfileContact refuses what autofill would paste wrong — a malformed
// email, or a link that is not an http(s) address (a "javascript:" portfolio
// link would land in an employer's form) — and adds https:// to bare links. A
// value the stored profile already holds is left as it is, so an older entry
// never blocks saving another field.
func checkProfileContact(body *ApplicantProfile, stored *ApplicantProfile) string {
	var was ApplicantProfile
	if stored != nil {
		was = *stored
	}
	if body.Email != "" && body.Email != strings.TrimSpace(was.Email) && !validProfileEmail(body.Email) {
		return "Enter an email like name@example.com."
	}
	links := []struct {
		value *string
		was   string
		label string
	}{
		{&body.LinkedInURL, was.LinkedInURL, "LinkedIn"},
		{&body.GitHubURL, was.GitHubURL, "GitHub"},
		{&body.PortfolioURL, was.PortfolioURL, "portfolio"},
	}
	for _, link := range links {
		if *link.value == "" || *link.value == strings.TrimSpace(link.was) {
			continue
		}
		normalized, ok := normalizeProfileURL(*link.value)
		if !ok {
			return "Enter your " + link.label + " link as a web address like https://example.com/you."
		}
		if len(normalized) > 2000 {
			return "Enter a " + link.label + " link of at most 2,000 characters."
		}
		*link.value = normalized
	}
	return ""
}

// handleImportApplicantProfile prefills the autofill vault (plus blank Answer
// Library seeds and ApplyPreferences by default) from a résumé the user owns:
// it fans out already-parsed LLM résumé fields at zero extra token cost and
// fills only blank fields so the user's own edits always win.
func (h *Handler) handleImportApplicantProfile(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	var body struct {
		ResumeID           string `json:"resumeId"`
		IncludeAnswers     *bool  `json:"includeAnswers"`
		IncludePreferences *bool  `json:"includePreferences"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	body.ResumeID = strings.TrimSpace(body.ResumeID)
	if body.ResumeID == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "resumeId required")
		return
	}
	if _, err := database.ParseUUID(body.ResumeID); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid resumeId")
		return
	}
	if h.resumes == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "resume store not available")
		return
	}
	mapping, found, err := h.resumes.ResumeMappingForOwner(ctx, body.ResumeID, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if !found {
		httputil.WriteErr(w, http.StatusNotFound, "resume not found")
		return
	}
	includeAnswers := true
	if body.IncludeAnswers != nil {
		includeAnswers = *body.IncludeAnswers
	}
	includePreferences := true
	if body.IncludePreferences != nil {
		includePreferences = *body.IncludePreferences
	}
	saved, enrichment, err := h.EnrichFromResumeMapping(ctx, p.ID, body.ResumeID, mapping, ResumeEnrichmentOptions{
		IncludeAnswers:     includeAnswers,
		IncludePreferences: includePreferences,
		Force:              true,
	})
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"profile":    saved,
		"imported":   true,
		"enrichment": enrichment,
	})
}

// resumeContact holds the identity fields we lift out of a résumé mapping.
type resumeContact struct {
	name, email, phone, location, linkedin, github, portfolio string
}

// contactFromResumeMapping parses the résumé mapping's contact block (kept as a
// local shape so jobs doesn't depend on the resume package's types) and
// routes links to LinkedIn / GitHub / portfolio by host.
func contactFromResumeMapping(raw json.RawMessage) resumeContact {
	var shape struct {
		Contact struct {
			Name     string   `json:"name"`
			Email    string   `json:"email"`
			Phone    string   `json:"phone"`
			Location string   `json:"location"`
			Links    []string `json:"links"`
		} `json:"contact"`
	}
	out := resumeContact{}
	if len(raw) == 0 || json.Unmarshal(raw, &shape) != nil {
		return out
	}
	c := shape.Contact
	out.name = strings.TrimSpace(c.Name)
	out.email = strings.TrimSpace(c.Email)
	out.phone = strings.TrimSpace(c.Phone)
	out.location = strings.TrimSpace(c.Location)
	for _, link := range c.Links {
		link = strings.TrimSpace(link)
		if link == "" {
			continue
		}
		lower := strings.ToLower(link)
		switch {
		case strings.Contains(lower, "linkedin.") && out.linkedin == "":
			out.linkedin = link
		case strings.Contains(lower, "github.") && out.github == "":
			out.github = link
		case out.portfolio == "":
			out.portfolio = link
		}
	}
	return out
}

var answerCategories = map[string]bool{
	"general": true, "work_auth": true, "compensation": true,
	"relocation": true, "motivation": true, "eeo": true,
}

func (h *Handler) handleListAnswers(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	query := r.URL.Query()
	if query.Has("limit") || query.Has("offset") || query.Has("q") || query.Has("category") || query.Has("favorites") {
		limit, offset, search, parseErr := parseLibraryPage(r, 10)
		if parseErr != nil {
			httputil.WriteErr(w, http.StatusBadRequest, parseErr.Error())
			return
		}
		category := strings.TrimSpace(query.Get("category"))
		if category != "" && !answerCategories[category] {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid category")
			return
		}
		var favoriteIDs []string
		if query.Has("favorites") {
			favoriteIDs = []string{}
			if raw := query.Get("favorites"); raw != "" {
				favoriteIDs = strings.Split(raw, ",")
			}
			if len(favoriteIDs) > 200 {
				httputil.WriteErr(w, http.StatusBadRequest, "too many favorite answers")
				return
			}
		}
		page, err := h.repo.PageAnswers(r.Context(), p.ID, category, search, limit, offset, favoriteIDs)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, page)
		return
	}
	answers, err := h.repo.ListAnswers(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"answers": answers})
}

// answerQuestionProblem and answerBodyProblem say, in words the library form
// can show, why a screening question or answer cannot be saved as typed.
// Over-long text is refused rather than clamped so no answer loses its end.
func answerQuestionProblem(question string) string {
	switch {
	case question == "":
		return "Enter the question."
	case tooLong(question, maxLongFieldLen):
		return "Keep the question under 2,000 characters."
	}
	return ""
}

func answerBodyProblem(answer string) string {
	switch {
	case answer == "":
		return "Enter an answer."
	case tooLong(answer, maxLongFieldLen):
		return "Keep the answer under 2,000 characters."
	case hasUnresolvedTemplateFields(answer):
		return unfinishedTemplateMessage(answer)
	}
	return ""
}

func answerTextProblem(question, answer string) string {
	if msg := answerQuestionProblem(question); msg != "" {
		return msg
	}
	return answerBodyProblem(answer)
}

func normalizeAnswerCategory(c string) string {
	c = strings.ToLower(strings.TrimSpace(c))
	if !answerCategories[c] {
		return "general"
	}
	return c
}

func (h *Handler) handleCreateAnswer(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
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
	body.Question = strings.TrimSpace(body.Question)
	body.Answer = strings.TrimSpace(body.Answer)
	if msg := answerTextProblem(body.Question, body.Answer); msg != "" {
		httputil.WriteErr(w, http.StatusBadRequest, msg)
		return
	}
	answer, err := h.repo.CreateAnswer(ctx, p.ID, normalizeAnswerCategory(body.Category), body.Question, body.Answer, body.IsDefault)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "create failed")
		return
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"answer": answer})
}

func (h *Handler) handleUpdateAnswer(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid answer id")
		return
	}
	var body struct {
		Category  *string `json:"category"`
		Question  *string `json:"question"`
		Answer    *string `json:"answer"`
		IsDefault *bool   `json:"isDefault"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	// A PATCH names the fields it changes, so an unknown category or a blank
	// question is a client error rather than something to quietly rewrite.
	if body.Category != nil {
		c := strings.ToLower(strings.TrimSpace(*body.Category))
		if !answerCategories[c] {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid category")
			return
		}
		body.Category = &c
	}
	if body.Question != nil {
		q := strings.TrimSpace(*body.Question)
		if msg := answerQuestionProblem(q); msg != "" {
			httputil.WriteErr(w, http.StatusBadRequest, msg)
			return
		}
		body.Question = &q
	}
	if body.Answer != nil {
		a := strings.TrimSpace(*body.Answer)
		if msg := answerBodyProblem(a); msg != "" {
			httputil.WriteErr(w, http.StatusBadRequest, msg)
			return
		}
		body.Answer = &a
	}
	answer, err := h.repo.UpdateAnswer(ctx, id, p.ID, body.Category, body.Question, body.Answer, body.IsDefault)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
		return
	}
	if answer == nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"answer": answer})
}

func (h *Handler) handleDeleteAnswer(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid answer id")
		return
	}
	deleted, err := h.repo.DeleteAnswer(r.Context(), id, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "delete failed")
		return
	}
	if !deleted {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleSuggestAnswer suggests a saved, profile, AI, or bounded template answer.
func (h *Handler) handleSuggestAnswer(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	var body struct {
		Question string `json:"question"`
		JobID    string `json:"jobId"`
		ResumeID string `json:"resumeId"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	body.Question = clampLen(strings.TrimSpace(body.Question), maxLongFieldLen)
	if body.Question == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "question required")
		return
	}
	if body.JobID != "" {
		if _, err := database.ParseUUID(body.JobID); err != nil {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid jobId")
			return
		}
	}
	if body.ResumeID != "" {
		if _, err := database.ParseUUID(body.ResumeID); err != nil {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid resumeId")
			return
		}
	}
	question := aiQuestion{Label: body.Question, Type: "text"}
	if answers, err := h.repo.ListAnswers(ctx, p.ID); err == nil {
		if answer, ok := answerFromLibrary(question, answers); ok {
			httputil.WriteJSON(w, http.StatusOK, map[string]any{"answer": answer, "source": "library"})
			return
		}
	}
	if vault, err := h.repo.GetApplicantProfile(ctx, p.ID); err == nil {
		if answer, ok := answerFromProfile(question, vault, ""); ok {
			httputil.WriteJSON(w, http.StatusOK, map[string]any{"answer": answer, "source": "profile"})
			return
		}
	}
	if neverDraft(body.Question) {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"answer": "", "source": "none"})
		return
	}

	var jobCtx JobMatchData
	if body.JobID != "" {
		jobs, err := h.listJobsForMatch(ctx, []string{body.JobID}, p.ID)
		if err != nil {
			slog.Warn("jobs: suggest-answer job lookup failed", "jobId", body.JobID, "error", err)
		} else if len(jobs) > 0 {
			jobCtx = jobs[0]
		}
	}
	var resumeSummary string
	if h.resumes != nil {
		resumeID := body.ResumeID
		if resumeID == "" {
			if latestID, found, err := h.resumes.LatestResumeIDForOwner(ctx, p.ID); err == nil && found {
				resumeID = latestID
			}
		}
		if resumeID != "" {
			if mapping, found, err := h.resumes.ResumeMappingForOwner(ctx, resumeID, p.ID); err != nil {
				slog.Warn("jobs: suggest-answer resume lookup failed", "resumeId", resumeID, "error", err)
			} else if found {
				resumeSummary = string(mapping)
			}
		}
	}

	// Resolve the selected account once; an unentitled platform client falls back to a template.
	ai, err := h.resolveAllowedAI(ctx, p)
	if err != nil {
		slog.Warn("jobs: suggest-answer AI client resolution failed", "profile", p.ID, "error", err)
	}
	if ai != nil {
		if draft, err := jobai.AnswerScreeningQuestion(ctx, ai, body.Question, jobCtx.Title, jobCtx.CompanyName, jobCtx.Description, resumeSummary); err != nil {
			slog.Warn("jobs: suggest-answer AI call failed", "profile", p.ID, "error", err)
		} else if strings.TrimSpace(draft) != "" && !hasUnresolvedTemplateFields(draft) {
			httputil.WriteJSON(w, http.StatusOK, map[string]any{"answer": draft, "source": "ai"})
			return
		}
	}
	draft := fallbackAnswerDraft(body.Question, jobCtx)
	source := "template"
	if draft == "" {
		source = "none"
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"answer": draft, "source": source})
}

func isMotivationQuestion(question string) bool {
	q := normalizeQuestion(question)
	for _, prefix := range []string{
		"why do you want to work at ", "why do you want to work for ",
		"why do you want to work here", "why do you want to join ",
		"why do you want to apply for ", "why are you interested in this role",
		"why are you interested in the role", "why this role",
		"what interests you about ", "what motivates you about ",
	} {
		if strings.HasPrefix(q, prefix) {
			return true
		}
	}
	return false
}

func fallbackAnswerDraft(question string, job JobMatchData) string {
	if neverDraft(question) || !isMotivationQuestion(question) {
		return ""
	}
	opportunity := "this opportunity"
	if strings.TrimSpace(job.Title) != "" {
		opportunity = "the " + strings.TrimSpace(job.Title) + " role"
	}
	company := job.CompanyName
	if company == "" {
		company = "your team"
	}
	return "I am interested in " + opportunity + " at " + company + " and would welcome a conversation about its responsibilities and goals."
}

// redactForImpersonation hides what support staff impersonating an account
// have no reason to see: self-identification, date of birth, address and pay.
func redactForImpersonation(p *ApplicantProfile) *ApplicantProfile {
	if p == nil {
		return nil
	}
	out := *p
	out.Gender, out.VeteranStatus, out.DisabilityStatus = "", "", ""
	out.RaceEthnicity, out.SexualOrientation, out.Transgender, out.Nationality = "", "", "", ""
	out.DateOfBirth, out.Address, out.AddressLine2, out.PostalCode = "", "", "", ""
	out.CurrentSalary, out.ExpectedBonus, out.SalaryExpectation = nil, nil, ""
	return &out
}
