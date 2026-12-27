package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/httputil"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// --- #13 Interview Prep Notes & Debriefs ---

const (
	maxPrepTextLen         = 8000
	maxPrepInterviewersLen = 1000
)

var prepRoundTypes = map[string]bool{
	"recruiter": true, "technical": true, "system_design": true, "behavioral": true, "hiring_manager": true, "onsite": true, "final": true, "other": true,
}

var prepOutcomes = map[string]bool{
	"upcoming": true, "passed": true, "mixed": true, "failed": true,
}

func (h *Handler) handleListInterviewPrep(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.offersPrepStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	appID := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(appID); err != nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	items, err := store.ListInterviewPrepNotes(r.Context(), p.ID, appID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	h.hydratePrepNoteSlice(r.Context(), p.ID, items)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"notes": items})
}

func (h *Handler) handleListAllInterviewPrep(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.offersPrepStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	appID := strings.TrimSpace(r.URL.Query().Get("applicationId"))
	if appID != "" {
		// A malformed filter used to be dropped, returning every note unfiltered.
		if _, err := database.ParseUUID(appID); err != nil {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid applicationId")
			return
		}
	}
	items, err := store.ListInterviewPrepNotes(r.Context(), p.ID, appID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	h.hydratePrepNoteSlice(r.Context(), p.ID, items)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"notes": items})
}

