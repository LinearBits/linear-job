package employer

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/telemetry"

	"github.com/LinearBits/linear-job/internal/applymail"
)

func (h *Handler) handleListThreads(w http.ResponseWriter, r *http.Request) {
	_, _, ok := h.access(w, r, accessApplicants, true)
	if !ok {
		return
	}
	query, err := normalizeMessageThreadSearch(r.URL.Query().Get("q"))
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "search query is too long")
		return
	}
	unreadOnly, err := parseOptionalBool(r.URL.Query().Get("unreadOnly"))
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid unreadOnly")
		return
	}
	limit, offset := pagination(r)
	page, err := h.repo.ListMessageThreads(
		r.Context(), r.PathValue("orgId"), query, unreadOnly, limit, offset,
	)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	httputil.WriteJSON(w, http.StatusOK, page)
}

func (h *Handler) handleListMessages(w http.ResponseWriter, r *http.Request) {
	_, _, ok := h.access(w, r, accessApplicants, true)
	if !ok {
		return
	}
	if !requireUUID(w, r, r.PathValue("threadId"), "message thread not found") {
		return
	}
	messages, err := h.repo.ListMessages(r.Context(), r.PathValue("orgId"), r.PathValue("threadId"))
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	thread, err := h.repo.GetMessageThread(
		r.Context(), r.PathValue("orgId"), r.PathValue("threadId"),
	)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"thread": thread, "messages": messages,
	})
}

func (h *Handler) handleReply(w http.ResponseWriter, r *http.Request) {
	p, _, ok := h.access(w, r, accessApplicants, true)
	if !ok {
		return
	}
	if !requireUUID(w, r, r.PathValue("threadId"), "message thread not found") {
		return
	}
	var body struct {
		Body           string `json:"body"`
		IdempotencyKey string `json:"idempotencyKey"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	body.Body = strings.TrimSpace(body.Body)
	body.IdempotencyKey = strings.TrimSpace(body.IdempotencyKey)
	if body.IdempotencyKey == "" {
		body.IdempotencyKey = strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	}
	if body.Body == "" || utf8.RuneCountInString(body.Body) > 20000 ||
		body.IdempotencyKey == "" || len(body.IdempotencyKey) > 200 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "valid message and idempotency key required")
		return
	}
	if applymail.HasUnresolvedTemplateFields(body.Body) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", applymail.UnfinishedTemplateMessage(body.Body))
		return
	}
	target, created, err := h.repo.CreateReply(
		r.Context(), r.PathValue("orgId"), r.PathValue("threadId"), p.ID,
		body.Body, body.IdempotencyKey,
	)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	channel := "email"
	outcome := "queued"
	if target.Message.DeliveryStatus == "received" {
		channel = "in_app"
		outcome = "in_app_only"
	}
	if created {
		telemetry.Event(
			r.Context(), "notification.delivery",
			"outcome", outcome,
			"workspace", "candidate",
			"eventType", "reply",
			"channel", channel,
		)
	}
	status := http.StatusCreated
	if !created {
		status = http.StatusOK
	}
	httputil.WriteJSON(w, status, map[string]any{"message": target.Message, "created": created})
}

func (h *Handler) handleListCandidateMessageThreads(w http.ResponseWriter, r *http.Request) {
	p, ok := h.signedIn(w, r)
	if !ok {
		return
	}
	query := strings.TrimSpace(r.URL.Query().Get("q"))
	if utf8.RuneCountInString(query) > 200 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "search query is too long")
		return
	}
	limit, offset := pagination(r)
	page, err := h.repo.ListCandidateMessageThreads(r.Context(), p.ID, query, limit, offset)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	httputil.WriteJSON(w, http.StatusOK, page)
}

func (h *Handler) handleGetCandidateMessageThread(w http.ResponseWriter, r *http.Request) {
	p, ok := h.signedIn(w, r)
	if !ok {
		return
	}
	threadID := strings.TrimSpace(r.PathValue("threadId"))
	if !validUUID(threadID) {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "message thread not found")
		return
	}
	thread, err := h.repo.GetCandidateMessageThread(r.Context(), p.ID, threadID)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"thread": thread})
}

func (h *Handler) handleReadCandidateMessageThread(w http.ResponseWriter, r *http.Request) {
	p, ok := h.signedIn(w, r)
	if !ok {
		return
	}
	threadID := strings.TrimSpace(r.PathValue("threadId"))
	if !validUUID(threadID) {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "message thread not found")
		return
	}
	updated, err := h.repo.MarkCandidateMessageThreadRead(r.Context(), p.ID, threadID)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"updated": updated})
}

func (h *Handler) handleCandidateReply(w http.ResponseWriter, r *http.Request) {
	p, ok := h.signedIn(w, r)
	if !ok {
		return
	}
	applicationID := strings.TrimSpace(r.PathValue("applicationId"))
	if !validUUID(applicationID) {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "application not found")
		return
	}
	var input struct {
		Body           string `json:"body"`
		IdempotencyKey string `json:"idempotencyKey"`
	}
	if !decodeJSON(w, r, &input) {
		return
	}
	input.Body = strings.TrimSpace(input.Body)
	input.IdempotencyKey = strings.TrimSpace(input.IdempotencyKey)
	if input.IdempotencyKey == "" {
		input.IdempotencyKey = strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	}
	if input.Body == "" || utf8.RuneCountInString(input.Body) > 20000 ||
		input.IdempotencyKey == "" || len(input.IdempotencyKey) > 200 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "valid message and idempotency key required")
		return
	}
	if applymail.HasUnresolvedTemplateFields(input.Body) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", applymail.UnfinishedTemplateMessage(input.Body))
		return
	}
	result, err := h.repo.CreateCandidateReply(
		r.Context(), p.ID, applicationID, input.Body, input.IdempotencyKey,
	)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	status := http.StatusCreated
	if !result.Created {
		status = http.StatusOK
	}
	telemetry.Event(
		r.Context(), "application.message.candidate_reply",
		"outcome", "success",
		"profileId", p.ID,
		"applicationId", applicationID,
		"messageId", result.Message.ID,
		"created", result.Created,
	)
	httputil.WriteJSON(w, status, result)
}

func (h *Handler) handleCandidatePreferences(w http.ResponseWriter, r *http.Request) {
	p, ok := h.signedIn(w, r)
	if !ok {
		return
	}
	h.preferences(w, r, p.ID, "", "candidate")
}

func (h *Handler) handleEmployerPreferences(w http.ResponseWriter, r *http.Request) {
	p, _, ok := h.access(w, r, accessMember, false)
	if !ok {
		return
	}
	h.preferences(w, r, p.ID, r.PathValue("orgId"), "employer")
}

func (h *Handler) preferences(w http.ResponseWriter, r *http.Request, profileID, organizationID, workspace string) {
	if r.Method == http.MethodGet {
		preferences, err := h.repo.ListPreferences(r.Context(), profileID, organizationID, workspace)
		if err != nil {
			writeRepositoryError(w, r, err)
			return
		}
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"preferences": preferences})
		return
	}
	var body struct {
		Preferences []NotificationPreference `json:"preferences"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if len(body.Preferences) == 0 || len(body.Preferences) > 50 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "preferences required")
		return
	}
	seen := make(map[string]bool, len(body.Preferences))
	for i := range body.Preferences {
		body.Preferences[i] = normalizePreference(body.Preferences[i])
		if !validPreference(body.Preferences[i]) {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid notification preference")
			return
		}
		key := body.Preferences[i].Event + "\x00" + body.Preferences[i].Channel
		if seen[key] {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "duplicate notification preference")
			return
		}
		seen[key] = true
		if !knownPreferenceEvent(workspace, body.Preferences[i].Event) {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "unknown notification event: "+body.Preferences[i].Event)
			return
		}
		if !notificationPreferenceProviderAvailable(body.Preferences[i]) {
			httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "browser push provider unavailable")
			return
		}
	}
	preferences, err := h.repo.PutPreferences(r.Context(), profileID, organizationID, workspace, body.Preferences)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	telemetry.Event(
		r.Context(), "notification.preferences.updated",
		"outcome", "success",
		"workspace", workspace,
		"profileId", profileID,
		"organizationId", organizationID,
		"count", len(preferences),
	)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"preferences": preferences})
}

