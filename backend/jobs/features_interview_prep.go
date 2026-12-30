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
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	appID := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(appID); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	items, err := store.ListInterviewPrepNotes(r.Context(), p.ID, appID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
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
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	appID := strings.TrimSpace(r.URL.Query().Get("applicationId"))
	if appID != "" {
		// A malformed filter used to be dropped, returning every note unfiltered.
		if _, err := database.ParseUUID(appID); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid applicationId")
			return
		}
	}
	items, err := store.ListInterviewPrepNotes(r.Context(), p.ID, appID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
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
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	appID := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(appID); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	app, err := h.repo.GetApplication(r.Context(), appID, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if app == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "application not found")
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
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "roundName must be 1-120 characters")
		return
	}
	if utf8.RuneCountInString(body.Notes) > maxPrepTextLen || utf8.RuneCountInString(body.QuestionsAsked) > maxPrepTextLen {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "notes or questionsAsked too long")
		return
	}
	if tooLong(strings.TrimSpace(body.Interviewers), maxPrepInterviewersLen) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", fmt.Sprintf("Keep the interviewers to %d characters.", maxPrepInterviewersLen))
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
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid outcome")
		return
	}
	if body.Rating != nil && (*body.Rating < 1 || *body.Rating > 5) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "rating must be 1-5")
		return
	}
	var schedPtr *time.Time
	if strings.TrimSpace(body.ScheduledAt) != "" {
		t, err := parseFlexibleTime(body.ScheduledAt)
		if err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid scheduledAt timestamp")
			return
		}
		schedPtr = &t
	}
	var thankYouPtr *time.Time
	if strings.TrimSpace(body.ThankYouSentAt) != "" {
		t, err := parseFlexibleTime(body.ThankYouSentAt)
		if err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid thankYouSentAt timestamp")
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
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "create failed")
		return
	}
	if err := h.applyInterviewPrepExtras(r.Context(), p.ID, &note, body.PrepChecklist, thankYouPtr, false, body.RecommendedProblemIDs); err != nil {
		// Without the round, trying again does not leave a second copy.
		if _, delErr := store.DeleteInterviewPrepNote(context.WithoutCancel(r.Context()), note.ID, p.ID); delErr != nil {
			slog.WarnContext(r.Context(), "jobs: could not remove an interview round saved without its checklist", "noteId", note.ID, "error", delErr)
		}
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not save interview checklist")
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
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	var body struct {
		RoundName             *string              `json:"roundName"`
		RoundType             *string              `json:"roundType"`
		ScheduledAt           json.RawMessage      `json:"scheduledAt"`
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
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "roundName must be 1-120 characters")
			return
		}
		body.RoundName = &roundName
	}
	if (body.Notes != nil && utf8.RuneCountInString(*body.Notes) > maxPrepTextLen) ||
		(body.QuestionsAsked != nil && utf8.RuneCountInString(*body.QuestionsAsked) > maxPrepTextLen) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "notes or questionsAsked too long")
		return
	}
	if body.Interviewers != nil && tooLong(strings.TrimSpace(*body.Interviewers), maxPrepInterviewersLen) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", fmt.Sprintf("Keep the interviewers to %d characters.", maxPrepInterviewersLen))
		return
	}
	if body.RoundType != nil {
		rt := strings.TrimSpace(strings.ToLower(*body.RoundType))
		if !prepRoundTypes[rt] {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid roundType")
			return
		}
		body.RoundType = &rt
	}
	if body.Outcome != nil {
		o := strings.TrimSpace(strings.ToLower(*body.Outcome))
		if !prepOutcomes[o] {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid outcome")
			return
		}
		body.Outcome = &o
	}
	if body.Rating != nil && (*body.Rating < 1 || *body.Rating > 5) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "rating must be 1-5")
		return
	}
	setScheduled, schedPtr, err := parseClearableTime(body.ScheduledAt)
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid scheduledAt timestamp")
		return
	}
	var thankYouPtr *time.Time
	if body.ThankYouSentAt != nil && strings.TrimSpace(*body.ThankYouSentAt) != "" {
		t, terr := parseFlexibleTime(*body.ThankYouSentAt)
		if terr != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid thankYouSentAt timestamp")
			return
		}
		thankYouPtr = &t
	}
	updated, err := store.UpdateInterviewPrepNote(
		r.Context(), id, p.ID,
		body.RoundName, body.RoundType, body.Interviewers, body.QuestionsAsked, body.Notes, body.Outcome,
		setScheduled, schedPtr, body.Rating,
	)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update failed")
		return
	}
	if updated == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "prep note not found")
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
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not save interview checklist")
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
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	deleted, err := store.DeleteInterviewPrepNote(r.Context(), id, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "delete failed")
		return
	}
	if !deleted {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "prep note not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"deleted": true})
}
