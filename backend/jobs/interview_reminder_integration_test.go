//go:build integration

package jobs

import (
	"testing"
	"time"
)

func TestDeliveredActionReminderLeavesTheStaleListPostgres(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	var thread, event string
	var message int64
	if err := f.pool.QueryRow(f.ctx, `insert into linear_job.jobtrace_email_threads(profile_id,subject) values($1,'Interview') returning id::text`, f.owner).Scan(&thread); err != nil {
		t.Fatal(err)
	}
	if err := f.pool.QueryRow(f.ctx, `insert into linear_job.jobtrace_email_messages(profile_id,thread_id,direction) values($1,$2,'inbound') returning id`, f.owner, thread).Scan(&message); err != nil {
		t.Fatal(err)
	}
	if err := f.pool.QueryRow(f.ctx, `insert into linear_job.jobtrace_interview_events(profile_id,thread_id,source_message_id,status,created_at)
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
}
