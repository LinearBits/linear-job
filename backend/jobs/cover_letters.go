package jobs

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/internal/jobai"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
)

// errAINotConfigured: platform AI is reserved for the owner and admins, so a
// member without a connected key has to bring their own.
const errAINotConfigured = "AI is not configured. Add your own AI provider key in Settings → AI."

// maxRefineInstructionLen bounds the free-text refine instruction interpolated
// into the LLM prompt.
const maxRefineInstructionLen = 400

// coverLetterTones is the canonical, closed set surfaced in the UI. Normalizing
// against it keeps an arbitrary client-supplied string out of the LLM prompt and
// out of the stored `tone` column.
var coverLetterTones = map[string]bool{
	"professional":   true,
	"enthusiastic":   true,
	"concise":        true,
	"formal":         true,
	"conversational": true,
}

// normalizeTone lowercases + validates a requested tone, falling back to
// "professional" for anything outside the canonical set.
func normalizeTone(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	if coverLetterTones[s] {
		return s
	}
	return "professional"
}

// coverLetterJobChecker is satisfied by *Repository: a letter may only link a
// job row that exists, or the insert fails on the foreign key as a 500.
type coverLetterJobChecker interface {
	CoverLetterJobExists(ctx context.Context, jobID string) (bool, error)
}

// CoverLetterJobExists reports whether jobID is a catalog job row, hidden or
// not — the same rows the cover letter's job_id foreign key accepts.
func (r *Repository) CoverLetterJobExists(ctx context.Context, jobID string) (bool, error) {
	uid, ok := database.ResourceUUID(jobID)
	if !ok {
		return false, nil
	}
	var exists bool
	err := r.db.Pool().QueryRow(ctx,
		`select exists(select 1 from linear_job.jobtrace_jobs where id = $1)`, uid,
	).Scan(&exists)
	return exists, err
}

func (h *Handler) resolveCoverLetterAI(w http.ResponseWriter, r *http.Request, p *jobcontract.Profile) (*resumeopenai.Client, bool) {
	ai, err := h.resolveAIFeatureClient(r.Context(), p.ID, FeatureWriting, ModeUser)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return nil, false
	}
	if ai == nil || ai == h.ai {
		if code, msg := h.requireEntitlement(r.Context(), p, jobcontract.FlagAIResume); code != 0 {
			httputil.WriteErr(w, code, msg)
			return nil, false
		}
	}
	return ai, true
}

// HostedCoverLetterPilot is implemented by the resume handler for hosted draft
// generation without importing resume from jobs.
type HostedCoverLetterPilot interface {
	HostedDraftEligible(ctx context.Context, p *jobcontract.Profile) bool
	GenerateHostedCoverLetterFields(ctx context.Context, p *jobcontract.Profile, resumeID, title, company, description, tone, notes string) (string, *jobcontract.Allowance, error)
	WriteHostedDraftError(w http.ResponseWriter, err error)
}

func (h *Handler) SetHostedCoverLetterPilot(drafts HostedCoverLetterPilot) {
	h.hostedCoverLetters = drafts
}

func (h *Handler) handleListCoverLetters(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	query := r.URL.Query()
	if query.Has("limit") || query.Has("offset") || query.Has("q") {
		limit, offset, search, parseErr := parseLibraryPage(r, 12)
		if parseErr != nil {
			httputil.WriteErr(w, http.StatusBadRequest, parseErr.Error())
			return
		}
		letters, err := h.repo.PageCoverLetters(r.Context(), p.ID, search, limit+1, offset)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
			return
		}
		hasMore := len(letters) > limit
		if hasMore {
			letters = letters[:limit]
		}
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"coverLetters": letters, "hasMore": hasMore})
		return
	}
	letters, err := h.repo.ListCoverLetters(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"coverLetters": letters})
}

// coverLetterBodyProblem says why a letter cannot be saved as written. A
// letter over the limit is refused rather than cut, so its sign-off survives.
func coverLetterBodyProblem(body string) string {
	switch {
	case body == "":
		return "Write the letter before saving."
	case tooLong(body, maxCoverLetterLen):
		return "Keep the letter under 20,000 characters."
	case hasUnresolvedTemplateFields(body):
		return unfinishedTemplateMessage(body)
	}
	return ""
}

type coverLetterBody struct {
	JobID      string `json:"jobId"`
	Title      string `json:"title"`
	JobTitle   string `json:"jobTitle"`
	JobCompany string `json:"jobCompany"`
	Body       string `json:"body"`
	Tone       string `json:"tone"`
}

