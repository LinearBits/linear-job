//go:build integration

package jobs

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

type possibleSubmitFixture struct {
	t     *testing.T
	ctx   context.Context
	pool  *pgxpool.Pool
	repo  *Repository
	owner string
}

func newPossibleSubmitFixture(t *testing.T) *possibleSubmitFixture {
	t.Helper()
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	f := &possibleSubmitFixture{t: t, ctx: context.Background(), pool: db.Pool(), repo: NewRepository(db), owner: uuid.NewString()}
	cleanApplyFixtureProfiles(t, f.pool, f.owner)
	if _, err := f.pool.Exec(f.ctx, `insert into identity.users(id,email) values($1,$2)`, f.owner, f.owner+"@example.test"); err != nil {
		t.Fatal(err)
	}
	return f
}

func (f *possibleSubmitFixture) application(capture string) string {
	f.t.Helper()
	var id string
	if err := f.pool.QueryRow(f.ctx, `insert into jobs.jobtrace_applications(profile_id,status,job_title,job_company,capture_payload)
values($1,'saved','Backend Engineer','Example',$2::jsonb) returning id::text`, f.owner, capture).Scan(&id); err != nil {
		f.t.Fatal(err)
	}
	return id
}

// run inserts a run for the application with the given steps; a running run
// holds a live lease for runner-1.
func (f *possibleSubmitFixture) run(appID, status string, steps ...string) string {
	f.t.Helper()
	var id string
	if err := f.pool.QueryRow(f.ctx, `
insert into jobs.jobtrace_ai_apply_runs(profile_id,application_id,status,apply_url,ats_provider,site_key,steps,runner_id,lease_expires_at,attempts)
select $1,$2,$3,'https://jobs.example.test/apply','generic','generic:jobs.example.test',
  coalesce((select jsonb_agg(jsonb_build_object('at', now(), 'step', s)) from unnest($4::text[]) s), '[]'::jsonb),
  case when $3 = 'running' then 'runner-1' else '' end,
  case when $3 = 'running' then now() + interval '5 minutes' end, 1
returning id::text`, f.owner, appID, status, steps).Scan(&id); err != nil {
		f.t.Fatal(err)
	}
	return id
}

func (f *possibleSubmitFixture) get(id string) *AIApplyRun {
	f.t.Helper()
	run, err := f.repo.GetAIApplyRun(f.ctx, f.owner, id)
	if err != nil || run == nil {
		f.t.Fatalf("run %s: %v", id, err)
	}
	return run
}

func TestFinishAfterPossibleSubmitWaitsForCandidateInSQL(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	active := []string{aiRunQueued, aiRunRunning, aiRunNeedsUser}
	for _, tc := range []struct {
		name, status, reason, runner string
		steps                        []string
		wantStatus, wantReason       string
	}{
		{name: "older runner times out after submit", status: aiRunFailed, reason: "timeout", runner: "runner-1",
			steps: []string{"fill", "submit"}, wantStatus: aiRunNeedsUser, wantReason: "uncertain-submit"},
		{name: "older runner cancels after confirm", status: aiRunCanceled, reason: "closed", runner: "runner-1",
			steps: []string{"submit", "confirm"}, wantStatus: aiRunNeedsUser, wantReason: "uncertain-submit"},
		{name: "candidate cancels after submit", status: aiRunCanceled, reason: "canceled by you",
			steps: []string{"fill", "submit"}, wantStatus: aiRunNeedsUser, wantReason: "uncertain-submit"},
		{name: "failure after a retry", status: aiRunFailed, reason: "timeout", runner: "runner-1",
			steps: []string{"submit", "retry", "fill"}, wantStatus: aiRunFailed, wantReason: "timeout"},
		{name: "failure before submit", status: aiRunFailed, reason: "no-form", runner: "runner-1",
			steps: []string{"open", "fill"}, wantStatus: aiRunFailed, wantReason: "no-form"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			id := f.run(f.application(`{}`), aiRunRunning, tc.steps...)
			got, err := f.repo.FinishAIApplyRun(f.ctx, f.owner, id, tc.status, tc.reason, "", false, active, tc.runner)
			if err != nil || got == nil {
				t.Fatalf("finish: %+v %v", got, err)
			}
			if got.Status != tc.wantStatus || got.Reason != tc.wantReason {
				t.Fatalf("finished %s/%s, want %s/%s", got.Status, got.Reason, tc.wantStatus, tc.wantReason)
			}
			if (got.Status == aiRunNeedsUser) != (got.FinishedAt == nil) {
				t.Fatalf("finished_at = %v for %s", got.FinishedAt, got.Status)
			}
		})
	}

	t.Run("candidate dismisses an uncertain run", func(t *testing.T) {
		id := f.run(f.application(`{}`), aiRunNeedsUser, "fill", "submit")
		got, err := f.repo.FinishAIApplyRun(f.ctx, f.owner, id, aiRunCanceled, "canceled by you", "", false, active, "")
		if err != nil || got == nil || got.Status != aiRunCanceled {
			t.Fatalf("cancel needs_user run: %+v %v", got, err)
		}
	})
}

