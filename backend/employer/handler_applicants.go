package employer

import (
	"context"
	"encoding/json"
	"mime"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/telemetry"
)

func (h *Handler) handleListApplicants(w http.ResponseWriter, r *http.Request) {
	_, _, ok := h.access(w, r, accessApplicants, true)
	if !ok {
		return
	}
	limit, offset := paginationUpTo(r, maxApplicantBoardSize)
	filter := ApplicantFilter{
		JobID:      strings.TrimSpace(r.URL.Query().Get("jobId")),
		Stage:      strings.TrimSpace(r.URL.Query().Get("stage")),
		AssigneeID: strings.TrimSpace(r.URL.Query().Get("assigneeId")),
		Query:      strings.TrimSpace(r.URL.Query().Get("q")),
		Limit:      limit, Offset: offset,
	}
	if filter.Stage != "" && !validStages[filter.Stage] {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid stage")
		return
	}
	page, err := h.repo.ListApplicants(r.Context(), r.PathValue("orgId"), filter)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	httputil.WriteJSON(w, http.StatusOK, page)
}

func (h *Handler) handleGetApplicant(w http.ResponseWriter, r *http.Request) {
	_, _, ok := h.access(w, r, accessApplicants, true)
	if !ok {
		return
	}
	if !requireUUID(w, r, r.PathValue("submissionId"), "applicant not found") {
		return
	}
	applicant, err := h.repo.GetApplicant(r.Context(), r.PathValue("orgId"), r.PathValue("submissionId"))
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	if imp, ok := h.auth.(interface{ IsImpersonating(context.Context) bool }); ok && imp.IsImpersonating(r.Context()) {
		applicant.Notes = nil
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"applicant": applicant})
}

func (h *Handler) handleApplicantStage(w http.ResponseWriter, r *http.Request) {
	p, _, ok := h.access(w, r, accessApplicants, true)
	if !ok {
		return
	}
	if !requireUUID(w, r, r.PathValue("submissionId"), "applicant not found") {
		return
	}
	var body struct {
		Stage string `json:"stage"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if !validStages[body.Stage] {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid stage")
		return
	}
	applicant, err := h.repo.UpdateApplicantStage(
		r.Context(), r.PathValue("orgId"), r.PathValue("submissionId"), p.ID, body.Stage,
	)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	h.erpSync.submissionChanged(applicant.ID)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"applicant": applicant})
}

func (h *Handler) handleApplicantAssignment(w http.ResponseWriter, r *http.Request) {
	p, _, ok := h.access(w, r, accessApplicants, true)
	if !ok {
		return
	}
	if !requireUUID(w, r, r.PathValue("submissionId"), "applicant not found") {
		return
	}
	var body struct {
		AssigneeProfileID *string `json:"assigneeProfileId"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	assigneeID := ""
	if body.AssigneeProfileID != nil {
		assigneeID = strings.TrimSpace(*body.AssigneeProfileID)
		if assigneeID != "" && !validUUID(assigneeID) {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid assigneeProfileId")
			return
		}
	}
	if err := h.repo.SetApplicantAssignment(
		r.Context(), r.PathValue("orgId"), r.PathValue("submissionId"), p.ID, assigneeID,
	); err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	applicant, err := h.repo.GetApplicant(r.Context(), r.PathValue("orgId"), r.PathValue("submissionId"))
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	if imp, ok := h.auth.(interface{ IsImpersonating(context.Context) bool }); ok && imp.IsImpersonating(r.Context()) {
		applicant.Notes = nil
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"applicant": applicant})
}

type interviewBody struct {
	StartsAt   *time.Time `json:"startsAt"`
	EndsAt     *time.Time `json:"endsAt"`
	Timezone   *string    `json:"timezone"`
	Location   *string    `json:"location"`
	MeetingURL *string    `json:"meetingUrl"`
	Notes      *string    `json:"notes"`
	Status     *string    `json:"status"`
}