func (h *Handler) handleCreateCoverLetter(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	var body coverLetterBody
	if !decodeJSONBody(w, r, &body) {
		return
	}
	body.Body = strings.TrimSpace(body.Body)
	if msg := coverLetterBodyProblem(body.Body); msg != "" {
		httputil.WriteErr(w, http.StatusBadRequest, msg)
		return
	}
	body.Title = clampLen(strings.TrimSpace(body.Title), maxTitleLen)
	body.JobTitle = clampLen(strings.TrimSpace(body.JobTitle), maxTitleLen)
	body.JobCompany = clampLen(strings.TrimSpace(body.JobCompany), maxTitleLen)
	var jobID *string
	if strings.TrimSpace(body.JobID) != "" {
		if _, err := database.ParseUUID(body.JobID); err != nil {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid jobId")
			return
		}
		if checker, ok := h.repo.(coverLetterJobChecker); ok {
			exists, err := checker.CoverLetterJobExists(ctx, body.JobID)
			if err != nil {
				httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
				return
			}
			if !exists {
				httputil.WriteErr(w, http.StatusNotFound, "job not found")
				return
			}
		}
		jobID = &body.JobID
	}
	letter, err := h.repo.CreateCoverLetter(ctx, p.ID, jobID, body.Title, body.JobTitle, body.JobCompany, body.Body, normalizeTone(body.Tone), "manual", "")
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "create failed")
		return
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"coverLetter": letter})
}

