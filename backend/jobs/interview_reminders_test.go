package jobs

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/LinearBits/linear-job/notify"
)

type reminderCompletion struct {
	eventID          string
	reminderKey      string
	leaseToken       string
	inAppDelivered   bool
	emailDelivered   bool
	deliveryWarnings string
}

type reminderRelease struct {
	eventID     string
	reminderKey string
	leaseToken  string
	lastError   string
}

type reminderWorkerStore struct {
	Store
	upcoming          []InterviewEvent
	actions           []InterviewEvent
	notificationErr   error
	emailQueueErr     error
	emailQueued       bool
	emailParams       []notify.Params
	claimed           []string
	completed         []reminderCompletion
	released          []reminderRelease
	afterEmail        context.CancelFunc
	boundedCompletion bool
}

func (s *reminderWorkerStore) ListUpcomingInterviewEvents(context.Context, time.Time) ([]InterviewEvent, error) {
	return s.upcoming, nil
}

func (s *reminderWorkerStore) ListStaleInterviewActions(context.Context, time.Time) ([]InterviewEvent, error) {
	return s.actions, nil
}

func (s *reminderWorkerStore) ClaimInterviewReminder(ctx context.Context, eventID, reminderKey string) (bool, error) {
	_, claimed, err := s.AcquireInterviewReminder(ctx, eventID, reminderKey)
	return claimed, err
}

func (s *reminderWorkerStore) AcquireInterviewReminder(_ context.Context, eventID, reminderKey string) (string, bool, error) {
	s.claimed = append(s.claimed, eventID+":"+reminderKey)
	return "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", true, nil
}

func (s *reminderWorkerStore) CreateNotification(context.Context, string, string, string, string, *string, *string) (Notification, error) {
	if s.notificationErr != nil {
		return Notification{}, s.notificationErr
	}
	return Notification{}, nil
}

func (s *reminderWorkerStore) EnqueueNotificationEmail(_ context.Context, params notify.Params) (bool, error) {
	s.emailParams = append(s.emailParams, params)
	if s.afterEmail != nil {
		s.afterEmail()
	}
	return s.emailQueued, s.emailQueueErr
}

func (s *reminderWorkerStore) CompleteInterviewReminder(ctx context.Context, eventID, reminderKey, leaseToken string, inAppDelivered, emailDelivered bool, lastError string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	_, s.boundedCompletion = ctx.Deadline()
	s.completed = append(s.completed, reminderCompletion{
		eventID:          eventID,
		reminderKey:      reminderKey,
		leaseToken:       leaseToken,
		inAppDelivered:   inAppDelivered,
		emailDelivered:   emailDelivered,
		deliveryWarnings: lastError,
	})
	return nil
}

func (s *reminderWorkerStore) ReleaseInterviewReminder(_ context.Context, eventID, reminderKey, leaseToken, lastError string) error {
	s.released = append(s.released, reminderRelease{eventID: eventID, reminderKey: reminderKey, leaseToken: leaseToken, lastError: lastError})
	return nil
}

func TestInterviewReminderDue(t *testing.T) {
	start := time.Date(2026, 8, 1, 15, 0, 0, 0, time.UTC)
	event := InterviewEvent{
		StartsAt:  &start,
		UpdatedAt: start.Add(-72 * time.Hour),
	}
	if !interviewReminderDue(start.Add(-24*time.Hour), event, 1440) {
		t.Fatal("24-hour reminder should be due")
	}
	if interviewReminderDue(start.Add(-25*time.Hour), event, 1440) {
		t.Fatal("reminder fired early")
	}
	if interviewReminderDue(start.Add(time.Minute), event, 60) {
		t.Fatal("reminder fired after the interview started")
	}
}

func TestInterviewReminderSkipsLeadAlreadyElapsedWhenCreated(t *testing.T) {
	start := time.Date(2026, 8, 1, 15, 0, 0, 0, time.UTC)
	event := InterviewEvent{
		StartsAt:  &start,
		UpdatedAt: start.Add(-2 * time.Hour),
	}
	if interviewReminderDue(start.Add(-90*time.Minute), event, 1440) {
		t.Fatal("same-day slot must not emit an immediate 24-hour reminder")
	}
	if !interviewReminderDue(start.Add(-60*time.Minute), event, 60) {
		t.Fatal("same-day slot should still emit its one-hour reminder")
	}
}

