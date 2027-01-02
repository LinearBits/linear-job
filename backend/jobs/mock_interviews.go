package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	learnresume "github.com/LinearBits/linear-bits/shared/resumekit"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// SkillPrepLookup resolves Tech Encyclopedia skill briefs from a resume mapping.
type SkillPrepLookup interface {
	BuildSkillPrep(ctx context.Context, req jobcontract.SkillPrepRequest) (*jobcontract.SkillPrepPlan, error)
}

func (h *Handler) SetSkillPrepLookup(p SkillPrepLookup) {
	if h != nil {
		h.skillPrep = p
	}
}

// AI mock interviews: questions written for the candidate's résumé and the
// job they are preparing for, with feedback on each answer. Questions and
// feedback come from the candidate's allowed AI route; without one they come
// from résumé-grounded templates and STAR heuristics, so practice still works.

const (
	minMockQuestions          = 3
	defaultMockQuestions      = 6 // the picker's default in MockInterviewsList.tsx
	maxMockQuestions          = 10
	maxMockInterviewsPerDay   = 20
	maxMockInterviewsListed   = 100
	maxMockJobDescriptionLen  = 20000
	maxMockAnswerLen          = 8000
	maxMockSummaryItems       = 3
	mockRoleContextDescLength = 400
)

// The values MockInterviewsList.tsx offers; "" means the default (mixed / mid).
var (
	mockInterviewFocuses = map[string]bool{
		"": true, "mixed": true, "behavioral": true, "technical": true, "system_design": true, "leadership": true,
	}
	mockInterviewLevels = map[string]bool{"": true, "junior": true, "mid": true, "senior": true, "staff": true}
)

func (h *Handler) mockInterviewStore(w http.ResponseWriter, r *http.Request) (mockInterviewStore, bool) {
	store := h.storesView().mockInterviewStore
	ok := store != nil
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
	}
	return store, ok
}

// mockQuestionCount is how many questions a new mock interview gets: the
// default when none was requested, otherwise the request kept in range.
func mockQuestionCount(requested int) int {
	if requested <= 0 {
		return defaultMockQuestions
	}
	return min(max(requested, minMockQuestions), maxMockQuestions)
}

// questionService uses the candidate's allowed AI client, else templates. It
// never falls back to the platform key on its own.
func (h *Handler) questionService(ctx context.Context, p *jobcontract.Profile) (*learnresume.QuestionService, bool) {
	if ai, err := h.resolveAllowedAI(ctx, p); err == nil && ai != nil {
		return learnresume.NewQuestionService(ai), true
	}
	return learnresume.NewTemplateQuestionService(), false
}

// mockQuestionRequestForAI lets the candidate's AI write questions without a
// résumé. The question service only asks it when there is a résumé mapping, so
// an empty one stands in and the prompt says the résumé is missing.
func mockQuestionRequestForAI(
	req learnresume.GenerateQuestionsRequest,
	hasAI bool,
) learnresume.GenerateQuestionsRequest {
	if !hasAI || len(req.ResumeRaw) > 0 {
		return req
	}
	req.ResumeRaw = json.RawMessage(`{}`)
	req.JobDescription = clampLen(strings.TrimSpace(
		"The candidate shared no résumé. Base every question on the role and this job description, "+
			"and do not assume past employers, projects or skills.\n"+req.JobDescription,
	), maxMockJobDescriptionLen)
	return req
}

func (h *Handler) handleListMockInterviews(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.mockInterviewStore(w, r)
	if !ok {
		return
	}
	items, err := store.ListMockInterviews(r.Context(), p.ID, maxMockInterviewsListed)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"interviews": items})
}