// handleGenerateCoverLetter uses the resume mapping + job text bundle to
// draft a tailored letter via OpenAI (BYOK-first), then optionally saves it.
func (h *Handler) handleGenerateCoverLetter(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	// A catalog job (jobId) or a pasted posting (jobDescription, with an
	// optional title, company and notes).
	var body struct {
		ResumeID       string `json:"resumeId"`
		JobID          string `json:"jobId"`
		JobTitle       string `json:"jobTitle"`
		Company        string `json:"company"`
		JobDescription string `json:"jobDescription"`
		Instructions   string `json:"instructions"`
		Tone           string `json:"tone"`
		Save           bool   `json:"save"`
		Hosted         bool   `json:"hosted"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	body.ResumeID = strings.TrimSpace(body.ResumeID)
	body.JobID = strings.TrimSpace(body.JobID)
	var ai *resumeopenai.Client
	if body.Hosted {
		if h.hostedCoverLetters == nil || !h.hostedCoverLetters.HostedDraftEligible(ctx, p) {
			httputil.WriteErr(w, http.StatusNotFound, "hosted cover-letter drafts unavailable")
			return
		}
		if body.Save || body.JobID == "" || strings.TrimSpace(body.JobDescription) != "" {
			httputil.WriteErr(w, http.StatusBadRequest, "hosted cover-letter generation previews a draft for a selected job")
			return
		}
	} else {
		var allowed bool
		ai, allowed = h.resolveCoverLetterAI(w, r, p)
		if !allowed {
			return
		}
	}
	pasted := body.JobID == "" && strings.TrimSpace(body.JobDescription) != ""
	if body.ResumeID == "" || (body.JobID == "" && !pasted) {
		httputil.WriteErr(w, http.StatusBadRequest, "resumeId and a jobId or jobDescription required")
		return
	}
	if _, err := database.ParseUUID(body.ResumeID); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid resumeId")
		return
	}
	if !pasted {
		if _, err := database.ParseUUID(body.JobID); err != nil {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid jobId")
			return
		}
	} else if msg := pastedJobProblem(body.JobDescription); msg != "" {
		httputil.WriteErr(w, http.StatusBadRequest, msg)
		return
	}
	if len([]rune(body.Instructions)) > maxKitInstructions {
		httputil.WriteErr(w, http.StatusBadRequest, kitInstructionsTooLong)
		return
	}
	var mapping json.RawMessage
	if !body.Hosted {
		if h.resumes == nil {
			httputil.WriteErr(w, http.StatusServiceUnavailable, "resume store not available")
			return
		}
		var found bool
		var err error
		mapping, found, err = h.resumes.ResumeMappingForOwner(ctx, body.ResumeID, p.ID)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
			return
		}
		if !found {
			httputil.WriteErr(w, http.StatusNotFound, "resume not found")
			return
		}
		if ai == nil || !ai.Enabled() {
			slog.Info("jobs: cover letter generation unavailable — no AI client configured", "profile", p.ID)
			httputil.WriteErr(w, http.StatusServiceUnavailable, errAINotConfigured)
			return
		}
	}
	var job JobMatchData
	if pasted {
		header := h.pastedJobHeader(ctx, p, ai, body.JobDescription, body.JobTitle, body.Company)
		if header.Title == "" || header.Company == "" {
			httputil.WriteErr(w, http.StatusBadRequest, kitHeaderMissing)
			return
		}
		job = JobMatchData{Title: header.Title, CompanyName: header.Company, Description: strings.TrimSpace(body.JobDescription)}
	} else {
		visible, err := h.jobVisibleTo(ctx, body.JobID, p.ID)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
			return
		}
		jobs, err := h.listJobsForMatch(ctx, []string{body.JobID}, p.ID)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
			return
		}
		if !visible || len(jobs) == 0 {
			httputil.WriteErr(w, http.StatusNotFound, "job not found")
			return
		}
		job = jobs[0]
	}
	tone := normalizeTone(body.Tone)
	if body.Hosted {
		if strings.TrimSpace(job.Description) == "" {
			httputil.WriteErr(w, http.StatusBadRequest, "the selected job needs a description for a hosted draft")
			return
		}
		text, allowance, err := h.hostedCoverLetters.GenerateHostedCoverLetterFields(ctx, p,
			body.ResumeID, job.Title, job.CompanyName, job.Description, tone, body.Instructions,
		)
		if err != nil {
			h.hostedCoverLetters.WriteHostedDraftError(w, err)
			return
		}
		resp := coverLetterPreview(job, tone, text)
		if allowance != nil {
			resp["hostedDrafts"] = allowance
		}
		httputil.WriteJSON(w, http.StatusOK, resp)
		return
	}
	start := time.Now()
	text, err := jobai.GenerateCoverLetterWithNotes(ctx, ai, mapping, job.Title, job.CompanyName, job.Description, tone, body.Instructions)
	h.noteAIUsage(ctx, p.ID, ai, start, err)
	if err != nil {
		status, msg := resumeopenai.ErrorResponse(err, "cover letter generation failed")
		httputil.LogAndWriteErr(w, err, status, msg)
		return
	}

	resp := coverLetterPreview(job, tone, text)
	if body.Save {
		if hasUnresolvedTemplateFields(text) {
			httputil.WriteErr(w, http.StatusUnprocessableEntity, "generated letter needs editing before saving")
			return
		}
		var jobID *string
		if !pasted {
			jobID = &body.JobID
		}
		letter, err := h.repo.CreateCoverLetter(ctx, p.ID, jobID, job.CompanyName+" — "+job.Title, job.Title, job.CompanyName, text, tone, "ai", ai.Provider()+"/"+ai.Model())
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
			return
		}
		resp["coverLetter"] = letter
	}
	httputil.WriteJSON(w, http.StatusOK, resp)
}

func coverLetterPreview(job JobMatchData, tone, text string) map[string]any {
	return map[string]any{
		"jobId":           job.ID,
		"jobTitle":        job.Title,
		"jobCompany":      job.CompanyName,
		"tone":            tone,
		"body":            text,
		"hasPlaceholders": hasUnresolvedTemplateFields(text),
	}
}

// handleRefineCoverLetter applies a single free-text instruction to an existing
// letter draft (e.g. "make the opening more concise") via the AI client, without
// re-deriving the letter from the résumé/JD. Returns the revised body.
func (h *Handler) handleRefineCoverLetter(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	ai, allowed := h.resolveCoverLetterAI(w, r, p)
	if !allowed {
		return
	}

	var body struct {
		Text        string `json:"text"`
		Instruction string `json:"instruction"`
		Tone        string `json:"tone"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	text := clampLen(strings.TrimSpace(body.Text), maxCoverLetterLen)
	instruction := clampLen(strings.TrimSpace(body.Instruction), maxRefineInstructionLen)
	if text == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "text required")
		return
	}
	if instruction == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "instruction required")
		return
	}

	if ai == nil || !ai.Enabled() {
		httputil.WriteErr(w, http.StatusServiceUnavailable, errAINotConfigured)
		return
	}
	tone := normalizeTone(body.Tone)
	start := time.Now()
	rewritten, err := jobai.RefineCoverLetter(ctx, ai, text, instruction, tone)
	h.noteAIUsage(ctx, p.ID, ai, start, err)
	if err != nil {
		status, msg := resumeopenai.ErrorResponse(err, "cover letter refine failed")
		httputil.LogAndWriteErr(w, err, status, msg)
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"body": rewritten, "tone": tone,
		"hasPlaceholders": hasUnresolvedTemplateFields(rewritten),
	})
}

func (h *Handler) handleUpdateCoverLetter(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid cover letter id")
		return
	}
	var body struct {
		Title *string `json:"title"`
		Body  *string `json:"body"`
		Tone  *string `json:"tone"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if body.Title != nil {
		t := clampLen(strings.TrimSpace(*body.Title), maxTitleLen)
		body.Title = &t
	}
	if body.Body != nil {
		b := strings.TrimSpace(*body.Body)
		if msg := coverLetterBodyProblem(b); msg != "" {
			httputil.WriteErr(w, http.StatusBadRequest, msg)
			return
		}
		body.Body = &b
	}
	// Normalize here too, so PATCH can't smuggle an arbitrary tone past the
	// canonical set that create/generate enforce.
	if body.Tone != nil {
		t := normalizeTone(*body.Tone)
		body.Tone = &t
	}
	letter, err := h.repo.UpdateCoverLetter(ctx, id, p.ID, body.Title, body.Body, body.Tone)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
		return
	}
	if letter == nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"coverLetter": letter})
}

func (h *Handler) handleDeleteCoverLetter(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid cover letter id")
		return
	}
	deleted, err := h.repo.DeleteCoverLetter(r.Context(), id, p.ID)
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
