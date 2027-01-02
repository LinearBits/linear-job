package jobs

import (
	"context"
	"fmt"
	"log/slog"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/access"
	"github.com/LinearBits/linear-job/internal/applymail"
	"github.com/LinearBits/linear-job/internal/config"
	"github.com/LinearBits/linear-job/notify"
)

const (
	interviewReminderTick      = time.Minute
	interviewActionFollowupAge = 24 * time.Hour
	interviewActionReminderKey = "action_24h"
)

var defaultInterviewReminderLeads = []int{1440, 60}

type interviewReminderDeliveryStore interface {
	AcquireInterviewReminder(ctx context.Context, eventID, reminderKey string) (leaseToken string, claimed bool, err error)
	CompleteInterviewReminder(ctx context.Context, eventID, reminderKey, leaseToken string, inAppDelivered, emailDelivered bool, lastError string) error
	ReleaseInterviewReminder(ctx context.Context, eventID, reminderKey, leaseToken, lastError string) error
}

type interviewReminderDeliveryResult struct {
	inAppDelivered bool
	emailDelivered bool
	emailQueued    bool
	failures       []string
}

func (r interviewReminderDeliveryResult) delivered() bool {
	return r.inAppDelivered || r.emailDelivered || r.emailQueued
}

func (r interviewReminderDeliveryResult) failureText() string {
	if len(r.failures) == 0 {
		return "no candidate reminder channel succeeded"
	}
	return strings.Join(r.failures, "; ")
}

func (r interviewReminderDeliveryResult) auditText() string {
	return strings.Join(r.failures, "; ")
}

type notificationEmailEnqueuer interface {
	EnqueueNotificationEmail(context.Context, notify.Params) (bool, error)
}

func interviewReminderLeadsFromEnv() []int {
	raw := config.InterviewReminderMinutes()
	if raw == "" {
		return defaultInterviewReminderLeads
	}
	seen := map[int]bool{}
	out := make([]int, 0, len(defaultInterviewReminderLeads))
	for _, token := range strings.Split(raw, ",") {
		lead, err := strconv.Atoi(strings.TrimSpace(token))
		if err != nil || lead <= 0 || seen[lead] {
			continue
		}
		seen[lead] = true
		out = append(out, lead)
	}
	if len(out) == 0 {
		return defaultInterviewReminderLeads
	}
	return out
}

// RunInterviewReminderWorker delivers candidate-only reminders for detected
// employer interview requests. It is intentionally separate from Calendly's
// host/invitee notifier so no recruiter is ever emailed by this path. Passes
// are skipped while enabled is off.
func (h *Handler) RunInterviewReminderWorker(ctx context.Context, enabled access.Switch) {
	if h == nil || h.repo == nil {
		return
	}
	leads := interviewReminderLeadsFromEnv()
	maxLead := 0
	for _, lead := range leads {
		if lead > maxLead {
			maxLead = lead
		}
	}
	slog.InfoContext(ctx, "jobs: interview reminder worker started", "leads_min", leads)
	if enabled.On(ctx) {
		h.runInterviewReminderPass(ctx, time.Now().UTC(), leads, maxLead)
	}
	ticker := time.NewTicker(interviewReminderTick)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			slog.InfoContext(ctx, "jobs: interview reminder worker stopped")
			return
		case now := <-ticker.C:
			if enabled.On(ctx) {
				h.runInterviewReminderPass(ctx, now.UTC(), leads, maxLead)
			}
		}
	}
}

func (h *Handler) runInterviewReminderPass(ctx context.Context, now time.Time, leads []int, maxLead int) {
	deliveryStore := h.storesView().interviewReminderDeliveryStore
	ok := deliveryStore != nil
	if !ok {
		slog.ErrorContext(ctx, "jobs: interview reminder delivery ledger unavailable")
		return
	}
	horizon := now.Add(time.Duration(maxLead) * time.Minute)
	visit := func(event InterviewEvent, held []string) {
		for _, lead := range leads {
			if !interviewReminderDue(now, event, lead) {
				continue
			}
			key := fmt.Sprintf("scheduled_%d", lead)
			if !slices.Contains(held, key) {
				h.claimInterviewReminder(ctx, deliveryStore, event, key, false)
			}
		}
	}
	if err := h.visitInterviewReminders(ctx, deliveryStore, horizon, visit); err != nil {
		slog.WarnContext(ctx, "jobs: interview reminder query failed", "error", err)
	}
	if ctx.Err() != nil {
		return
	}

	actions, err := h.repo.ListStaleInterviewActions(ctx, now.Add(-interviewActionFollowupAge))
	if err != nil {
		slog.WarnContext(ctx, "jobs: interview action reminder query failed", "error", err)
		return
	}
	for _, event := range actions {
		h.claimInterviewReminder(ctx, deliveryStore, event, interviewActionReminderKey, true)
	}
}

func (h *Handler) visitInterviewReminders(
	ctx context.Context, store interviewReminderDeliveryStore, horizon time.Time, visit func(InterviewEvent, []string),
) error {
	if pages, ok := store.(interface {
		visitUpcomingInterviews(context.Context, time.Time, func(InterviewEvent, []string)) error
	}); ok {
		return pages.visitUpcomingInterviews(ctx, horizon, visit)
	}
	upcoming, err := h.repo.ListUpcomingInterviewEvents(ctx, horizon)
	if err != nil {
		return err
	}
	for _, event := range upcoming {
		visit(event, nil)
	}
	return nil
}