const (
	maxNotificationStreamsPerProfile = 4
	notificationStreamMaxLifetime    = 30 * time.Minute
	notificationStreamPollMin        = 2 * time.Second
	notificationStreamPollMax        = 15 * time.Second
)

func (h *Handler) acquireNotificationStream(profileID string) (release func(), ok bool) {
	h.streamMu.Lock()
	defer h.streamMu.Unlock()
	if h.activeStreams == nil {
		h.activeStreams = make(map[string]int)
	}
	if h.activeStreams[profileID] >= maxNotificationStreamsPerProfile {
		return nil, false
	}
	h.activeStreams[profileID]++
	released := false
	return func() {
		h.streamMu.Lock()
		defer h.streamMu.Unlock()
		if released {
			return
		}
		released = true
		if h.activeStreams[profileID] <= 1 {
			delete(h.activeStreams, profileID)
		} else {
			h.activeStreams[profileID]--
		}
	}, true
}

func nextNotificationPollInterval(current time.Duration, delivered int) time.Duration {
	if delivered > 0 || current <= 0 {
		return notificationStreamPollMin
	}
	next := current * 2
	if next > notificationStreamPollMax {
		return notificationStreamPollMax
	}
	return next
}

func (h *Handler) handleNotificationStream(w http.ResponseWriter, r *http.Request) {
	p, ok := h.signedIn(w, r)
	if !ok {
		return
	}
	organizationID := strings.TrimSpace(r.URL.Query().Get("organizationId"))
	if organizationID != "" {
		if !requireUUID(w, r, organizationID, "organization not found") {
			return
		}
		a, err := h.repo.GetAccess(r.Context(), organizationID, p.ID)
		if errors.Is(err, ErrNotFound) {
			telemetry.Event(
				r.Context(), "authorization.denied",
				"outcome", "failure",
				"workspace", "employer",
				"reason", "organization_not_found",
				"organizationId", organizationID,
				"profileId", p.ID,
			)
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "organization not found")
			return
		}
		if err != nil {
			writeRepositoryError(w, r, err)
			return
		}
		if !a.CanWorkWithApplicants() {
			telemetry.Event(
				r.Context(), "authorization.denied",
				"outcome", "failure",
				"workspace", "employer",
				"reason", "insufficient_role",
				"organizationId", organizationID,
				"profileId", p.ID,
				"surface", "notification_stream",
			)
			httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", "insufficient organization role")
			return
		}
		if !a.Verified() {
			httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", "verified organization required")
			return
		}
	}
	releaseStream, acquired := h.acquireNotificationStream(p.ID)
	if !acquired {
		w.Header().Set("Retry-After", "10")
		httputil.WriteErrForRequest(w, r, http.StatusTooManyRequests, "", "too many concurrent notification streams")
		return
	}
	defer releaseStream()

	candidatePreferences, err := h.repo.ListPreferences(r.Context(), p.ID, "", "candidate")
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	var employerPreferences []NotificationPreference
	if organizationID != "" {
		employerPreferences, err = h.repo.ListPreferences(r.Context(), p.ID, organizationID, "employer")
		if err != nil {
			writeRepositoryError(w, r, err)
			return
		}
	}
	cursor := notificationCursor{
		candidateAfter: parsePositiveInt64(r.URL.Query().Get("candidateAfter")),
		employerAfter:  parsePositiveInt64(r.URL.Query().Get("employerAfter")),
	}
	if cursor.candidateAfter == 0 || (organizationID != "" && cursor.employerAfter == 0) {
		candidateStart, employerStart, err := h.repo.NotificationReplayStart(r.Context(), p.ID, organizationID)
		if err != nil {
			writeRepositoryError(w, r, err)
			return
		}
		if cursor.candidateAfter == 0 {
			cursor.candidateAfter = candidateStart
		}
		if cursor.employerAfter == 0 {
			cursor.employerAfter = employerStart
		}
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	controller := http.NewResponseController(w)
	_, _ = fmt.Fprint(w, "retry: 3000\n\n")
	_ = controller.Flush()

	pollDelay := notificationStreamPollMin
	poll := time.NewTimer(pollDelay)
	keepalive := time.NewTicker(15 * time.Second)
	lifetime := time.NewTimer(notificationStreamMaxLifetime)
	defer poll.Stop()
	defer keepalive.Stop()
	defer lifetime.Stop()

	send := func() (bool, int) {
		if h.auth != nil {
			cur, code, _ := h.auth.ProfileFromRequest(r.Context(), r)
			if code != 0 || cur == nil || cur.IsAnonymous || cur.ID != p.ID || strings.EqualFold(cur.AccountStatus, "suspended") {
				return false, 0
			}
		}
		if organizationID != "" {
			access, err := h.repo.GetAccess(r.Context(), organizationID, p.ID)
			if err != nil || !access.CanWorkWithApplicants() || !access.Verified() {
				return false, 0
			}
		}
		events, nextCandidate, nextEmployer, err := h.repo.ListNotificationEvents(
			r.Context(), p.ID, organizationID, cursor.candidateAfter, cursor.employerAfter,
		)
		if err != nil {
			return false, 0
		}
		delivered := 0
		ready, deferred := cursor.take(events, nextCandidate, nextEmployer, func(event NotificationEvent) notificationDisposition {
			preferences := candidatePreferences
			if event.Scope == "employer" {
				preferences = employerPreferences
			}
			return notificationDispositionAt(preferences, notificationPreferenceEvent(event.Scope, event.Kind), "in_app", h.now())
		})
		for _, event := range ready {
			body, err := json.Marshal(event)
			if err != nil {
				continue
			}
			_, _ = fmt.Fprintf(w, "event: notification\ndata: %s\n\n", body)
			delivered++
		}
		if delivered > 0 {
			workspace := "candidate"
			if organizationID != "" {
				workspace = "employer"
			}
			telemetry.Event(
				r.Context(), "notification.delivery",
				"outcome", "success",
				"workspace", workspace,
				"channel", "in_app",
				"count", delivered,
			)
		}
		if deferred > 0 {
			telemetry.Event(
				r.Context(), "notification.delivery",
				"outcome", "deferred",
				"channel", "in_app",
				"reason", "quiet_hours",
				"count", deferred,
			)
		}
		return controller.Flush() == nil, delivered
	}
	okSend, delivered := send()
	if !okSend {
		return
	}
	pollDelay = nextNotificationPollInterval(pollDelay, delivered)
	if !poll.Stop() {
		select {
		case <-poll.C:
		default:
		}
	}
	poll.Reset(pollDelay)

	for {
		select {
		case <-r.Context().Done():
			return
		case <-lifetime.C:
			return
		case <-poll.C:
			okSend, delivered = send()
			if !okSend {
				return
			}
			pollDelay = nextNotificationPollInterval(pollDelay, delivered)
			poll.Reset(pollDelay)
		case <-keepalive.C:
			_, _ = fmt.Fprint(w, ": keepalive\n\n")
			if controller.Flush() != nil {
				return
			}
		}
	}
}
