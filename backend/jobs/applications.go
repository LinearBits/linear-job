package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const matchJobIDsCap = 100

var errApplicationVersionConflict = errors.New("application changed; retry with the latest version")

// ResumeSource exposes the one resume lookup the match scorer needs. The
// resume package implements it; keeping the dependency this narrow (and in
// terms of raw JSON) avoids coupling jobs to resume's domain types.
type ResumeSource interface {
	ResumeMappingForOwner(ctx context.Context, resumeID, ownerID string) (json.RawMessage, bool, error)
	ResumeMappingForVariant(ctx context.Context, variantID, ownerID string) (json.RawMessage, bool, error)
	ResumeVariantOwnedBy(ctx context.Context, variantID, ownerID string) (bool, error)
	LatestResumeIDForOwner(ctx context.Context, ownerID string) (string, bool, error)
	// ResumeFileForOwner / ResumeFileForVariant return the original uploaded
	// résumé file (filename, content type, bytes) for attaching to an
	// application email. Owner-scoped so a profile can only attach its own
	// résumé. ok=false means no such owned résumé/variant (or no file stored).
	ResumeFileForOwner(ctx context.Context, resumeID, ownerID string) (filename, contentType string, data []byte, ok bool, err error)
	ResumeFileForVariant(ctx context.Context, variantID, ownerID string) (filename, contentType string, data []byte, ok bool, err error)
	// ResumeDocumentForVariant renders a variant's own tailored mapping to a
	// document ("docx" or "pdf"), which is what an employer should receive when
	// the kit linked a variant.
	ResumeDocumentForVariant(ctx context.Context, variantID, ownerID, format string) (filename, contentType string, data []byte, ok bool, err error)
}

var applicationStatuses = map[string]bool{
	"saved": true, "in_progress": true, "applied": true, "interviewing": true,
	"offer": true, "accepted": true, "rejected": true, "withdrawn": true, "no_response": true, "tentative": true,
}

// applicationStageRank orders the open pipeline stages; accepted, rejected, and
// withdrawn are terminal outcomes.
var applicationStageRank = map[string]int{
	"tentative": -1, "saved": 0, "in_progress": 1, "applied": 2, "interviewing": 3, "offer": 4, "accepted": 5,
}

func terminalApplicationStatus(status string) bool {
	return status == "rejected" || status == "withdrawn" || status == "no_response" || status == "accepted"
}

// stageAdvances reports whether re-tracking an already tracked job (a
// spreadsheet import, a second save) may move it from current to next. It
// only ever moves forward: an open stage may advance to a later stage or end
// in rejected/withdrawn, and an ended application is never reopened. Moving a
// stage backwards stays an explicit edit (PATCH), never a side effect.
func stageAdvances(current, next string) bool {
	if current == "tentative" || next == "tentative" || current == next || terminalApplicationStatus(current) {
		return false
	}
	if terminalApplicationStatus(next) {
		return true
	}
	cur, curOK := applicationStageRank[current]
	nxt, nxtOK := applicationStageRank[next]
	return curOK && nxtOK && nxt > cur
}

