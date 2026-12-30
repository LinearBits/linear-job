package jobs

import (
	"log/slog"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"

	"github.com/LinearBits/linear-job/internal/jobai"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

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
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", parseErr.Error())
			return
		}
		category := strings.TrimSpace(query.Get("category"))
		if category != "" && !answerCategories[category] {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid category")
			return
		}
		var favoriteIDs []string
		if query.Has("favorites") {
			favoriteIDs = []string{}
			if raw := query.Get("favorites"); raw != "" {
				favoriteIDs = strings.Split(raw, ",")
			}
			if len(favoriteIDs) > 200 {
				httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "too many favorite answers")
				return
			}
		}
		page, err := h.repo.PageAnswers(r.Context(), p.ID, category, search, limit, offset, favoriteIDs)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, page)
		return
	}
	answers, err := h.repo.ListAnswers(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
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
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", msg)
		return
	}
	answer, err := h.repo.CreateAnswer(ctx, p.ID, normalizeAnswerCategory(body.Category), body.Question, body.Answer, body.IsDefault)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "create failed")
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
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid answer id")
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
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid category")
			return
		}
		body.Category = &c
	}
	if body.Question != nil {
		q := strings.TrimSpace(*body.Question)
		if msg := answerQuestionProblem(q); msg != "" {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", msg)
			return
		}
		body.Question = &q
	}
	if body.Answer != nil {
		a := strings.TrimSpace(*body.Answer)
		if msg := answerBodyProblem(a); msg != "" {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", msg)
			return
		}
		body.Answer = &a
	}
	answer, err := h.repo.UpdateAnswer(ctx, id, p.ID, body.Category, body.Question, body.Answer, body.IsDefault)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update failed")
		return
	}
	if answer == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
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
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid answer id")
		return
	}
	deleted, err := h.repo.DeleteAnswer(r.Context(), id, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "delete failed")
		return
	}
	if !deleted {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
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
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "question required")
		return
	}
	if body.JobID != "" {
		if _, err := database.ParseUUID(body.JobID); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid jobId")
			return
		}
	}
	if body.ResumeID != "" {
		if _, err := database.ParseUUID(body.ResumeID); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid resumeId")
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
			slog.WarnContext(r.Context(), "jobs: suggest-answer job lookup failed", "jobId", body.JobID, "error", err)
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
				slog.WarnContext(r.Context(), "jobs: suggest-answer resume lookup failed", "resumeId", resumeID, "error", err)
			} else if found {
				resumeSummary = string(mapping)
			}
		}
	}

	// Resolve the selected account once; an unentitled platform client falls back to a template.
	ai, err := h.resolveAllowedAI(ctx, p)
	if err != nil {
		slog.WarnContext(r.Context(), "jobs: suggest-answer AI client resolution failed", "profile", p.ID, "error", err)
	}
	if ai != nil {
		if draft, err := jobai.AnswerScreeningQuestion(ctx, ai, body.Question, jobCtx.Title, jobCtx.CompanyName, jobCtx.Description, resumeSummary); err != nil {
			slog.WarnContext(r.Context(), "jobs: suggest-answer AI call failed", "profile", p.ID, "error", err)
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
