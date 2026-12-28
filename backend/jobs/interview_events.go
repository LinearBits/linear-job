package jobs

import (
	"context"
	"errors"
	"net/http"
	"strings"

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
	if errors.Is(err, ErrFirstPartyInterviewReadOnly) {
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
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"interviewEvent": event})
}
