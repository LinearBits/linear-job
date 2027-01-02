package jobs

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// interviewEventReopener puts a handled or dismissed interview back where it was.
type interviewEventReopener interface {
	ReopenInterviewEvent(ctx context.Context, id, profileID string) (*InterviewEvent, error)
}

func (h *Handler) handleListInterviewEvents(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	includeClosed := strings.EqualFold(strings.TrimSpace(r.URL.Query().Get("includeClosed")), "true")
	events, err := h.repo.ListInterviewEvents(r.Context(), p.ID, includeClosed)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"interviewEvents": events})
}

func (h *Handler) handleInterviewEventAction(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid interview event id")
		return
	}
	var (
		event *InterviewEvent
		err   error
	)
	switch r.PathValue("action") {
	case "schedule":
		var slot InterviewSchedule
		if !decodeJSONBody(w, r, &slot) {
			return
		}
		if !slot.StartsAt.After(time.Now()) || slot.StartsAt.Year() > 9999 || slot.ExpectedUpdatedAt.IsZero() {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Choose a future interview time using the latest invitation.")
			return
		}
		slot.Timezone = strings.TrimSpace(slot.Timezone)
		if _, err := time.LoadLocation(slot.Timezone); err != nil || slot.Timezone == "" || strings.EqualFold(slot.Timezone, "local") || len(slot.Timezone) > 100 {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Invalid interview time zone.")
			return
		}
		event, err = h.repo.ScheduleInterviewEvent(r.Context(), id, p.ID, slot)
	case "complete":
		event, err = h.repo.SetInterviewEventStatus(r.Context(), id, p.ID, "completed")
	case "dismiss":
		event, err = h.repo.SetInterviewEventStatus(r.Context(), id, p.ID, "dismissed")
	case "reopen":
		// Undo for the two above. Optional on the store so test fakes need not grow it.
		reopener := h.storesView().interviewEventReopener
		ok := reopener != nil
		if !ok {
			httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
			return
		}
		event, err = reopener.ReopenInterviewEvent(r.Context(), id, p.ID)
	default:
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	if errors.Is(err, ErrFirstPartyInterviewReadOnly) || errors.Is(err, ErrInterviewChanged) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", err.Error())
		return
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update failed")
		return
	}
	if event == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	if event.ApplicationID != "" {
		h.PublishApplicationChange(r.Context(), p.ID, event.ApplicationID, ApplicationChangeSourceInterview)
	} else if h.ext.events != nil {
		h.ext.events.Publish(p.ID, ApplicationChange{Source: ApplicationChangeSourceInterview})
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"interviewEvent": event})
}
