package jobs

import (
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/httputil"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func writeDBUnavailable(w http.ResponseWriter, r *http.Request) {
	httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
}

// mailFlagAction checks the caller, the thread id and the store, in that
// order, for the one-thread flag endpoints.
func (h *Handler) mailFlagAction(w http.ResponseWriter, r *http.Request) (string, string, mailFlagStore, bool) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return "", "", nil, false
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid thread id")
		return "", "", nil, false
	}
	store := h.storesView().mailFlagStore
	ok = store != nil
	if !ok {
		writeDBUnavailable(w, r)
		return "", "", nil, false
	}
	return p.ID, id, store, true
}

// handleStarMailThread stars a thread, or unstars it with {"starred": false}.
func (h *Handler) handleStarMailThread(w http.ResponseWriter, r *http.Request) {
	profileID, threadID, store, ok := h.mailFlagAction(w, r)
	if !ok {
		return
	}
	body := struct {
		Starred *bool `json:"starred"`
	}{}
	if !decodeOptionalJSONBody(w, r, &body) {
		return
	}
	updated, err := store.SetEmailThreadStarred(r.Context(), profileID, threadID, body.Starred == nil || *body.Starred)
	writeThreadUpdate(w, r, updated, err)
}

// parseSnoozeUntil reads a snooze time: "" wakes the thread (nil); otherwise
// an RFC 3339 time in the future and at most maxMailSnooze away.
func parseSnoozeUntil(raw string, now time.Time) (*time.Time, string) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, ""
	}
	until, err := time.Parse(time.RFC3339, raw)
	if err != nil {
		return nil, "until must be an RFC 3339 time"
	}
	if !until.After(now) {
		return nil, "until must be in the future"
	}
	if until.After(now.Add(maxMailSnooze)) {
		return nil, "until must be within 366 days"
	}
	until = until.UTC()
	return &until, ""
}

// handleSnoozeMailThread hides a thread from the inbox until {"until"};
// {"until": ""} wakes it. Snoozing leaves read state alone.
func (h *Handler) handleSnoozeMailThread(w http.ResponseWriter, r *http.Request) {
	profileID, threadID, store, ok := h.mailFlagAction(w, r)
	if !ok {
		return
	}
	var body struct {
		Until *string `json:"until"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if body.Until == nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "until required")
		return
	}
	until, msg := parseSnoozeUntil(*body.Until, time.Now())
	if msg != "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", msg)
		return
	}
	updated, err := store.SetEmailThreadSnoozed(r.Context(), profileID, threadID, until)
	writeThreadUpdate(w, r, updated, err)
}

// handleUnreadMailThread marks the thread's newest inbound message unread.
func (h *Handler) handleUnreadMailThread(w http.ResponseWriter, r *http.Request) {
	profileID, threadID, store, ok := h.mailFlagAction(w, r)
	if !ok {
		return
	}
	found, updated, err := store.MarkEmailThreadUnread(r.Context(), profileID, threadID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update failed")
		return
	}
	if !found {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "thread not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"updated": updated})
}

// handlePurgeMailThread permanently deletes a thread that is in Trash.
func (h *Handler) handlePurgeMailThread(w http.ResponseWriter, r *http.Request) {
	profileID, threadID, store, ok := h.mailFlagAction(w, r)
	if !ok {
		return
	}
	purged, err := store.PurgeEmailThread(r.Context(), profileID, threadID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "delete failed")
		return
	}
	if !purged {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "thread not found in trash")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleBulkMailThreads applies one action to up to maxMailBulkIDs threads.
func (h *Handler) handleBulkMailThreads(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	var body struct {
		IDs    []string `json:"ids"`
		Action string   `json:"action"`
		Label  string   `json:"label"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if len(body.IDs) > maxMailBulkIDs {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "at most 200 threads at once")
		return
	}
	ids := make([]string, 0, len(body.IDs))
	seen := make(map[string]bool, len(body.IDs))
	for _, raw := range body.IDs {
		id := strings.ToLower(strings.TrimSpace(raw))
		if _, err := database.ParseUUID(id); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid thread id")
			return
		}
		if !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	action := strings.ToLower(strings.TrimSpace(body.Action))
	if !knownMailBulkAction(action) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "unknown action")
		return
	}
	label := ""
	if action == "label" {
		label = strings.ToLower(strings.TrimSpace(body.Label))
		if label != "" && !knownMailLabel(label) {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "unknown label")
			return
		}
	}
	store := h.storesView().mailFlagStore
	ok = store != nil
	if !ok {
		writeDBUnavailable(w, r)
		return
	}
	if len(ids) == 0 {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"updated": 0})
		return
	}
	updated, err := store.BulkUpdateEmailThreads(r.Context(), p.ID, ids, action, label)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"updated": updated})
}

// handleMailCounts returns thread counts per folder and inbox label.
func (h *Handler) handleMailCounts(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store := h.storesView().mailSummaryStore
	ok = store != nil
	if !ok {
		writeDBUnavailable(w, r)
		return
	}
	counts, err := store.CountMailFolders(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, counts)
}

// handleMailApplications summarizes mail per application, for ?ids= or all.
func (h *Handler) handleMailApplications(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	ids := []string{}
	seen := map[string]bool{}
	for _, raw := range strings.Split(r.URL.Query().Get("ids"), ",") {
		id := strings.ToLower(strings.TrimSpace(raw))
		if id == "" || seen[id] {
			continue
		}
		if _, err := database.ParseUUID(id); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid application id")
			return
		}
		seen[id] = true
		ids = append(ids, id)
	}
	if len(ids) > maxMailSummaryIDs {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "at most 500 applications at once")
		return
	}
	store := h.storesView().mailSummaryStore
	ok = store != nil
	if !ok {
		writeDBUnavailable(w, r)
		return
	}
	summaries, err := store.SummarizeApplicationMail(r.Context(), p.ID, ids)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"applications": summaries})
}

func (h *Handler) handleGetMailSignature(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store := h.storesView().mailSignatureStore
	ok = store != nil
	if !ok {
		writeDBUnavailable(w, r)
		return
	}
	sig, err := store.GetMailSignature(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"signature": sig})
}

// handlePutMailSignature saves the trimmed signature ("" clears it).
func (h *Handler) handlePutMailSignature(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	var body struct {
		Signature string `json:"signature"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	sig := strings.TrimSpace(body.Signature)
	if utf8.RuneCountInString(sig) > maxMailSignatureRunes {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "signature must be at most 1000 characters")
		return
	}
	store := h.storesView().mailSignatureStore
	ok = store != nil
	if !ok {
		writeDBUnavailable(w, r)
		return
	}
	saved, err := store.PutMailSignature(r.Context(), p.ID, sig)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"signature": saved})
}