func (h *Handler) claimInterviewReminder(
	ctx context.Context, store interviewReminderDeliveryStore, event InterviewEvent, key string, needsAction bool,
) {
	if ctx.Err() != nil {
		return
	}
	token, claimed, err := store.AcquireInterviewReminder(ctx, event.ID, key)
	if err != nil {
		slog.WarnContext(ctx, "jobs: interview reminder claim failed", "event", event.ID, "error", err)
		return
	}
	if claimed {
		h.finishInterviewReminder(ctx, store, event, key, token, needsAction)
	}
}

func interviewReminderDue(now time.Time, event InterviewEvent, lead int) bool {
	if event.StartsAt == nil || lead <= 0 || !now.Before(*event.StartsAt) {
		return false
	}
	fireAt := event.StartsAt.Add(-time.Duration(lead) * time.Minute)
	if fireAt.Before(event.UpdatedAt) {
		return false
	}
	return !now.Before(fireAt)
}

func (h *Handler) finishInterviewReminder(ctx context.Context, store interviewReminderDeliveryStore, event InterviewEvent, reminderKey, leaseToken string, needsAction bool) {
	result := h.deliverInterviewReminder(ctx, event, reminderKey, needsAction)
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if result.delivered() {
		var cerr error
		if queuedStore, ok := store.(interface {
			CompleteInterviewReminderDelivery(ctx context.Context, eventID, reminderKey, leaseToken string, inAppDelivered, emailDelivered, emailQueued bool, lastError string) error
		}); ok {
			cerr = queuedStore.CompleteInterviewReminderDelivery(
				ctx, event.ID, reminderKey, leaseToken, result.inAppDelivered, result.emailDelivered, result.emailQueued, result.auditText(),
			)
		} else {
			cerr = store.CompleteInterviewReminder(
				ctx, event.ID, reminderKey, leaseToken, result.inAppDelivered, result.emailDelivered, result.auditText(),
			)
		}
		if cerr != nil {
			slog.WarnContext(ctx, "jobs: interview reminder completion failed", "event", event.ID, "error", cerr)
		}
		return
	}
	if err := store.ReleaseInterviewReminder(ctx, event.ID, reminderKey, leaseToken, result.failureText()); err != nil {
		slog.WarnContext(ctx, "jobs: interview reminder release failed", "event", event.ID, "error", err)
	}
}

func (h *Handler) deliverInterviewReminder(ctx context.Context, event InterviewEvent, reminderKey string, needsAction bool) interviewReminderDeliveryResult {
	result := interviewReminderDeliveryResult{}
	jobID, applicationID := optionalEventRefs(event)
	title := "Upcoming interview: " + event.Title
	body := "interview-event:" + event.ID + "\n"
	if needsAction {
		title = "Interview request needs your response"
		body += "Choose or confirm a time for " + event.Title + "."
		if event.ActionURL != "" {
			body += " Open the scheduling link in Interviews."
		}
	} else if event.StartsAt != nil {
		body += event.Title + " starts " + interviewStartText(*event.StartsAt, event.Timezone) + "."
	}
	if _, err := h.repo.CreateNotification(ctx, event.ProfileID, "interview_reminder", title, body, jobID, applicationID); err != nil {
		result.failures = append(result.failures, "in-app: "+err.Error())
		slog.WarnContext(ctx, "jobs: interview in-app reminder failed", "event", event.ID, "error", err)
	} else {
		result.inAppDelivered = true
	}

	enqueuer := h.storesView().notificationEmailEnqueuer
	ok := enqueuer != nil
	if !ok {
		return result
	}
	// The scheduling link came from inbound mail and events do not record
	// whether it was trusted, so a branded email never carries it: Interviews
	// shows it in-app.
	plain := strings.TrimPrefix(body, "interview-event:"+event.ID+"\n")
	// The notification worker appends the link to /jobs/pipeline/interviews
	// and the email-preferences link (notify.WithLinks, event "interview").
	queued, err := enqueuer.EnqueueNotificationEmail(ctx, notify.Params{
		ProfileID: event.ProfileID,
		Workspace: notify.WorkspaceCandidate,
		Event:     "interview",
		DedupeKey: "interview-reminder:" + event.ID + ":" + reminderKey,
		Subject:   title,
		Body:      plain,
	})
	if err != nil {
		result.failures = append(result.failures, "email queue: "+err.Error())
		slog.WarnContext(ctx, "jobs: interview email reminder enqueue failed", "event", event.ID, "error", err)
	} else {
		result.emailQueued = queued
	}
	return result
}

// interviewStartText names an interview's start on the clock it was arranged
// in ("Wed, Nov 18, 2026 at 11:30 PM CST") when the event carries a known IANA
// zone, else in UTC, said as such. A bare UTC stamp put a late-evening
// interview on the next day for anyone west of Greenwich.
func interviewStartText(start time.Time, zone string) string {
	return applymail.InterviewStartText(start, zone)
}

func optionalEventRefs(event InterviewEvent) (jobID, applicationID *string) {
	if event.JobID != "" {
		jobID = &event.JobID
	}
	if event.ApplicationID != "" {
		applicationID = &event.ApplicationID
	}
	return jobID, applicationID
}
