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
