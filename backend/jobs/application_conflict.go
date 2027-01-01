package jobs

import (
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

const applicationConflictMessage = "This application changed somewhere else. Review the latest version and try again."

// applicationVersion is an optional updatedAt a client sends back: absent,
// null or "" mean none. Comparisons happen in SQL at millisecond precision,
// which is all a browser Date keeps.
type applicationVersion struct{ at *time.Time }

func (v *applicationVersion) UnmarshalJSON(data []byte) error {
	var raw *string
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	v.at = nil
	if raw == nil || strings.TrimSpace(*raw) == "" {
		return nil
	}
	at, err := time.Parse(time.RFC3339Nano, strings.TrimSpace(*raw))
	if err != nil {
		return err
	}
	v.at = &at
	return nil
}

// writeApplicationUpdateError answers a failed application PATCH for the web
// and the extension alike, and reports whether there was an error.
func (h *Handler) writeApplicationUpdateError(w http.ResponseWriter, r *http.Request, id, profileID string, err error) bool {
	var readErr applicationStageReadError
	switch {
	case err == nil:
		return false
	case errors.As(err, &readErr):
		httputil.LogAndWriteErrForRequest(w, r, readErr.error, http.StatusInternalServerError, "could not read current application stage")
	case errors.Is(err, errApplicationStageMissing):
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", err.Error())
	case errors.Is(err, errTentativeImportOnly):
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Tentative entries are created by forwarded email imports")
	case errors.Is(err, errTentativeReviewRequired):
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Review the forwarded application before changing its stage")
	case writeDailyJobLimit(w, err):
		return true
	case errors.Is(err, errApplicationVersionConflict):
		h.writeApplicationConflict(w, r, id, profileID)
	case errors.Is(err, errApplicationResumeSelection):
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", err.Error())
	default:
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update failed")
	}
	return true
}

// writeApplicationConflict returns the current row with the 409, so the
// client can merge without another round trip.
func (h *Handler) writeApplicationConflict(w http.ResponseWriter, r *http.Request, id, profileID string) {
	ctx := r.Context()
	current, err := h.repo.GetApplication(ctx, id, profileID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update failed")
		return
	}
	if current == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "application not found")
		return
	}
	h.attachApplicationFits(ctx, profileID, []*Application{current})
	prob := httputil.NewProblem(r, http.StatusConflict, "conflict", applicationConflictMessage)
	prob.Fields = map[string]any{"application": current}
	httputil.WriteProblem(w, r, prob)
}

// keptApplicationFields names the fields a capture sent that the server kept
// because the row was newer; a field whose kept value already equals the sent
// one is no conflict.
func keptApplicationFields(upd ApplicationUpdate, app *Application) []string {
	if app == nil {
		return nil
	}
	kept := []string{}
	if upd.Archived != nil && *upd.Archived != (app.HistoryReason == "archived") {
		kept = append(kept, "archived")
	}
	text := func(name string, sent *string, current string) {
		if sent != nil && *sent != current {
			kept = append(kept, name)
		}
	}
	text("notes", upd.Notes, app.Notes)
	if upd.SetTags && !slices.Equal(nonNilSlice(upd.Tags), nonNilSlice(app.Tags)) {
		kept = append(kept, "tags")
	}
	text("priority", upd.Priority, app.Priority)
	text("leadSource", upd.LeadSource, app.LeadSource)
	text("nextAction", upd.NextAction, app.NextAction)
	text("employmentType", upd.EmploymentType, app.EmploymentType)
	text("contractType", upd.ContractType, app.ContractType)
	text("workMode", upd.WorkMode, app.WorkMode)
	text("compCurrency", upd.CompCurrency, app.CompCurrency)
	text("compUnit", upd.CompUnit, app.CompUnit)
	if upd.SetCompMin && !equalPtr(upd.CompMin, app.CompMin) {
		kept = append(kept, "compMin")
	}
	if upd.SetCompMax && !equalPtr(upd.CompMax, app.CompMax) {
		kept = append(kept, "compMax")
	}
	if upd.SetNextFollowUpAt && !equalTimePtr(upd.NextFollowUpAt, app.NextFollowUpAt) {
		kept = append(kept, "nextFollowUpAt")
	}
	if upd.SetSnoozedUntil && !equalTimePtr(upd.SnoozedUntil, app.SnoozedUntil) {
		kept = append(kept, "snoozedUntil")
	}
	return kept
}

func equalPtr[T comparable](a, b *T) bool {
	return (a == nil) == (b == nil) && (a == nil || *a == *b)
}

func equalTimePtr(a, b *time.Time) bool {
	return (a == nil) == (b == nil) && (a == nil || a.Equal(*b))
}