func (h *Handler) handleInterviews(w http.ResponseWriter, r *http.Request) {
	p, _, ok := h.access(w, r, accessApplicants, true)
	if !ok {
		return
	}
	organizationID := r.PathValue("orgId")
	submissionID := r.PathValue("submissionId")
	if !requireUUID(w, r, submissionID, "applicant not found") {
		return
	}
	if r.Method == http.MethodGet {
		if err := h.repo.RequireApplicant(r.Context(), organizationID, submissionID); err != nil {
			writeRepositoryError(w, r, err)
			return
		}
		interviews, err := h.repo.ListInterviews(r.Context(), organizationID, submissionID)
		if err != nil {
			writeRepositoryError(w, r, err)
			return
		}
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"interviews": interviews})
		return
	}
	var body interviewBody
	if !decodeJSON(w, r, &body) {
		return
	}
	if body.StartsAt == nil || body.EndsAt == nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "startsAt and endsAt required")
		return
	}
	interview := EmployerInterview{
		StartsAt: *body.StartsAt, EndsAt: *body.EndsAt, Timezone: "UTC", Status: "scheduled",
	}
	mergeInterviewBody(&interview, body)
	if !validInterview(interview, h.now()) {
		message := interviewProblem(interview, h.now())
		if message == "" {
			message = "invalid interview"
		}
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", message)
		return
	}
	created, err := h.repo.CreateInterview(r.Context(), organizationID, submissionID, p.ID, interview)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	h.erpSync.submissionChanged(submissionID)
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"interview": created})
}

func (h *Handler) handleUpdateInterview(w http.ResponseWriter, r *http.Request) {
	p, _, ok := h.access(w, r, accessApplicants, true)
	if !ok {
		return
	}
	organizationID := r.PathValue("orgId")
	submissionID := r.PathValue("submissionId")
	interviewID := r.PathValue("interviewId")
	if !requireUUID(w, r, submissionID, "applicant not found") ||
		!requireUUID(w, r, interviewID, "interview not found") {
		return
	}
	var body interviewBody
	if !decodeJSON(w, r, &body) {
		return
	}
	updated, err := h.repo.UpdateInterview(
		r.Context(), organizationID, submissionID, interviewID, p.ID, body, h.now(),
	)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"interview": updated})
}

func mergeInterviewBody(interview *EmployerInterview, body interviewBody) {
	if body.StartsAt != nil {
		interview.StartsAt = *body.StartsAt
	}
	if body.EndsAt != nil {
		interview.EndsAt = *body.EndsAt
	}
	if body.Timezone != nil {
		interview.Timezone = strings.TrimSpace(*body.Timezone)
	}
	if body.Location != nil {
		interview.Location = strings.TrimSpace(*body.Location)
	}
	if body.MeetingURL != nil {
		interview.MeetingURL = strings.TrimSpace(*body.MeetingURL)
	}
	if body.Notes != nil {
		interview.Notes = strings.TrimSpace(*body.Notes)
	}
	if body.Status != nil {
		interview.Status = strings.TrimSpace(*body.Status)
	}
}

func validInterview(interview EmployerInterview, now time.Time) bool {
	return interview.Status == "scheduled" &&
		validInterviewFields(interview) &&
		!interview.StartsAt.Before(now.Add(-5*time.Minute))
}

func validInterviewFields(interview EmployerInterview) bool {
	if interview.StartsAt.IsZero() || interview.EndsAt.IsZero() ||
		!interview.EndsAt.After(interview.StartsAt) ||
		interview.EndsAt.Sub(interview.StartsAt) > 24*time.Hour {
		return false
	}
	if interview.Status != "scheduled" && interview.Status != "cancelled" && interview.Status != "completed" {
		return false
	}
	if !validTimezone(interview.Timezone) {
		return false
	}
	if len(interview.MeetingURL) > 2048 ||
		interview.MeetingURL != "" && !validHTTPURL(interview.MeetingURL) {
		return false
	}
	return utf8.RuneCountInString(interview.Location) <= 500 &&
		utf8.RuneCountInString(interview.Notes) <= 10000
}

// interviewProblem names, in plain words, why validInterview refused a new
// interview, so the scheduler can show it next to the form.
func interviewProblem(interview EmployerInterview, now time.Time) string {
	switch {
	case interview.StartsAt.IsZero() || interview.EndsAt.IsZero():
		return "Choose a start and end time."
	case !interview.EndsAt.After(interview.StartsAt):
		return "Choose an end time after the interview starts."
	case interview.EndsAt.Sub(interview.StartsAt) > 24*time.Hour:
		return "An interview can last at most 24 hours."
	case interview.StartsAt.Before(now.Add(-5 * time.Minute)):
		return "Choose a start time in the future."
	case interview.Status != "scheduled":
		return "A new interview starts as scheduled."
	}
	if !validTimezone(interview.Timezone) {
		return "Choose a valid time zone."
	}
	if len(interview.MeetingURL) > 2048 ||
		interview.MeetingURL != "" && !validHTTPURL(interview.MeetingURL) {
		return "Use a full meeting link, starting with https://."
	}
	if utf8.RuneCountInString(interview.Location) > 500 {
		return "Keep the location under 500 characters."
	}
	if utf8.RuneCountInString(interview.Notes) > 10000 {
		return "Keep the team note under 10,000 characters."
	}
	return ""
}