func dueInterviewEvent(id string, now time.Time) InterviewEvent {
	start := now.Add(time.Hour)
	return InterviewEvent{
		ID:        id,
		ProfileID: testProfileID,
		Title:     "Staff engineer interview",
		StartsAt:  &start,
		UpdatedAt: now.Add(-2 * time.Hour),
	}
}

func TestInterviewReminderCompletesOnlyAfterCandidateDelivery(t *testing.T) {
	now := time.Date(2026, 8, 1, 14, 0, 0, 0, time.UTC)
	store := &reminderWorkerStore{upcoming: []InterviewEvent{dueInterviewEvent("event-1", now)}}
	h := &Handler{repo: store}

	h.runInterviewReminderPass(context.Background(), now, []int{60}, 60)

	if len(store.completed) != 1 {
		t.Fatalf("completed reminders = %d, want 1", len(store.completed))
	}
	got := store.completed[0]
	if !got.inAppDelivered || got.emailDelivered {
		t.Fatalf("delivery channels = in-app:%t email:%t, want in-app only", got.inAppDelivered, got.emailDelivered)
	}
	if got.deliveryWarnings != "" {
		t.Fatalf("delivery warnings = %q, want empty", got.deliveryWarnings)
	}
	if got.leaseToken != "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" {
		t.Fatalf("completion lease token = %q", got.leaseToken)
	}
	if len(store.released) != 0 {
		t.Fatalf("released reminders = %d, want 0", len(store.released))
	}
}

func TestInterviewReminderShutdownCompletesDelivery(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	now := time.Now()
	store := &reminderWorkerStore{
		upcoming:    []InterviewEvent{dueInterviewEvent("first", now), dueInterviewEvent("second", now)},
		afterEmail:  cancel,
		emailQueued: true,
	}
	h := &Handler{repo: store}
	h.runInterviewReminderPass(ctx, now, []int{60}, 60)
	if ctx.Err() == nil || !store.boundedCompletion || len(store.completed) != 1 || len(store.claimed) != 1 {
		t.Fatalf("claimed %v, completed %v", store.claimed, store.completed)
	}
}

func TestInterviewReminderReleasesClaimWhenEveryCandidateChannelFails(t *testing.T) {
	now := time.Date(2026, 8, 1, 14, 0, 0, 0, time.UTC)
	store := &reminderWorkerStore{
		upcoming:        []InterviewEvent{dueInterviewEvent("event-1", now)},
		notificationErr: errors.New("notification unavailable"),
	}
	h := &Handler{repo: store}

	h.runInterviewReminderPass(context.Background(), now, []int{60}, 60)

	if len(store.completed) != 0 {
		t.Fatalf("completed reminders = %d, want 0", len(store.completed))
	}
	if len(store.released) != 1 {
		t.Fatalf("released reminders = %d, want 1", len(store.released))
	}
	if !strings.Contains(store.released[0].lastError, "notification unavailable") {
		t.Fatalf("release error = %q", store.released[0].lastError)
	}
	if store.released[0].leaseToken != "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" {
		t.Fatalf("release lease token = %q", store.released[0].leaseToken)
	}
}

func TestInterviewReminderCompletesWhenEmailIsDurablyQueued(t *testing.T) {
	now := time.Date(2026, 8, 1, 14, 0, 0, 0, time.UTC)
	store := &reminderWorkerStore{
		upcoming:        []InterviewEvent{dueInterviewEvent("event-1", now)},
		notificationErr: errors.New("notification unavailable"),
		emailQueued:     true,
	}
	h := &Handler{repo: store}

	h.runInterviewReminderPass(context.Background(), now, []int{60}, 60)

	if len(store.completed) != 1 || len(store.released) != 0 {
		t.Fatalf("completed=%d released=%d, want durable completion", len(store.completed), len(store.released))
	}
	if len(store.emailParams) != 1 {
		t.Fatalf("queued emails = %d, want 1", len(store.emailParams))
	}
	params := store.emailParams[0]
	if params.Event != "interview" || params.DedupeKey != "interview-reminder:event-1:scheduled_60" {
		t.Fatalf("email params = %#v", params)
	}
	if store.completed[0].emailDelivered {
		t.Fatal("queued email must not be recorded as provider-delivered")
	}
}

