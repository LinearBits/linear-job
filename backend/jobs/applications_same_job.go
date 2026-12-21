package jobs

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

// undoCaptureWindow is how long a just-added job can be taken back.
const undoCaptureWindow = 30 * time.Minute

// savedSameJobStore finds the application already saved for a catalog job from
// another website. Handler fakes may leave it out.
type savedSameJobStore interface {
	FindSavedSameJob(ctx context.Context, profileID, jobID string) (applicationID string, err error)
}

// trackedJobFinder finds the application saved for a page or a described job.
type trackedJobFinder interface {
	FindExtensionCapture(ctx context.Context, profileID string, lookup ExtensionCaptureLookup) (*ExtensionCaptureRecord, error)
}

// savedSameJob keeps one application per job: a job saved from Indeed is not
// tracked a second time when it is found again in search.
func (h *Handler) savedSameJob(ctx context.Context, profileID, jobID string) (*Application, error) {
	finder, ok := h.repo.(savedSameJobStore)
	if !ok {
		return nil, nil
	}
	id, err := finder.FindSavedSameJob(ctx, profileID, jobID)
	if err != nil || id == "" {
		return nil, err
	}
	return h.repo.GetApplication(ctx, id, profileID)
}

// refuseTrackedJob answers a job typed in by hand that the pipeline already
// has, and reports whether it did. Nothing is merged: the person keeps what they
// typed and opens the saved job, or adds a separate opening on purpose.
func (h *Handler) refuseTrackedJob(w http.ResponseWriter, r *http.Request, profileID string, in ManualApplicationInput) bool {
	finder, ok := h.repo.(trackedJobFinder)
	if !ok {
		return false
	}
	lookup := ExtensionCaptureLookup{SourceURL: in.URL, CanonicalURL: in.URL}
	lookup.describe(in.Title, in.Company, in.Location)
	record, err := finder.FindExtensionCapture(r.Context(), profileID, lookup)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return true
	}
	if record == nil {
		return false
	}
	app, err := h.repo.GetApplication(r.Context(), record.ApplicationID, profileID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return true
	}
	if app == nil {
		return false
	}
	httputil.WriteJSON(w, http.StatusConflict, map[string]any{
		"code":             "already_tracked",
		"error":            "this job is already in your pipeline",
		"application":      app,
		"canAddSeparately": record.MatchedBy == matchedBySameJob,
	})
	return true
}

// undoExtensionCapture removes a job automatic mode just added. A job with
// notes, a later stage or some age is the person's own record and stays.
func (h *Handler) undoExtensionCapture(w http.ResponseWriter, r *http.Request, id, profileID string) {
	app, err := h.repo.GetApplication(r.Context(), id, profileID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if app == nil {
		httputil.WriteErr(w, http.StatusNotFound, "application not found")
		return
	}
	if app.Status != "saved" || strings.TrimSpace(app.Notes) != "" || time.Since(app.CreatedAt) > undoCaptureWindow {
		httputil.WriteErr(w, http.StatusConflict, "this job is already part of your pipeline; remove it from Linear Jobs")
		return
	}
	deleted, err := h.deleteApplication(r.Context(), id, profileID)
	if errors.Is(err, errApplicationDeliveryActive) {
		httputil.WriteErr(w, http.StatusConflict, err.Error())
		return
	}
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "delete failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"status": "untracked", "removed": deleted})
}