func TestReserveRefusesPossiblePreviousSubmitUnlessConfirmed(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	appID := f.application(`{"applyUrl":"https://boards.greenhouse.io/acme/jobs/1"}`)
	earlier := f.run(appID, aiRunCanceled, "fill", "submit")
	in := AIApplyRunInput{ProfileID: f.owner, ApplicationID: appID, Channel: "browser", Status: aiRunQueued,
		ApplyURL: "https://jobs.example.test/apply", ATSProvider: "generic", SiteKey: "generic:jobs.example.test"}

	if possible, err := f.repo.AIApplyApplicationPossiblySubmitted(f.ctx, f.owner, appID); err != nil || !possible {
		t.Fatalf("possibly submitted = %v, %v", possible, err)
	}
	if applyURL, err := f.repo.AIApplyCaptureApplyURL(f.ctx, f.owner, appID); err != nil || applyURL != "https://boards.greenhouse.io/acme/jobs/1" {
		t.Fatalf("capture applyUrl = %q, %v", applyURL, err)
	}
	if _, created, err := f.repo.ReserveAIApplyRun(f.ctx, in, 5, 0); !errors.Is(err, errAIApplyPossibleSubmit) || created {
		t.Fatalf("reserve without confirmation: created=%v err=%v", created, err)
	}
	var reserved int
	if err := f.pool.QueryRow(f.ctx, `select count(*)::int from jobs.jobtrace_ai_apply_runs where application_id=$1`, appID).Scan(&reserved); err != nil || reserved != 1 {
		t.Fatalf("refused reservation left %d runs: %v", reserved, err)
	}

	in.ConfirmNotSubmitted = true
	run, created, err := f.repo.ReserveAIApplyRun(f.ctx, in, 5, 0)
	if err != nil || !created || run.Status != aiRunQueued {
		t.Fatalf("confirmed reserve: %+v created=%v err=%v", run, created, err)
	}
	old := f.get(earlier)
	if last := old.Steps[len(old.Steps)-1]; last.Step != "retry" || !strings.Contains(last.Detail, "not submitted") {
		t.Fatalf("earlier run steps = %+v, want the confirmation recorded", old.Steps)
	}
	if possible, err := f.repo.AIApplyApplicationPossiblySubmitted(f.ctx, f.owner, appID); err != nil || possible {
		t.Fatalf("after confirmation possibly submitted = %v, %v", possible, err)
	}
}