func (h *Handler) handleCreateInterviewPrep(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.offersPrepStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	appID := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(appID); err != nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	app, err := h.repo.GetApplication(r.Context(), appID, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if app == nil {
		httputil.WriteErr(w, http.StatusNotFound, "application not found")
		return
	}
	var body struct {
		RoundName             string              `json:"roundName"`
		RoundType             string              `json:"roundType"`
		ScheduledAt           string              `json:"scheduledAt"`
		Interviewers          string              `json:"interviewers"`
		QuestionsAsked        string              `json:"questionsAsked"`
		Notes                 string              `json:"notes"`
		Rating                *int                `json:"rating"`
		Outcome               string              `json:"outcome"`
		PrepChecklist         []PrepChecklistItem `json:"prepChecklist"`
		ThankYouSentAt        string              `json:"thankYouSentAt"`
		RecommendedProblemIDs []string            `json:"recommendedProblemIds"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	roundName := strings.TrimSpace(body.RoundName)
	if roundName == "" || utf8.RuneCountInString(roundName) > 120 {
		httputil.WriteErr(w, http.StatusBadRequest, "roundName must be 1-120 characters")
		return
	}
	if utf8.RuneCountInString(body.Notes) > maxPrepTextLen || utf8.RuneCountInString(body.QuestionsAsked) > maxPrepTextLen {
		httputil.WriteErr(w, http.StatusBadRequest, "notes or questionsAsked too long")
		return
	}
	if tooLong(strings.TrimSpace(body.Interviewers), maxPrepInterviewersLen) {
		httputil.WriteErr(w, http.StatusBadRequest, fmt.Sprintf("Keep the interviewers to %d characters.", maxPrepInterviewersLen))
		return
	}
	roundType := strings.TrimSpace(strings.ToLower(body.RoundType))
	if roundType == "" {
		roundType = "technical"
	}
	if !prepRoundTypes[roundType] {
		roundType = "other"
	}
	outcome := strings.TrimSpace(strings.ToLower(body.Outcome))
	if outcome == "" {
		outcome = "upcoming"
	}
	if !prepOutcomes[outcome] {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid outcome")
		return
	}
	if body.Rating != nil && (*body.Rating < 1 || *body.Rating > 5) {
		httputil.WriteErr(w, http.StatusBadRequest, "rating must be 1-5")
		return
	}
	var schedPtr *time.Time
	if strings.TrimSpace(body.ScheduledAt) != "" {
		t, err := parseFlexibleTime(body.ScheduledAt)
		if err != nil {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid scheduledAt timestamp")
			return
		}
		schedPtr = &t
	}
	var thankYouPtr *time.Time
	if strings.TrimSpace(body.ThankYouSentAt) != "" {
		t, err := parseFlexibleTime(body.ThankYouSentAt)
		if err != nil {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid thankYouSentAt timestamp")
			return
		}
		thankYouPtr = &t
	}
	note, err := store.CreateInterviewPrepNote(
		r.Context(), p.ID, appID, roundName, roundType,
		strings.TrimSpace(body.Interviewers),
		strings.TrimSpace(body.QuestionsAsked),
		strings.TrimSpace(body.Notes),
		outcome, schedPtr, body.Rating,
	)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "create failed")
		return
	}
	if err := h.applyInterviewPrepExtras(r.Context(), p.ID, &note, body.PrepChecklist, thankYouPtr, false, body.RecommendedProblemIDs); err != nil {
		// Without the round, trying again does not leave a second copy.
		if _, delErr := store.DeleteInterviewPrepNote(context.WithoutCancel(r.Context()), note.ID, p.ID); delErr != nil {
			slog.Warn("jobs: could not remove an interview round saved without its checklist", "noteId", note.ID, "error", delErr)
		}
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "could not save interview checklist")
		return
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"note": note})
}

func (h *Handler) handleUpdateInterviewPrep(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.offersPrepStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	var body struct {
		RoundName             *string              `json:"roundName"`
		RoundType             *string              `json:"roundType"`
		ScheduledAt           *string              `json:"scheduledAt"`
		Interviewers          *string              `json:"interviewers"`
		QuestionsAsked        *string              `json:"questionsAsked"`
		Notes                 *string              `json:"notes"`
		Rating                *int                 `json:"rating"`
		Outcome               *string              `json:"outcome"`
		PrepChecklist         *[]PrepChecklistItem `json:"prepChecklist"`
		ThankYouSentAt        *string              `json:"thankYouSentAt"`
		ClearThankYou         bool                 `json:"clearThankYou"`
		RecommendedProblemIDs *[]string            `json:"recommendedProblemIds"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	// Same bounds as create: a PATCH used to store an empty or unbounded round.
	if body.RoundName != nil {
		roundName := strings.TrimSpace(*body.RoundName)
		if roundName == "" || utf8.RuneCountInString(roundName) > 120 {
			httputil.WriteErr(w, http.StatusBadRequest, "roundName must be 1-120 characters")
			return
		}
		body.RoundName = &roundName
	}
	if (body.Notes != nil && utf8.RuneCountInString(*body.Notes) > maxPrepTextLen) ||
		(body.QuestionsAsked != nil && utf8.RuneCountInString(*body.QuestionsAsked) > maxPrepTextLen) {
		httputil.WriteErr(w, http.StatusBadRequest, "notes or questionsAsked too long")
		return
	}
	if body.Interviewers != nil && tooLong(strings.TrimSpace(*body.Interviewers), maxPrepInterviewersLen) {
		httputil.WriteErr(w, http.StatusBadRequest, fmt.Sprintf("Keep the interviewers to %d characters.", maxPrepInterviewersLen))
		return
	}
	if body.RoundType != nil {
		rt := strings.TrimSpace(strings.ToLower(*body.RoundType))
		if !prepRoundTypes[rt] {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid roundType")
			return
		}
		body.RoundType = &rt
	}
	if body.Outcome != nil {
		o := strings.TrimSpace(strings.ToLower(*body.Outcome))
		if !prepOutcomes[o] {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid outcome")
			return
		}
		body.Outcome = &o
	}
	if body.Rating != nil && (*body.Rating < 1 || *body.Rating > 5) {
		httputil.WriteErr(w, http.StatusBadRequest, "rating must be 1-5")
		return
	}
	var schedPtr *time.Time
	if body.ScheduledAt != nil && strings.TrimSpace(*body.ScheduledAt) != "" {
		t, err := parseFlexibleTime(*body.ScheduledAt)
		if err != nil {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid scheduledAt timestamp")
			return
		}
		schedPtr = &t
	}
	var thankYouPtr *time.Time
	if body.ThankYouSentAt != nil && strings.TrimSpace(*body.ThankYouSentAt) != "" {
		t, terr := parseFlexibleTime(*body.ThankYouSentAt)
		if terr != nil {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid thankYouSentAt timestamp")
			return
		}
		thankYouPtr = &t
	}
	updated, err := store.UpdateInterviewPrepNote(
		r.Context(), id, p.ID,
		body.RoundName, body.RoundType, body.Interviewers, body.QuestionsAsked, body.Notes, body.Outcome,
		schedPtr, body.Rating,
	)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
		return
	}
	if updated == nil {
		httputil.WriteErr(w, http.StatusNotFound, "prep note not found")
		return
	}
	if body.PrepChecklist != nil || thankYouPtr != nil || body.ClearThankYou || body.RecommendedProblemIDs != nil {
		checklistVal := []PrepChecklistItem(nil)
		hasChecklist := false
		if body.PrepChecklist != nil {
			checklistVal = *body.PrepChecklist
			hasChecklist = true
		}
		recVal := []string(nil)
		hasRec := false
		if body.RecommendedProblemIDs != nil {
			recVal = *body.RecommendedProblemIDs
			hasRec = true
		}
		if err := h.updateInterviewPrepExtras(r.Context(), p.ID, updated, hasChecklist, checklistVal, thankYouPtr, body.ClearThankYou, hasRec, recVal); err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "could not save interview checklist")
			return
		}
	} else {
		slice := []InterviewPrepNoteDTO{*updated}
		h.hydratePrepNoteSlice(r.Context(), p.ID, slice)
		*updated = slice[0]
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"note": updated})
}

