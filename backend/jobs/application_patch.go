package jobs

import (
	"context"
	"errors"
)

var (
	errApplicationStageMissing = errors.New("application not found")
	errTentativeImportOnly     = errors.New("tentative entries require a forwarded email import")
	errTentativeReviewRequired = errors.New("forwarded application requires review")
)

type applicationStageReadError struct{ error }

func (e applicationStageReadError) Unwrap() error { return e.error }

// A concurrent writer may have moved the application after the stage check.
// The stage read under the repository's row lock is the one the event needs.
func lockedPreviousStatus(app *Application, previous string) string {
	if app != nil && app.previousStatus != "" {
		return app.previousStatus
	}
	return previous
}

func (h *Handler) patchApplication(ctx context.Context, writer applicationWriter, id string, upd ApplicationUpdate) (*Application, error) {
	previous := ""
	undoDaily := func() {}
	if upd.Status != nil {
		current, err := h.repo.GetApplication(ctx, id, writer.ProfileID)
		if err != nil {
			return nil, applicationStageReadError{err}
		}
		if current == nil {
			return nil, errApplicationStageMissing
		}
		previous = current.Status
		switch {
		case *upd.Status == "tentative" && previous != "tentative":
			return nil, errTentativeImportOnly
		case previous == "tentative" && *upd.Status != "tentative":
			return nil, errTentativeReviewRequired
		case startsApplying(previous, *upd.Status):
			var derr error
			undoDaily, derr = h.takeDailyApplyForWithUndo(ctx, writer.ProfileID, current)
			if derr != nil {
				return nil, derr
			}
		}
	}

	app, err := h.repo.UpdateApplication(ctx, id, writer.ProfileID, upd)
	if err != nil || app == nil {
		undoDaily()
		return nil, err
	}
	h.recordApplicationWriter(ctx, writer, app.ID)
	if from := lockedPreviousStatus(app, previous); upd.Status != nil && from != app.Status {
		h.recordWriterStageEvent(ctx, writer, app.ID, from, app.Status, movedStageNote(app.Status))
	}
	h.publishApplication(writer.ProfileID, app, writer.Source)
	return app, nil
}