// interviewError is ErrInvalidInterview with the reason the scheduler shows.
type interviewError struct{ problem string }

func (e interviewError) Error() string { return e.problem }
func (e interviewError) Unwrap() error { return ErrInvalidInterview }

func newInterviewError(interview EmployerInterview, now time.Time) error {
	switch interview.Status {
	case "scheduled":
	case "cancelled", "completed":
		interview.Status = "scheduled"
	default:
		return ErrInvalidInterview
	}
	if problem := interviewProblem(interview, now); problem != "" {
		return interviewError{problem}
	}
	return ErrInvalidInterview
}

// validTimezone accepts an IANA name. Go also loads "" and "Local", which mean
// the server's own zone and which a browser refuses to format with.
func validTimezone(name string) bool {
	if name == "" || name == "Local" {
		return false
	}
	_, err := time.LoadLocation(name)
	return err == nil
}

func validateInterviewUpdate(
	current, updated EmployerInterview,
	patch interviewBody,
	now time.Time,
) error {
	if !validInterviewFields(updated) {
		return newInterviewError(updated, updated.StartsAt)
	}
	currentTerminal := current.Status == "cancelled" || current.Status == "completed"
	if currentTerminal {
		if updated.Status != current.Status ||
			patch.StartsAt != nil || patch.EndsAt != nil || patch.Timezone != nil ||
			patch.Location != nil || patch.MeetingURL != nil {
			return ErrInvalidTransition
		}
		return nil
	}
	if updated.Status == "scheduled" &&
		(patch.StartsAt != nil || patch.EndsAt != nil) &&
		updated.StartsAt.Before(now.Add(-5*time.Minute)) {
		return newInterviewError(updated, now)
	}
	return nil
}

func (h *Handler) handleListApplicantNotes(w http.ResponseWriter, r *http.Request) {
	_, _, ok := h.access(w, r, accessApplicants, true)
	if !ok {
		return
	}
	if !requireUUID(w, r, r.PathValue("submissionId"), "applicant not found") {
		return
	}
	if err := h.repo.RequireApplicant(r.Context(), r.PathValue("orgId"), r.PathValue("submissionId")); err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	notes, err := h.repo.ListApplicantNotes(r.Context(), r.PathValue("orgId"), r.PathValue("submissionId"))
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"notes": notes})
}