func TestCompleteAfterPossibleSubmitChargesOnce(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	if _, err := f.pool.Exec(f.ctx, `insert into jobs.jobtrace_apply_credits(profile_id,balance) values($1,3)`, f.owner); err != nil {
		t.Fatal(err)
	}
	balance := func() int {
		t.Helper()
		var n int
		if err := f.pool.QueryRow(f.ctx, `select balance from jobs.jobtrace_apply_credits where profile_id=$1`, f.owner).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	ledger := func(runID string) int {
		t.Helper()
		var n int
		if err := f.pool.QueryRow(f.ctx, `select count(*)::int from jobs.jobtrace_credit_ledger
where profile_id=$1 and reason='ai_apply' and ref_id=$2`, f.owner, runID).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}

	submitted := f.run(f.application(`{}`), aiRunNeedsUser, "fill", "submit")
	got, err := f.repo.CompleteAIApplyRun(f.ctx, f.owner, submitted)
	if err != nil || got == nil || got.Status != aiRunSubmitted || !got.CreditCharged {
		t.Fatalf("complete after submit: %+v %v", got, err)
	}
	if again, err := f.repo.CompleteAIApplyRun(f.ctx, f.owner, submitted); err != nil || again != nil {
		t.Fatalf("second completion: %+v %v", again, err)
	}
	if ledger(submitted) != 1 || balance() != 2 {
		t.Fatalf("ledger=%d balance=%d, want one charge", ledger(submitted), balance())
	}

	handoff := f.run(f.application(`{}`), aiRunNeedsUser, "fill", "captcha")
	got, err = f.repo.CompleteAIApplyRun(f.ctx, f.owner, handoff)
	if err != nil || got == nil || got.Status != aiRunSubmitted || got.CreditCharged {
		t.Fatalf("complete after a handoff: %+v %v", got, err)
	}
	if ledger(handoff) != 0 || balance() != 2 {
		t.Fatalf("a handoff the candidate finished spent a credit: ledger=%d balance=%d", ledger(handoff), balance())
	}
}

func TestManualCompletionReplacesOnlyTheExactRunAlert(t *testing.T) {
	for _, read := range []bool{true, false} {
		name := "unread"
		if read {
			name = "read"
		}
		t.Run(name, func(t *testing.T) {
			f := newPossibleSubmitFixture(t)
			appID := f.application("{}")
			previous := f.run(appID, aiRunFailed)
			runID := f.run(appID, aiRunNeedsUser)
			for _, id := range []string{previous, runID} {
				n, err := f.repo.CreateNotification(f.ctx, f.owner, "ai_apply", "AI Apply needs you: Backend Engineer",
					"ai-apply-run:"+id+"\nFinish this application.", nil, &appID)
				if err != nil {
					t.Fatal(err)
				}
				if id == runID && read {
					if _, err := f.repo.MarkNotificationRead(f.ctx, n.ID, f.owner); err != nil {
						t.Fatal(err)
					}
				}
			}
			if run, err := f.repo.CompleteAIApplyRun(f.ctx, f.owner, runID); err != nil || run == nil {
				t.Fatalf("completion: %v, %v", run, err)
			}
			if run, err := f.repo.CompleteAIApplyRun(f.ctx, f.owner, runID); err != nil || run != nil {
				t.Fatalf("duplicate completion: %v, %v", run, err)
			}
			page, err := f.repo.ListNotifications(f.ctx, f.owner, NotificationFilter{UpdatesOnly: true})
			if err != nil || len(page.Notifications) != 2 || page.UnreadUpdates != 2 {
				t.Fatalf("updates: %+v, %v", page, err)
			}
			applied, other := page.Notifications[0], page.Notifications[1]
			if applied.Title != "Applied: Backend Engineer" || applied.ReadAt != nil ||
				!strings.HasPrefix(applied.Body, "ai-apply-run:"+runID+"\n") ||
				!strings.HasPrefix(other.Body, "ai-apply-run:"+previous+"\n") {
				t.Fatalf("wrong run alerts: %+v", page.Notifications)
			}
		})
	}
}

func TestRetryClearsOnlyTheResolvedRunAlert(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	appID := f.application("{}")
	runID := f.run(appID, aiRunNeedsUser)
	_, err := f.repo.CreateNotification(f.ctx, f.owner, "ai_apply", "AI Apply needs you: Backend Engineer",
		"ai-apply-run:"+runID+"\nFinish this application.", nil, &appID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.repo.CreateNotification(f.ctx, f.owner, "ai_apply", "AI Apply needs you: Backend Engineer", "Finish this application.", nil, &appID); err != nil {
		t.Fatal(err)
	}
	run, err := f.repo.RequeueAIApplyRun(f.ctx, f.owner, runID, false)
	if err != nil || run == nil || run.Status != aiRunQueued {
		t.Fatalf("retry: %+v, %v", run, err)
	}
	page, err := f.repo.ListNotifications(f.ctx, f.owner, NotificationFilter{UpdatesOnly: true})
	if err != nil || len(page.Notifications) != 0 || page.UnreadUpdates != 0 {
		t.Fatalf("stale handoff after retry: %+v, %v", page, err)
	}
}

func TestLegacyManualCompletionShowsAppliedInInbox(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	appID := f.application("{}")
	runID := f.run(appID, aiRunSubmitted)
	if _, err := f.pool.Exec(f.ctx, `update jobs.jobtrace_ai_apply_runs set reason = 'finished by you' where id = $1`, runID); err != nil {
		t.Fatal(err)
	}
	n, err := f.repo.CreateNotification(f.ctx, f.owner, "ai_apply", "AI Apply needs you: Backend Engineer",
		"ai-apply-run:"+runID+"\nFinish this application.", nil, &appID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.repo.MarkNotificationRead(f.ctx, n.ID, f.owner); err != nil {
		t.Fatal(err)
	}
	page, err := f.repo.ListNotifications(f.ctx, f.owner, NotificationFilter{Search: "Applied:", UpdatesOnly: true})
	if err != nil || len(page.Notifications) != 1 || page.UnreadUpdates != 0 {
		t.Fatalf("updates: %+v, %v", page, err)
	}
	got := page.Notifications[0]
	if got.ID != n.ID || got.ReadAt == nil || got.Title != "Applied: Backend Engineer" ||
		!strings.HasPrefix(got.Body, "ai-apply-run:"+runID+"\n") || strings.Contains(got.Body, "Finish") {
		t.Fatalf("legacy alert: %+v", got)
	}
}

func TestDeleteApplicationClearsOnlyItsRunNotifications(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	deleted, retained := f.application("{}"), f.application("{}")
	failed := f.run(deleted, aiRunFailed)
	applied := f.run(retained, aiRunSubmitted)
	alert := func(title, runID string, appID *string) Notification {
		t.Helper()
		body := "Check AI Apply."
		if runID != "" {
			body = "ai-apply-run:" + runID + "\n" + body
		}
		n, err := f.repo.CreateNotification(f.ctx, f.owner, "ai_apply", title, body, nil, appID)
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	keep := alert("Applied: Engineer", applied, &retained)
	old := alert("AI Apply could not apply: Engineer", failed, &deleted)
	alert("AI Apply could not apply: Engineer", failed, &deleted)
	for _, n := range []Notification{keep, old} {
		if ok, err := f.repo.MarkNotificationRead(f.ctx, n.ID, f.owner); !ok || err != nil {
			t.Fatalf("mark read: %v, %v", ok, err)
		}
	}
	setup := alert("AI Apply is waiting", "", nil)
	if ok, err := f.repo.DeleteApplication(f.ctx, deleted, f.owner); !ok || err != nil {
		t.Fatalf("delete: %v, %v", ok, err)
	}
	var remaining int
	if err := f.pool.QueryRow(f.ctx, `select count(*) from jobs.jobtrace_notifications
		where profile_id=$1 and split_part(body, chr(10), 1)=$2`, f.owner, "ai-apply-run:"+failed).Scan(&remaining); err != nil || remaining != 0 {
		t.Fatalf("failed alerts after deletion: %d, %v", remaining, err)
	}
	// Reproduce the pre-fix foreign key behavior for read and unread alerts.
	orphan := alert("AI Apply could not apply: Engineer", failed, nil)
	if ok, err := f.repo.MarkNotificationRead(f.ctx, orphan.ID, f.owner); !ok || err != nil {
		t.Fatalf("mark orphan read: %v, %v", ok, err)
	}
	alert("AI Apply could not apply: Engineer", failed, nil)
	for _, updatesOnly := range []bool{false, true} {
		page, err := f.repo.ListNotifications(f.ctx, f.owner, NotificationFilter{UpdatesOnly: updatesOnly, Limit: 2})
		if err != nil || page.HasMore || page.Unread != 1 || page.UnreadUpdates != 1 || len(page.Notifications) != 2 {
			t.Fatalf("inbox: %+v, %v", page, err)
		}
		got := page.Notifications[1]
		if page.Notifications[0].ID != setup.ID || got.ID != keep.ID || got.ReadAt == nil ||
			!strings.HasPrefix(got.Body, "ai-apply-run:"+applied+"\n") {
			t.Fatalf("retained alerts: %+v", page.Notifications)
		}
	}
}

func TestLegacyHandoffLinksOnlyAnUnambiguousRun(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	appID := f.application("{}")
	runID := f.run(appID, aiRunFailed)
	const handoff = "AI Apply needs you: Backend Engineer"
	const expired = "AI Apply stopped waiting: Backend Engineer"
	if _, err := f.repo.CreateNotification(f.ctx, f.owner, "ai_apply", handoff, "Finish this application.", nil, &appID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(f.ctx, `update jobs.jobtrace_ai_apply_runs set reason = $2, finished_at = now() where id = $1`, runID, aiApplyNeedsUserExpiredReason); err != nil {
		t.Fatal(err)
	}
	if _, err := f.repo.CreateNotification(f.ctx, f.owner, "ai_apply", expired, "Retry from AI Apply.", nil, &appID); err != nil {
		t.Fatal(err)
	}
	page, err := f.repo.ListNotifications(f.ctx, f.owner, NotificationFilter{Search: "stopped waiting", UpdatesOnly: true})
	if err != nil || len(page.Notifications) != 2 || page.UnreadUpdates != 2 {
		t.Fatalf("expired alerts: %+v, %v", page, err)
	}
	for _, alert := range page.Notifications {
		if alert.Title != expired || !strings.HasPrefix(alert.Body, "ai-apply-run:"+runID+"\n") || strings.Contains(alert.Body, "Finish") {
			t.Fatalf("expired alert: %+v", alert)
		}
	}
	f.run(appID, aiRunQueued)
	page, err = f.repo.ListNotifications(f.ctx, f.owner, NotificationFilter{UpdatesOnly: true})
	if err != nil || len(page.Notifications) != 2 {
		t.Fatalf("multiple runs: %+v, %v", page, err)
	}
	for _, alert := range page.Notifications {
		if strings.Contains(alert.Body, "ai-apply-run:") {
			t.Fatalf("guessed a run: %+v", alert)
		}
	}
}

func TestBlockedRunAfterPossibleSubmitIsNotRequeued(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	hold := AIApplyHold{Reason: "rate-limited", Until: time.Now().Add(time.Hour)}
	submitted := f.run(f.application(`{}`), aiRunRunning, "fill", "submit")
	if got, err := f.repo.RequeueBlockedAIApplyRun(f.ctx, f.owner, submitted, "runner-1", hold); err != nil || got != nil {
		t.Fatalf("requeued a run that may have submitted: %+v %v", got, err)
	}
	clean := f.run(f.application(`{}`), aiRunRunning, "fill")
	if got, err := f.repo.RequeueBlockedAIApplyRun(f.ctx, f.owner, clean, "runner-1", hold); err != nil || got == nil || got.Status != aiRunQueued {
		t.Fatalf("blocked run before submit: %+v %v", got, err)
	}
}

func TestRetryRefusesWhileAnotherRunMayHaveSubmitted(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	if _, err := f.pool.Exec(f.ctx, `insert into jobs.jobtrace_apply_credits(profile_id,balance) values($1,3)`, f.owner); err != nil {
		t.Fatal(err)
	}
	appID := f.application(`{}`)
	earlier := f.run(appID, aiRunCanceled, "fill", "submit")
	later := f.run(appID, aiRunFailed, "fill")

	if run, err := f.repo.RequeueAIApplyRun(f.ctx, f.owner, later, false); !errors.Is(err, errAIApplyPossibleSubmit) || run != nil {
		t.Fatalf("retry without confirmation: %+v, %v", run, err)
	}
	if got := f.get(later); got.Status != aiRunFailed {
		t.Fatalf("refused retry moved the run to %s", got.Status)
	}

	run, err := f.repo.RequeueAIApplyRun(f.ctx, f.owner, later, true)
	if err != nil || run == nil || run.Status != aiRunQueued {
		t.Fatalf("confirmed retry: %+v, %v", run, err)
	}
	old := f.get(earlier)
	if last := old.Steps[len(old.Steps)-1]; last.Step != "retry" || !strings.Contains(last.Detail, "not submitted") {
		t.Fatalf("earlier run steps = %+v, want the confirmation recorded", old.Steps)
	}
}