func (h *Handler) handleDeleteInterviewPrep(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.offersPrepStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	deleted, err := store.DeleteInterviewPrepNote(r.Context(), id, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "delete failed")
		return
	}
	if !deleted {
		httputil.WriteErr(w, http.StatusNotFound, "prep note not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

// --- #15 Resume Skill-Gap & Readiness Audit ---

func (h *Handler) handleJobSkillGap(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.resumes == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "resume service unavailable")
		return
	}
	jobID := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(jobID); err != nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	var body struct {
		ResumeID string `json:"resumeId"`
	}
	if !decodeOptionalJSONBody(w, r, &body) {
		return
	}

	resumeID := strings.TrimSpace(body.ResumeID)
	if resumeID == "" {
		var found bool
		var err error
		resumeID, found, err = h.resumes.LatestResumeIDForOwner(r.Context(), p.ID)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "resume lookup failed")
			return
		}
		if !found || resumeID == "" {
			httputil.WriteErr(w, http.StatusBadRequest, "create or upload a resume first to run a skill-gap audit")
			return
		}
	}
	if _, err := database.ParseUUID(resumeID); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid resumeId")
		return
	}
	mapping, found, err := h.resumes.ResumeMappingForOwner(r.Context(), resumeID, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "resume lookup failed")
		return
	}
	if !found || len(mapping) == 0 {
		httputil.WriteErr(w, http.StatusNotFound, "resume not found")
		return
	}

	detail, err := h.repo.GetJob(r.Context(), jobID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "job lookup failed")
		return
	}
	// Another member's private extension clip answers like a missing job.
	if detail == nil || (detail.OwnerProfileID != "" && detail.OwnerProfileID != p.ID) {
		httputil.WriteErr(w, http.StatusNotFound, "job not found")
		return
	}

	report := buildSkillGapReport(detail, resumeID, mapping)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"skillGap": report})
}

func buildSkillGapReport(detail *JobDetail, resumeID string, mapping json.RawMessage) SkillGapReportDTO {
	resumeSkills := resumeSkillSet(mapping)
	declared := resumeDeclaredSkills(mapping)
	match := scoreJobMatch(resumeSkills, JobMatchData{
		ID:          detail.ID,
		Title:       detail.Title,
		Department:  detail.Department,
		Description: detail.Description,
		CompanyName: detail.CompanyName,
	})
	// Recompute bonus skills honoring declared off-lexicon skills just like board scoring.
	reqSet := jobSkillSet(match)
	resumeOnly := resumeOnlySkills(resumeSkills, declared, reqSet)
	if len(resumeOnly) == 0 {
		resumeOnly = match.ResumeOnlySkills
	}
	recs := make([]string, 0, 4)
	if len(match.MissingSkills) > 0 {
		topMissing := match.MissingSkills
		if len(topMissing) > 5 {
			topMissing = topMissing[:5]
		}
		recs = append(recs, "Highlight concrete project experience or coursework covering: "+strings.Join(topMissing, ", ")+".")
	} else {
		recs = append(recs, "All detected technical keywords from the job description are represented on your resume.")
	}
	if detail.SalaryMin != nil || detail.SalaryMax != nil {
		recs = append(recs, "Compensation range is disclosed — benchmark your target before the recruiter screen.")
	}
	if len(resumeOnly) > 0 {
		recs = append(recs, fmt.Sprintf("Consider emphasizing adjacent strengths (%s) in your cover note.", strings.Join(resumeOnly[:min(len(resumeOnly), 3)], ", ")))
	}
	return SkillGapReportDTO{
		JobID:            detail.ID,
		ResumeID:         resumeID,
		ReadinessPct:     match.Score,
		Verdict:          match.Verdict,
		Confidence:       match.Confidence,
		MatchedSkills:    match.MatchedSkills,
		MissingSkills:    match.MissingSkills,
		ResumeOnlySkills: resumeOnly,
		Recommendations:  recs,
	}
}