func (h *Handler) handleCreateMockInterview(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.mockInterviewStore(w, r)
	if !ok {
		return
	}
	var body struct {
		ResumeID       string `json:"resumeId"`
		ApplicationID  string `json:"applicationId"`
		JobID          string `json:"jobId"`
		Title          string `json:"title"`
		Company        string `json:"company"`
		JobDescription string `json:"jobDescription"`
		Focus          string `json:"focus"`
		Difficulty     string `json:"difficulty"`
		QuestionCount  int    `json:"questionCount"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	// Both go into the question prompt, so only the picker's own values do.
	focus := strings.ToLower(strings.TrimSpace(body.Focus))
	if !mockInterviewFocuses[focus] {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Pick a focus: mixed, behavioral, technical, system design, or leadership.")
		return
	}
	difficulty := strings.ToLower(strings.TrimSpace(body.Difficulty))
	if !mockInterviewLevels[difficulty] {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Pick a level: junior, mid-level, senior, or staff.")
		return
	}
	for _, id := range []string{body.ResumeID, body.ApplicationID, body.JobID} {
		if id = strings.TrimSpace(id); id != "" {
			if _, err := database.ParseUUID(id); err != nil {
				httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid id")
				return
			}
		}
	}
	in := MockInterview{ApplicationID: strings.TrimSpace(body.ApplicationID), JobID: strings.TrimSpace(body.JobID)}
	description := ""
	if in.ApplicationID != "" {
		app, err := h.repo.GetApplication(ctx, in.ApplicationID, p.ID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return
		}
		if app == nil {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "application not found")
			return
		}
		in.JobID = app.JobID
		in.Title, in.Company, _, description = h.resolveJobDescriptor(ctx, app.JobID, app.ID, p.ID)
	} else if in.JobID != "" {
		in.Title, in.Company, _, description = h.resolveJobDescriptor(ctx, in.JobID, "", p.ID)
		if in.Title == "" && description == "" {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "job not found")
			return
		}
	}
	if v := strings.TrimSpace(body.Title); v != "" {
		in.Title = v
	}
	if v := strings.TrimSpace(body.Company); v != "" {
		in.Company = v
	}
	if v := strings.TrimSpace(body.JobDescription); v != "" {
		description = v
	}
	in.Title = clampLen(in.Title, 200)
	in.Company = clampLen(in.Company, 200)
	description = clampLen(description, maxMockJobDescriptionLen)
	if in.Title == "" && description == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Add the role you are interviewing for or paste its job description.")
		return
	}

	var mapping json.RawMessage
	if h.resumes != nil {
		resumeID := strings.TrimSpace(body.ResumeID)
		if resumeID == "" {
			if latest, found, err := h.resumes.LatestResumeIDForOwner(ctx, p.ID); err != nil {
				slog.WarnContext(r.Context(), "jobs: mock interview résumé lookup failed", "profile", p.ID, "error", err)
			} else if found {
				resumeID = latest
			}
		}
		if resumeID != "" {
			m, found, err := h.resumes.ResumeMappingForOwner(ctx, resumeID, p.ID)
			if err != nil {
				httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
				return
			}
			if !found && strings.TrimSpace(body.ResumeID) != "" {
				httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "résumé not found")
				return
			}
			if found {
				mapping, in.ResumeID = m, resumeID
			}
		}
	}

	// The daily allowance is spent only once the request is known to be good:
	// an unknown application or a missing role must not use up a start.
	delivered := false
	if h.storesView().usageStore == nil {
		started, err := store.CountMockInterviewsSince(ctx, p.ID, time.Now().Add(-24*time.Hour))
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return
		}
		if started >= maxMockInterviewsPerDay {
			httputil.WriteErrForRequest(w, r, http.StatusTooManyRequests, "",
				"You have started "+strconv.Itoa(maxMockInterviewsPerDay)+" mock interviews today. Try again tomorrow.")
			return
		}
	} else if slot, ok := h.takeUsage(w, r, p.ID, usageMockInterviews); !ok {
		return
	} else {
		// Any failure below gives the interview back.
		defer func() {
			if !delivered {
				h.releaseUsage(ctx, p.ID, slot)
			}
		}()
	}

	questionCount := mockQuestionCount(body.QuestionCount)
	if difficulty == "" && len(mapping) > 0 {
		if enrichment, ok := ExtractResumeEnrichment(mapping, time.Now()); ok {
			if level := strings.ToLower(enrichment.SeniorityLevel); level != "" {
				switch level {
				case "junior", "intern", "entry":
					difficulty = "junior"
				case "senior", "lead":
					difficulty = "senior"
				case "staff", "principal":
					difficulty = "staff"
				default:
					difficulty = "mid"
				}
			}
		}
	}
	genDesc := description
	if focus != "" && focus != "mixed" {
		genDesc = strings.TrimSpace("Interview focus: " + focus + ".\n" + genDesc)
	}
	if difficulty != "" {
		genDesc = strings.TrimSpace("Target seniority: " + difficulty + ".\n" + genDesc)
	}
	genDesc = clampLen(genDesc, maxMockJobDescriptionLen)

	req := learnresume.GenerateQuestionsRequest{
		ResumeRaw: mapping, JobTitle: in.Title, JobCompany: in.Company, JobDescription: genDesc,
		Count: questionCount,
	}
	if len(mapping) > 0 {
		lookup := h.skillPrep
		if lookup != nil {
			if plan, pErr := lookup.BuildSkillPrep(ctx, jobcontract.SkillPrepRequest{
				Resume:         mapping,
				TargetRole:     in.Title,
				TargetCompany:  in.Company,
				JobDescription: description,
			}); pErr == nil && plan != nil {
				for i := 0; i < min(5, len(plan.Items)); i++ {
					sk := plan.Items[i].Skill
					brief := learnresume.SkillBrief{
						ID:      sk.ID,
						Name:    sk.Name,
						Summary: sk.Summary,
					}
					if len(sk.InterviewAngles) > 0 {
						brief.InterviewPrompt = sk.InterviewAngles[0].Prompt
						brief.InterviewNotes = sk.InterviewAngles[0].Notes
					}
					if len(sk.Pitfalls) > 0 {
						brief.PitfallTitle = sk.Pitfalls[0].Title
						brief.PitfallDetail = sk.Pitfalls[0].Detail
					}
					if len(sk.ReviewPoints) > 0 {
						brief.ReviewPoint = sk.ReviewPoints[0].Point
					}
					req.SkillBriefs = append(req.SkillBriefs, brief)
				}
			}
		}
	}
	svc, hasAI := h.questionService(ctx, p)
	questions, source, err := svc.GenerateQuestions(ctx, mockQuestionRequestForAI(req, hasAI))
	if err != nil || len(questions) == 0 || (source != "ai" && len(mapping) == 0) {
		if err != nil {
			slog.WarnContext(r.Context(), "jobs: mock interview AI questions failed, using templates", "profile", p.ID, "error", err)
		}
		questions, source, err = learnresume.NewTemplateQuestionService().GenerateQuestions(ctx, req)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not write questions")
			return
		}
	}
	in.Source = "template"
	if source == "ai" {
		in.Source = "ai"
	} else {
		if q := jobSkillsQuestion(mapping, in.Title, description); q != nil && len(questions) > 0 {
			// Templates know the résumé, not the posting: ask about what it requires.
			questions = append(questions[:1], append([]learnresume.InterviewQuestion{*q}, questions[1:]...)...)
		}
		if probe := resumeClaimProbe(mapping); probe != nil && len(questions) > 1 {
			// Anchor in real resume claims and metrics.
			questions = append(questions[:2], append([]learnresume.InterviewQuestion{*probe}, questions[2:]...)...)
		}
	}
	if focus != "" && focus != "mixed" && len(questions) > 1 {
		sort.SliceStable(questions, func(i, j int) bool {
			iMatch := strings.EqualFold(strings.TrimSpace(questions[i].Category), focus)
			jMatch := strings.EqualFold(strings.TrimSpace(questions[j].Category), focus)
			return iMatch && !jMatch
		})
	}
	turns := make([]MockInterviewTurn, 0, questionCount)
	for _, q := range questions {
		question := clampLen(strings.TrimSpace(q.Question), 2000)
		if question == "" {
			continue
		}
		turns = append(turns, MockInterviewTurn{
			Position:     len(turns) + 1,
			Category:     clampLen(strings.TrimSpace(q.Category), 40),
			Question:     question,
			Rationale:    clampLen(q.Rationale, 1000),
			StarGuidance: clampLen(q.StarGuidance, 1000),
			SampleAnswer: clampLen(q.SampleAnswer, 4000),
		})
		if len(turns) == questionCount {
			break
		}
	}
	if len(turns) == 0 {
		httputil.WriteErrForRequest(w, r, http.StatusBadGateway, "", "could not write questions for this role")
		return
	}
	created, err := store.CreateMockInterview(ctx, p.ID, in, description, turns)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	delivered = true
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"interview": created})
}

func (h *Handler) mockInterviewFromPath(w http.ResponseWriter, r *http.Request) (*jobcontract.Profile, mockInterviewStore, *MockInterview, bool) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return nil, nil, nil, false
	}
	store, ok := h.mockInterviewStore(w, r)
	if !ok {
		return nil, nil, nil, false
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid interview id")
		return nil, nil, nil, false
	}
	m, err := store.GetMockInterview(r.Context(), p.ID, id)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return nil, nil, nil, false
	}
	if m == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "mock interview not found")
		return nil, nil, nil, false
	}
	return p, store, m, true
}

func (h *Handler) handleGetMockInterview(w http.ResponseWriter, r *http.Request) {
	_, _, m, ok := h.mockInterviewFromPath(w, r)
	if !ok {
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"interview": m})
}

// handleAnswerMockInterview scores one answer. Answering a question again
// replaces the earlier answer and its feedback.
func (h *Handler) handleAnswerMockInterview(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, store, m, ok := h.mockInterviewFromPath(w, r)
	if !ok {
		return
	}
	position, err := strconv.Atoi(r.PathValue("position"))
	if err != nil || position < 1 || position > len(m.Turns) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid question")
		return
	}
	var body struct {
		Answer string `json:"answer"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	answer := strings.TrimSpace(body.Answer)
	if tooLong(answer, maxMockAnswerLen) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", fmt.Sprintf("Keep the answer to %d characters.", maxMockAnswerLen))
		return
	}
	if answer == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Write or say an answer first.")
		return
	}
	answerSlot, ok := h.takeUsage(w, r, p.ID, usageMockAnswers)
	if !ok {
		return
	}
	scored := false
	defer func() {
		if !scored {
			h.releaseUsage(ctx, p.ID, answerSlot)
		}
	}()
	turn := m.Turns[position-1]
	roleContext := strings.TrimSpace(m.Company)
	if desc := strings.TrimSpace(m.jobDescription); desc != "" {
		roleContext = strings.TrimSpace(roleContext + " — " + clampLen(desc, mockRoleContextDescLength))
	}
	req := learnresume.EvaluateAnswerRequest{
		Question: turn.Question, Answer: answer, JobTitle: m.Title, ResumeContext: roleContext,
	}
	svc, _ := h.questionService(ctx, p)
	feedback, err := svc.EvaluateAnswer(ctx, req)
	if err != nil || feedback == nil {
		if err != nil {
			slog.WarnContext(r.Context(), "jobs: mock interview AI feedback failed, using heuristics", "profile", p.ID, "error", err)
		}
		feedback, err = learnresume.NewTemplateQuestionService().EvaluateAnswer(ctx, req)
		if err != nil || feedback == nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not score the answer")
			return
		}
	}
	feedback.Score = max(0, min(100, feedback.Score))
	raw, err := json.Marshal(feedback)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "encode failed")
		return
	}
	saved, err := store.SaveMockInterviewAnswer(ctx, p.ID, m.ID, position, answer, raw, feedback.Score)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	if !saved {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "mock interview not found")
		return
	}
	scored = true
	updated, err := store.GetMockInterview(ctx, p.ID, m.ID)
	if err != nil || updated == nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	score, summary := summarizeMockInterview(updated.Turns)
	if err := store.SetMockInterviewResult(ctx, p.ID, m.ID, score, summary); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	if updated, err = store.GetMockInterview(ctx, p.ID, m.ID); err != nil || updated == nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"interview": updated})
}

func (h *Handler) handleDeleteMockInterview(w http.ResponseWriter, r *http.Request) {
	p, store, m, ok := h.mockInterviewFromPath(w, r)
	if !ok {
		return
	}
	if _, err := store.DeleteMockInterview(r.Context(), p.ID, m.ID); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "delete failed")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
