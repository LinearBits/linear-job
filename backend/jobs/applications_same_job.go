package jobs

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

// undoCaptureWindow is how long a just-added job can be taken back.
const undoCaptureWindow = 30 * time.Minute

var errCaptureInUse = errors.New("this job is already part of your pipeline; remove it from Linear Jobs")

type captureUndoStore interface {
	UndoExtensionCapture(ctx context.Context, id, profileID string, window time.Duration) (bool, error)
}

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
	finder := h.storesView().savedSameJobStore
	ok := finder != nil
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
// typed and opens the saved job, or adds a separate opening on purpose, which one
// link never is.
func (h *Handler) refuseTrackedJob(w http.ResponseWriter, r *http.Request, profileID string, in ManualApplicationInput, separate bool) bool {
	finder := h.storesView().trackedJobFinder
	ok := finder != nil
	if !ok {
		return false
	}
	lookup := ExtensionCaptureLookup{SourceURL: in.URL, CanonicalURL: in.URL}
	lookup.describe(in.Title, in.Company, in.Location)
	record, err := finder.FindExtensionCapture(r.Context(), profileID, lookup)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return true
	}
	if record == nil || (separate && record.MatchedBy == matchedBySameJob) {
		return false
	}
	app, err := h.repo.GetApplication(r.Context(), record.ApplicationID, profileID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return true
	}
	if app == nil {
		return false
	}
	prob := httputil.NewProblem(r, http.StatusConflict, "already_tracked", "this job is already in your pipeline")
	prob.Fields = map[string]any{
		"application":      app,
		"canAddSeparately": record.MatchedBy == matchedBySameJob,
	}
	httputil.WriteProblem(w, r, prob)
	return true
}

// undoExtensionCapture removes a job automatic mode just added. A job the person
// has done anything with, or did not add through Job Companion, stays.
func (h *Handler) undoExtensionCapture(w http.ResponseWriter, r *http.Request, id, profileID string) {
	store := h.storesView().captureUndoStore
	ok := store != nil
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	deleted, err := store.UndoExtensionCapture(r.Context(), id, profileID, undoCaptureWindow)
	switch {
	case errors.Is(err, errCaptureInUse), errors.Is(err, errApplicationDeliveryActive):
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", err.Error())
	case err != nil:
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "delete failed")
	case !deleted:
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "application not found")
	default:
		h.returnDailyJob(r.Context(), profileID, id)
		h.applicationDeleted(r.Context(), id, profileID)
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"status": "untracked", "removed": true})
	}
}