func TestInterviewReminderPassProcessesRowsBeyondOneDatabasePage(t *testing.T) {
	now := time.Date(2026, 8, 1, 14, 0, 0, 0, time.UTC)
	upcoming := make([]InterviewEvent, interviewEventQueryPageSize+1)
	for i := range upcoming {
		upcoming[i] = dueInterviewEvent(fmt.Sprintf("event-%03d", i), now)
	}
	store := &reminderWorkerStore{upcoming: upcoming}
	h := &Handler{repo: store}

	h.runInterviewReminderPass(context.Background(), now, []int{60}, 60)

	if len(store.completed) != len(upcoming) {
		t.Fatalf("completed reminders = %d, want %d", len(store.completed), len(upcoming))
	}
	if got := store.completed[len(store.completed)-1].eventID; got != "event-500" {
		t.Fatalf("last completed event = %q, want event-500", got)
	}
}

func TestInterviewReminderNamesTheStartOnTheInterviewsOwnClock(t *testing.T) {
	// 23:30 in Chicago is already the next day in UTC.
	start := time.Date(2026, 11, 19, 5, 30, 0, 0, time.UTC)
	if got := interviewStartText(start, "America/Chicago"); got != "Wed, Nov 18, 2026 at 11:30 PM CST" {
		t.Fatalf("chicago start = %q", got)
	}
	if got := interviewStartText(start, ""); got != "Thu, Nov 19, 2026 at 5:30 AM UTC" {
		t.Fatalf("zoneless start = %q", got)
	}
	if got := interviewStartText(start, "Not/AZone"); !strings.HasSuffix(got, "UTC") {
		t.Fatalf("unknown zone should fall back to labelled UTC, got %q", got)
	}

	store := &reminderWorkerStore{emailQueued: true}
	h := &Handler{repo: store}
	event := InterviewEvent{
		ID: "11111111-1111-4111-8111-111111111111", ProfileID: "p", Title: "Final round",
		Status: "scheduled", StartsAt: &start, Timezone: "America/Chicago",
	}
	h.deliverInterviewReminder(context.Background(), event, "scheduled_60", false)
	if len(store.emailParams) != 1 || !strings.Contains(store.emailParams[0].Body, "Wed, Nov 18, 2026 at 11:30 PM CST") {
		t.Fatalf("reminder email body = %+v", store.emailParams)
	}
}

// Events do not record whether their mail was trusted, so a branded reminder
// email never carries the scheduling link; Interviews shows it in-app.
func TestInterviewReminderEmailNeverCarriesTheSchedulingLink(t *testing.T) {
	link := "https://calendly.com/someone/30min"
	start := time.Date(2026, 11, 19, 15, 0, 0, 0, time.UTC)
	for _, needsAction := range []bool{true, false} {
		store := &reminderWorkerStore{emailQueued: true}
		h := &Handler{repo: store}
		event := InterviewEvent{
			ID: "11111111-1111-4111-8111-111111111111", ProfileID: "p", Title: "Final round",
			Status: "action_required", ActionURL: link,
		}
		if !needsAction {
			event.Status, event.StartsAt = "scheduled", &start
		}
		h.deliverInterviewReminder(context.Background(), event, "action_24h", needsAction)
		if len(store.emailParams) != 1 {
			t.Fatalf("needsAction=%v: queued emails = %d, want 1", needsAction, len(store.emailParams))
		}
		if body := store.emailParams[0].Body; strings.Contains(body, link) || strings.Contains(body, "Scheduling link:") {
			t.Fatalf("needsAction=%v: reminder email carries the link: %q", needsAction, body)
		}
		if needsAction && !strings.Contains(store.emailParams[0].Body, "Open the scheduling link in Interviews.") {
			t.Fatalf("reminder email does not point to Interviews: %q", store.emailParams[0].Body)
		}
	}
}
