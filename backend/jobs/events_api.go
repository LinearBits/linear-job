package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

const (
	applicationEventsHeartbeat = 25 * time.Second
	// applicationEventsLifetime ends a stream before the 75 s stream budget
	// cancels it; EventSource reconnects with Last-Event-ID.
	applicationEventsLifetime = 70 * time.Second
)

// ApplicationChangePublisher publishes application.changed for writes made
// outside this file's hooks (AI Apply status changes). *Handler implements it.
type ApplicationChangePublisher interface {
	PublishApplicationChange(ctx context.Context, profileID, applicationID, source string)
}

var _ ApplicationChangePublisher = (*Handler)(nil)

// PublishApplicationChange reads the application's current stage and tells
// the profile's open event streams it changed. source is one of the
// ApplicationChangeSource* constants.
func (h *Handler) PublishApplicationChange(ctx context.Context, profileID, applicationID, source string) {
	if h == nil || h.ext.events == nil || h.repo == nil || profileID == "" || applicationID == "" {
		return
	}
	app, err := h.repo.GetApplication(ctx, applicationID, profileID)
	if err != nil || app == nil {
		if err != nil {
			slog.DebugContext(ctx, "jobs: application change not published", "application", applicationID, "error", err)
		}
		return
	}
	h.publishApplication(profileID, app, source)
}

func (h *Handler) publishApplication(profileID string, app *Application, source string) {
	if h == nil || h.ext.events == nil || app == nil {
		return
	}
	h.ext.events.Publish(profileID, ApplicationChange{
		ApplicationID: app.ID,
		Status:        app.Status,
		UpdatedAt:     app.UpdatedAt,
		Source:        source,
	})
}

// lastApplicationEventSeq is the event a stream resumes after: the
// browser's own Last-Event-ID header, or the lastEventId query parameter a
// cross-origin page sends instead (a custom header would need a CORS
// preflight). A malformed query value is refused; a malformed header, which
// only a browser sets, resumes from the start.
func lastApplicationEventSeq(r *http.Request) (uint64, bool) {
	if header := strings.TrimSpace(r.Header.Get("Last-Event-ID")); header != "" {
		seq, _ := strconv.ParseUint(header, 10, 64)
		return seq, true
	}
	query := r.URL.Query()
	if !query.Has("lastEventId") {
		return 0, true
	}
	seq, err := strconv.ParseUint(strings.TrimSpace(query.Get("lastEventId")), 10, 64)
	return seq, err == nil
}

// handleApplicationEvents streams application.changed events for the signed-in
// profile as server-sent events.
func (h *Handler) handleApplicationEvents(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.ext.events == nil {
		w.Header().Set("Retry-After", "60")
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "live updates are unavailable")
		return
	}
	lastSeq, valid := lastApplicationEventSeq(r)
	if !valid {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "lastEventId must be a non-negative integer")
		return
	}
	events, replay, cancel, ok := h.ext.events.Subscribe(p.ID, lastSeq)
	if !ok {
		w.Header().Set("Retry-After", "10")
		httputil.WriteErrForRequest(w, r, http.StatusTooManyRequests, "", "too many live update streams")
		return
	}
	defer cancel()

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	controller := http.NewResponseController(w)
	_, _ = fmt.Fprint(w, "retry: 3000\n\n")
	if !r.URL.Query().Has("lastEventId") && strings.TrimSpace(r.Header.Get("Last-Event-ID")) == "" {
		// A new board reads its own snapshot. Give even an idle connection
		// a cursor so its first reconnect can replay from zero without a reload.
		var cursor uint64
		if len(replay) > 0 {
			cursor = replay[len(replay)-1].Seq
		}
		_, _ = fmt.Fprintf(w, "id: %d\n\n", cursor)
	} else {
		for _, event := range replay {
			writeApplicationEvent(w, event)
		}
	}
	if controller.Flush() != nil {
		return
	}

	heartbeat, lifetime := h.ext.streamHeartbeat, h.ext.streamLifetime
	if heartbeat <= 0 {
		heartbeat = applicationEventsHeartbeat
	}
	if lifetime <= 0 {
		lifetime = applicationEventsLifetime
	}
	keepalive := time.NewTicker(heartbeat)
	end := time.NewTimer(lifetime)
	defer keepalive.Stop()
	defer end.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-end.C:
			return
		case event, open := <-events:
			if !open {
				return
			}
			writeApplicationEvent(w, event)
			if controller.Flush() != nil {
				return
			}
		case <-keepalive.C:
			if h.auth != nil {
				checkProfile, code, _ := h.auth.ProfileFromRequest(r.Context(), r)
				if code != 0 || checkProfile == nil || checkProfile.IsAnonymous || checkProfile.ID != p.ID {
					return
				}
			}
			_, _ = fmt.Fprint(w, ": heartbeat\n\n")
			if controller.Flush() != nil {
				return
			}
		}
	}
}

func writeApplicationEvent(w http.ResponseWriter, event ApplicationEvent) {
	if event.Resync {
		_, _ = fmt.Fprintf(w, "id: %d\nevent: application.resync\ndata: {}\n\n", event.Seq)
		return
	}
	data, err := json.Marshal(event.Change)
	if err != nil {
		return
	}
	_, _ = fmt.Fprintf(w, "id: %d\nevent: application.changed\ndata: %s\n\n", event.Seq, data)
}
