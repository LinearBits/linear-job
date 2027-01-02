//go:build integration

package jobs

import (
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestInterviewCalendarChangesFollowApplicationHistory(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	app := f.application("{}")
	var thread string
	var message int64
	if err := f.pool.QueryRow(f.ctx, `insert into jobs.jobtrace_email_threads(profile_id,subject)
		values($1,'Interview') returning id::text`, f.owner).Scan(&thread); err != nil {
		t.Fatal(err)
	}
	if err := f.pool.QueryRow(f.ctx, `insert into jobs.jobtrace_email_messages(profile_id,thread_id,direction)
		values($1,$2,'inbound') returning id`, f.owner, thread).Scan(&message); err != nil {
		t.Fatal(err)
	}
	event, err := f.repo.UpsertInterviewEvent(f.ctx, InterviewEventInput{
		ProfileID: f.owner, ApplicationID: app, ThreadID: thread, SourceMessageID: message,
	})
	if err != nil {
		t.Fatal(err)
	}
	slot := InterviewSchedule{
		StartsAt: time.Now().UTC().Add(24 * time.Hour).Truncate(time.Minute),
		Timezone: "America/Chicago", ExpectedUpdatedAt: event.UpdatedAt,
	}
	if foreign, err := f.repo.ScheduleInterviewEvent(f.ctx, event.ID, uuid.NewString(), slot); foreign != nil || err != nil {
		t.Fatalf("foreign schedule: %v, %v", foreign, err)
	}
	saved, err := f.repo.ScheduleInterviewEvent(f.ctx, event.ID, f.owner, slot)
	if err != nil || saved.Status != "scheduled" || !saved.StartsAt.Equal(slot.StartsAt) {
		t.Fatalf("schedule: %v, %v", saved, err)
	}
	slot.StartsAt = slot.StartsAt.Add(48 * time.Hour)
	if _, err := f.repo.ScheduleInterviewEvent(f.ctx, event.ID, f.owner, slot); !errors.Is(err, ErrInterviewChanged) {
		t.Fatalf("stale write: %v", err)
	}
	slot.ExpectedUpdatedAt = saved.UpdatedAt
	moved, err := f.repo.ScheduleInterviewEvent(f.ctx, event.ID, f.owner, slot)
	if err != nil || !moved.StartsAt.Equal(slot.StartsAt) || moved.EndsAt.Sub(*moved.StartsAt) != 30*time.Minute {
		t.Fatalf("reschedule: %v, %v", moved, err)
	}
	for range 2 {
		if _, err := f.repo.SetInterviewEventStatus(f.ctx, event.ID, f.owner, "completed"); err != nil {
			t.Fatal(err)
		}
	}
	history, err := f.repo.ListApplicationEvents(f.ctx, app, f.owner)
	if err != nil || len(history) != 3 {
		t.Fatalf("history: %v, %v", history, err)
	}
	for i, label := range []string{"Interview completed", "Interview rescheduled from", "Interview scheduled"} {
		if !strings.HasPrefix(history[i].Note, label) {
			t.Fatalf("milestone %d: %s", i, history[i].Note)
		}
	}
}

func TestDeliveredActionReminderLeavesTheStaleListPostgres(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	var thread, event string
	var message int64
	if err := f.pool.QueryRow(f.ctx, `insert into jobs.jobtrace_email_threads(profile_id,subject) values($1,'Interview') returning id::text`, f.owner).Scan(&thread); err != nil {
		t.Fatal(err)
	}
	if err := f.pool.QueryRow(f.ctx, `insert into jobs.jobtrace_email_messages(profile_id,thread_id,direction) values($1,$2,'inbound') returning id`, f.owner, thread).Scan(&message); err != nil {
		t.Fatal(err)
	}
	if err := f.pool.QueryRow(f.ctx, `insert into jobs.jobtrace_interview_events(profile_id,thread_id,source_message_id,status,created_at)
values($1,$2,$3,'action_required',now()-interval '2 days') returning id::text`, f.owner, thread, message).Scan(&event); err != nil {
		t.Fatal(err)
	}
	listed := func() bool {
		t.Helper()
		events, err := f.repo.ListStaleInterviewActions(f.ctx, time.Now().Add(-interviewActionFollowupAge))
		if err != nil {
			t.Fatal(err)
		}
		for _, e := range events {
			if e.ID == event {
				return true
			}
		}
		return false
	}
	lease, claimed, err := f.repo.AcquireInterviewReminder(f.ctx, event, interviewActionReminderKey)
	if err != nil || !claimed {
		t.Fatalf("claim = %v, %v", claimed, err)
	}
	if !listed() {
		t.Fatal("an undelivered reminder left the stale list")
	}
	if err := f.repo.CompleteInterviewReminder(f.ctx, event, interviewActionReminderKey, lease, true, false, ""); err != nil {
		t.Fatal(err)
	}
	if listed() {
		t.Fatal("a delivered reminder is listed on every pass")
	}
	if _, err := f.pool.Exec(f.ctx, `update jobs.jobtrace_interview_events
		set status='scheduled', starts_at=now()+interval '30 minutes', updated_at=now()-interval '2 days'
		where id=$1`, event); err != nil {
		t.Fatal(err)
	}
	checkHeld := func(key string, want bool) {
		t.Helper()
		found := false
		err := f.repo.visitUpcomingInterviews(f.ctx, time.Now().Add(time.Hour), func(row InterviewEvent, held []string) {
			if row.ID == event {
				found = true
				if slices.Contains(held, key) != want {
					t.Errorf("held reminders %v, want %s held=%t", held, key, want)
				}
			}
		})
		if err != nil || !found {
			t.Fatalf("scheduled event missing: %v", err)
		}
	}
	for _, key := range []string{"scheduled_1440", "scheduled_60"} {
		checkHeld(key, false)
		token, claimed, err := f.repo.AcquireInterviewReminder(f.ctx, event, key)
		if err != nil || !claimed {
			t.Fatalf("claim %s: %v, %v", key, claimed, err)
		}
		checkHeld(key, true)
		if key == "scheduled_60" {
			if err := f.repo.ReleaseInterviewReminder(f.ctx, event, key, token, "retry"); err != nil {
				t.Fatal(err)
			}
			checkHeld(key, false)
		} else if err := f.repo.CompleteInterviewReminder(f.ctx, event, key, token, true, false, ""); err != nil {
			t.Fatal(err)
		}
	}
	checkHeld("scheduled_1440", true)
}