func (h *Handler) handleCreateApplication(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}

	var body struct {
		JobID  string `json:"jobId"`
		Status string `json:"status"`
		// AppliedAt backdates a new 'applied' row (a spreadsheet import, say).
		AppliedAt *time.Time `json:"appliedAt"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	body.JobID = strings.TrimSpace(body.JobID)
	if body.JobID == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "jobId required")
		return
	}
	if body.AppliedAt != nil && !plausiblePastDate(*body.AppliedAt) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "appliedAt must be a past date")
		return
	}
	if _, err := database.ParseUUID(body.JobID); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid jobId")
		return
	}
	body.Status = strings.TrimSpace(body.Status)
	status := body.Status
	if status == "" {
		status = "saved"
	}
	if !applicationStatuses[status] || status == "tentative" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid status")
		return
	}

	jobs, err := h.listJobsForMatch(ctx, []string{body.JobID}, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if len(jobs) == 0 {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "job not found")
		return
	}
	if visible, verr := h.jobVisibleTo(ctx, body.JobID, p.ID); verr != nil {
		httputil.LogAndWriteErrForRequest(w, r, verr, http.StatusInternalServerError, "query failed")
		return
	} else if !visible {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "job not found")
		return
	}

	app, err := h.savedSameJob(ctx, p.ID, body.JobID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	var created bool
	switch {
	case app != nil:
	case body.AppliedAt != nil && status == "applied":
		creator := h.storesView().applicationDatedCreator
		ok := creator != nil
		if !ok {
			httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "dated application creation unavailable")
			return
		}
		app, created, err = h.addCatalogJob(ctx, p, body.JobID, func() (*Application, bool, error) {
			return creator.CreateApplicationWithAppliedAt(ctx, p.ID, body.JobID, status, jobs[0].Title, jobs[0].CompanyName, *body.AppliedAt)
		})
	default:
		app, created, err = h.addCatalogJob(ctx, p, body.JobID, func() (*Application, bool, error) {
			return h.repo.CreateApplication(ctx, p.ID, body.JobID, status, jobs[0].Title, jobs[0].CompanyName)
		})
	}
	if writeDailyJobLimit(w, err) {
		return
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "create failed")
		return
	}
	if app == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "application not found")
		return
	}
	code := http.StatusCreated
	if created {
		h.publishApplication(p.ID, app, ApplicationChangeSourceWeb)
		h.recordApplicationStageEvent(ctx, app.ID, p.ID, "stage_change", "", app.Status, trackedStageNote(app.Status))
	} else {
		code = http.StatusOK
		if body.Status != "" && stageAdvances(app.Status, status) {
			advancer := h.storesView().trackedApplicationAdvancer
			ok := advancer != nil
			if !ok {
				httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "application tracking unavailable")
				return
			}
			if startsApplying(app.Status, status) && writeDailyJobLimit(w, h.takeDailyApply(ctx, p, app)) {
				return
			}
			var prevStatus string
			app, prevStatus, err = advancer.AdvanceTrackedApplication(ctx, app.ID, p.ID, status)
			if err != nil {
				httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update failed")
				return
			}
			if app == nil {
				httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "application not found")
				return
			}
			if prevStatus != "" {
				h.publishApplication(p.ID, app, ApplicationChangeSourceWeb)
				h.recordApplicationStageEvent(ctx, app.ID, p.ID, "stage_change", prevStatus, status, movedStageNote(status))
			}
		}
	}
	h.attachApplicationFits(r.Context(), p.ID, []*Application{app})
	httputil.WriteJSON(w, code, map[string]any{"application": app, "created": created})
}

// trackedStageNote and movedStageNote are the timeline notes every path that
// tracks or moves an application writes, in the stage names the tracker shows
// (never the stored key). The timeline recognises them as restating the move.
func trackedStageNote(status string) string {
	return "Tracked as " + applicationStatusLabel(status)
}

// plausiblePastDate accepts a date a person reports for something already
// done: not before 2000, and not past tomorrow (a day of time-zone slack).
func plausiblePastDate(at time.Time) bool {
	return at.Year() >= 2000 && !at.After(time.Now().Add(24*time.Hour))
}

// lockedPreviousStatus is the stage the update moved the application from, as
// the repository read it under the row lock; a concurrent move between the
// handler's own read and the update would otherwise name a stale stage.
func lockedPreviousStatus(app *Application, read string) string {
	if app != nil && app.previousStatus != "" {
		return app.previousStatus
	}
	return read
}

func movedStageNote(status string) string {
	return "Moved to " + applicationStatusLabel(status)
}

func (h *Handler) handleUpdateApplication(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}

	var body struct {
		Status            *string            `json:"status"`
		Archived          *bool              `json:"archived"`
		Notes             *string            `json:"notes"`
		ResumeID          json.RawMessage    `json:"resumeId"`
		ResumeVariantID   json.RawMessage    `json:"resumeVariantId"`
		ExpectedUpdatedAt applicationVersion `json:"expectedUpdatedAt"`
		applicationLeadPatchPayload
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if body.Notes != nil {
		// Bound free-text notes like every other free-text field, so a client
		// can't store an unbounded blob on the application row.
		clamped := clampLen(*body.Notes, maxCoverLetterLen)
		if body.ExpectedUpdatedAt.at != nil && clamped != *body.Notes {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "combined application notes are too long")
			return
		}
		body.Notes = &clamped
	}
	upd := ApplicationUpdate{Status: body.Status, Archived: body.Archived, Notes: body.Notes, ExpectedUpdatedAt: body.ExpectedUpdatedAt.at}
	if errMsg := applyLeadPatchPayload(&upd, body.applicationLeadPatchPayload); errMsg != "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", errMsg)
		return
	}
	if upd.Status != nil && !applicationStatuses[*upd.Status] {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid status")
		return
	}
	var err error
	if upd.SetResume, upd.ResumeID, err = parseNullableUUID(body.ResumeID); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid resumeId")
		return
	}
	if upd.SetResumeVariant, upd.ResumeVariantID, err = parseNullableUUID(body.ResumeVariantID); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid resumeVariantId")
		return
	}

	if upd.SetResume && upd.ResumeID != nil {
		if h.resumes == nil {
			httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "resume store not available")
			return
		}
		_, found, err := h.resumes.ResumeMappingForOwner(ctx, *upd.ResumeID, p.ID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return
		}
		if !found {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "resume not found")
			return
		}
	}
	if upd.SetResumeVariant && upd.ResumeVariantID != nil {
		if h.resumes == nil {
			httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "resume store not available")
			return
		}
		owned, err := h.resumes.ResumeVariantOwnedBy(ctx, *upd.ResumeVariantID, p.ID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return
		}
		if !owned {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "resume variant not found")
			return
		}
	}

	prevStatus, allowed := h.validateApplicationStageChange(w, r, id, p.ID, upd.Status)
	if !allowed {
		return
	}
	app, err := h.repo.UpdateApplication(ctx, id, p.ID, upd)
	if h.writeApplicationUpdateError(w, r, id, p.ID, err) {
		return
	}
	if app == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	if from := lockedPreviousStatus(app, prevStatus); upd.Status != nil && from != app.Status {
		h.recordApplicationStageEvent(ctx, app.ID, p.ID, "stage_change", from, app.Status, movedStageNote(app.Status))
	}
	h.publishApplication(p.ID, app, ApplicationChangeSourceWeb)
	h.attachApplicationFits(r.Context(), p.ID, []*Application{app})
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"application": app})
}

// handleGetApplication returns one of the caller's applications with its
// job, so a tracker deep link (?app=<id>) opens even when the row is past the
// first page the board loaded.
func (h *Handler) handleGetApplication(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	app, err := h.repo.GetApplication(r.Context(), id, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "load failed")
		return
	}
	if app == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	h.attachApplicationFits(r.Context(), p.ID, []*Application{app})
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"application": app})
}

var errApplicationDeliveryActive = errors.New("stop active AI Apply runs and resolve pending email delivery before deleting this application")

func (h *Handler) handleDeleteApplication(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	deleted, err := h.deleteApplication(r.Context(), id, p.ID)
	if errors.Is(err, errApplicationDeliveryActive) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", err.Error())
		return
	}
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

// parseNullableUUID decodes a tri-state JSON field: absent (raw == nil) means
// "leave untouched", JSON null means "clear", a string must be a valid UUID.
func parseNullableUUID(raw json.RawMessage) (set bool, id *string, err error) {
	if raw == nil {
		return false, nil, nil
	}
	trimmed := bytes.TrimSpace(raw)
	if string(trimmed) == "null" {
		return true, nil, nil
	}
	var s string
	if err := json.Unmarshal(trimmed, &s); err != nil {
		return false, nil, err
	}
	if _, err := database.ParseUUID(s); err != nil {
		return false, nil, err
	}
	return true, &s, nil
}

type applicationDatedCreator interface {
	CreateApplicationWithAppliedAt(ctx context.Context, profileID, jobID, status, jobTitle, jobCompany string, at time.Time) (*Application, bool, error)
}

// validateApplicationStageChange answers the request and returns false when the
// stage may not change, including when applying would pass the daily limit.
func (h *Handler) validateApplicationStageChange(w http.ResponseWriter, r *http.Request, id, profileID string, next *string) (string, bool) {
	if next == nil {
		return "", true
	}
	prev, err := h.repo.GetApplication(r.Context(), id, profileID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not read current application stage")
		return "", false
	}
	if prev == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "application not found")
		return "", false
	}
	if *next == "tentative" && prev.Status != "tentative" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Tentative entries are created by forwarded email imports")
		return "", false
	}
	if prev.Status == "tentative" && *next != "tentative" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Review the forwarded application before changing its stage")
		return "", false
	}
	if startsApplying(prev.Status, *next) && writeDailyJobLimit(w, h.takeDailyApplyFor(r.Context(), profileID, prev)) {
		return "", false
	}
	return prev.Status, true
}
