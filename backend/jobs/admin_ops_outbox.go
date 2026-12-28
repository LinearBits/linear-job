package jobs

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

// OutboxItem is one stuck, dead-lettered, or suppressed Jobs mail delivery.
type OutboxItem struct {
	Kind          string     `json:"kind"`
	ID            string     `json:"id"`
	ProfileID     string     `json:"profileId"`
	ToAddress     string     `json:"toAddress"`
	Subject       string     `json:"subject"`
	Event         string     `json:"event,omitempty"`
	State         string     `json:"state"`
	Attempts      int        `json:"attempts"`
	LastError     string     `json:"lastError"`
	NextAttemptAt *time.Time `json:"nextAttemptAt,omitempty"`
	CreatedAt     time.Time  `json:"createdAt"`
}

func (h *Handler) handleAdminOutboxList(w http.ResponseWriter, r *http.Request) {
	store, ok := h.adminStore(w, r)
	if !ok {
		return
	}
	limit, offset, ok := adminPage(r)
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid limit/offset")
		return
	}
	kind := strings.TrimSpace(r.URL.Query().Get("kind"))
	switch kind {
	case outboxNotification, outboxForward, outboxEmailApply:
	default:
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "kind must be notification, forward or email_apply")
		return
	}
	state := strings.TrimSpace(r.URL.Query().Get("state"))
	if !validAdminOutboxState(state) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid outbox state filter")
		return
	}
	items, total, err := store.ListOutboxDeadLettersByState(r.Context(), kind, state, limit, offset)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"kind": kind, "items": items, "total": total, "limit": limit, "offset": offset})
}

func validAdminOutboxState(state string) bool {
	switch state {
	case "", "dead_lettered", "suppressed", "retrying", "needs_review":
		return true
	}
	return false
}

func outboxRetryErrorStatus(err error) (int, string, bool) {
	switch {
	case errors.Is(err, errAdminOutboxSuppressed):
		return http.StatusConflict, "recipient previously bounced or marked spam; retry is blocked while suppressed", true
	case errors.Is(err, errAdminNotFound):
		return http.StatusNotFound, "no undelivered item with that id", true
	}
	return 0, "", false
}

func (h *Handler) handleAdminOutboxRetry(w http.ResponseWriter, r *http.Request) {
	store, ok := h.adminStore(w, r)
	if !ok {
		return
	}
	kind := r.PathValue("kind")
	if kind == outboxEmailApply {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "",
			"an email apply in review may already have been sent: resolve it with POST /api/jobs/email-apply-operations/{id}/resolve")
		return
	}
	if kind != outboxNotification && kind != outboxForward {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "kind must be notification or forward")
		return
	}
	err := store.RetryOutboxItem(r.Context(), kind, r.PathValue("id"))
	if status, msg, handled := outboxRetryErrorStatus(err); handled {
		httputil.WriteErrForRequest(w, r, status, "", msg)
		return
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "retry failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