func (h *Handler) handleAddApplicantNote(w http.ResponseWriter, r *http.Request) {
	p, _, ok := h.access(w, r, accessApplicants, true)
	if !ok {
		return
	}
	if !requireUUID(w, r, r.PathValue("submissionId"), "applicant not found") {
		return
	}
	var body struct {
		Body string `json:"body"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	body.Body = strings.TrimSpace(body.Body)
	if body.Body == "" || utf8.RuneCountInString(body.Body) > 10000 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "A note needs 1 to 10,000 characters.")
		return
	}
	note, err := h.repo.AddApplicantNote(
		r.Context(), r.PathValue("orgId"), r.PathValue("submissionId"), p.ID, body.Body,
	)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"note": note})
}

// handleApplicantResume serves the résumé a candidate submitted: the file, or
// with ?view=sections its content for the on-screen reader. One route, so both
// stay behind the same access and impersonation rules.
func (h *Handler) handleApplicantResume(w http.ResponseWriter, r *http.Request) {
	_, _, ok := h.access(w, r, accessApplicants, true)
	if !ok {
		return
	}
	if !requireUUID(w, r, r.PathValue("submissionId"), "applicant not found") {
		return
	}
	if r.URL.Query().Get("view") == "sections" {
		sections, err := h.repo.ApplicantResumeSections(r.Context(), r.PathValue("orgId"), r.PathValue("submissionId"))
		if err != nil {
			writeRepositoryError(w, r, err)
			return
		}
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"mapping": sections})
		return
	}
	filename, contentType, data, err := h.repo.ApplicantResume(
		r.Context(), r.PathValue("orgId"), r.PathValue("submissionId"),
	)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	mediaType := ""
	if parsedType, _, parseErr := mime.ParseMediaType(contentType); parseErr == nil {
		mediaType = strings.ToLower(strings.TrimSpace(parsedType))
	}
	if mediaType == "" || mediaType == "text/html" || mediaType == "application/xhtml+xml" || mediaType == "image/svg+xml" {
		contentType = "application/octet-stream"
	}
	safeFilename := filepath.Base(strings.TrimSpace(filename))
	if safeFilename == "" || safeFilename == "." || safeFilename == ".." || safeFilename == string(filepath.Separator) {
		safeFilename = "resume"
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{
		"filename": safeFilename,
	}))
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

func (h *Handler) handleAnalytics(w http.ResponseWriter, r *http.Request) {
	_, _, ok := h.access(w, r, accessApplicants, true)
	if !ok {
		return
	}
	analytics, err := h.repo.Analytics(r.Context(), r.PathValue("orgId"))
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"analytics": analytics})
}

func (h *Handler) handleFirstPartyApply(w http.ResponseWriter, r *http.Request) {
	p, ok := h.signedIn(w, r)
	if !ok {
		return
	}
	jobID := r.PathValue("id")
	if !validUUID(jobID) {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "job not found")
		return
	}
	var input ApplyInput
	if !decodeJSON(w, r, &input) {
		return
	}
	input.ResumeID = strings.TrimSpace(input.ResumeID)
	input.ResumeVariantID = strings.TrimSpace(input.ResumeVariantID)
	input.CoverLetter = strings.TrimSpace(input.CoverLetter)
	input.IdempotencyKey = strings.TrimSpace(input.IdempotencyKey)
	if input.IdempotencyKey == "" {
		input.IdempotencyKey = strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	}
	if input.ConsentVersion == "" {
		input.ConsentVersion = "first-party-v1"
	}
	if !input.Consent {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "application consent required")
		return
	}
	if input.ResumeID == "" && input.ResumeVariantID == "" ||
		input.ResumeID != "" && !validUUID(input.ResumeID) ||
		input.ResumeVariantID != "" && !validUUID(input.ResumeVariantID) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "owned resume attachment required")
		return
	}
	if len(input.CoverLetter) > 20000 || len(input.IdempotencyKey) > 200 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "application is too large")
		return
	}
	if len(input.Answers) == 0 || string(input.Answers) == "null" {
		input.Answers = json.RawMessage(`{}`)
	}
	var answers map[string]json.RawMessage
	if err := json.Unmarshal(input.Answers, &answers); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "answers must be an object")
		return
	}
	target, err := h.repo.GetApplyTarget(r.Context(), jobID)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	if target.Status != "published" || !isVerifiedStatus(target.VerificationStatus) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "job is not accepting applications")
		return
	}
	missing, err := validateScreeningAnswers(target.ScreeningQuestions, input.Answers)
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid screening answers")
		return
	}
	if len(missing) > 0 {
		p := httputil.NewProblem(r, http.StatusBadRequest, "missing_required_answers", "required answers missing")
		p.Fields = map[string]any{"missingQuestionIds": missing}
		httputil.WriteProblem(w, r, p)
		return
	}
	undoLimit := func() {}
	if h.applyLimitWithUndo != nil {
		refusal, undo, err := h.applyLimitWithUndo(r.Context(), p, jobID)
		if err != nil {
			writeRepositoryError(w, r, err)
			return
		}
		if refusal != nil {
			httputil.WriteJSON(w, http.StatusPaymentRequired, refusal)
			return
		}
		if undo != nil {
			undoLimit = undo
		}
	} else if h.applyLimit != nil {
		refusal, err := h.applyLimit(r.Context(), p, jobID)
		if err != nil {
			writeRepositoryError(w, r, err)
			return
		}
		if refusal != nil {
			httputil.WriteJSON(w, http.StatusPaymentRequired, refusal)
			return
		}
	}
	result, err := h.repo.CreateSubmission(r.Context(), p.ID, target, input)
	if err != nil {
		undoLimit()
		telemetry.Failure(
			r.Context(), "application.first_party.submit", err,
			"catalogJobId", jobID,
			"profileId", p.ID,
		)
		writeRepositoryError(w, r, err)
		return
	}
	if !result.Created {
		undoLimit()
	}
	status := http.StatusCreated
	if !result.Created {
		status = http.StatusOK
	}
	h.erpSync.submissionChanged(result.Submission.ID)
	telemetry.Event(
		r.Context(), "application.first_party.submit",
		"outcome", "success",
		"catalogJobId", jobID,
		"profileId", p.ID,
		"created", result.Created,
	)
	httputil.WriteJSON(w, status, result)
}
