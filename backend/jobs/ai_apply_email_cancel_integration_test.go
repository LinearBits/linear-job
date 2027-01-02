//go:build integration

package jobs

import (
	"errors"
	"testing"
	"time"
)

// emailRun inserts an email run for the application; a running one is leased to
// the email pacer.
func (f *possibleSubmitFixture) emailRun(appID, status, holdReason string, queuedAgo time.Duration) string {
	f.t.Helper()
	var id string
	if err := f.pool.QueryRow(f.ctx, `
insert into jobs.jobtrace_ai_apply_runs(profile_id,application_id,channel,status,apply_url,ats_provider,site_key,runner_id,lease_expires_at,
  hold_reason,hold_until,queued_at)
values($1,$2,'email',$3::text,'mailto:jobs@employer.example','email','email:jobs@employer.example',
  case when $3::text = 'running' then $4 else '' end, case when $3::text = 'running' then now() + interval '5 minutes' end,
  $5::text, case when $5::text <> '' then now() + interval '1 hour' end, now() - make_interval(secs => $6))
returning id::text`, f.owner, appID, status, aiApplyEmailPacer, holdReason, queuedAgo.Seconds()).Scan(&id); err != nil {
		f.t.Fatal(err)
	}
	return id
}

func (f *possibleSubmitFixture) prepareEmail(appID, runID string) (EmailApplyPrepareResult, error) {
	return f.repo.PrepareEmailApply(f.ctx, EmailApplyPrepare{
		ApplicationID: appID, ProfileID: f.owner, RunID: runID,
		FromAddress: "ada@careers.example.com", ToAddress: "jobs@employer.example",
		Subject: "Application", BodyText: "Hello", JobTitle: "Backend Engineer", JobCompany: "Example",
	})
}

func (f *possibleSubmitFixture) emailDelivery(appID string) (state, lastError string) {
	f.t.Helper()
	if err := f.pool.QueryRow(f.ctx, `select state, last_error from jobs.jobtrace_email_apply_operations where application_id=$1::uuid`, appID).
		Scan(&state, &lastError); err != nil {
		f.t.Fatal(err)
	}
	return state, lastError
}

func TestCancelEmailRunStopsARetryingDelivery(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	f.credits(3)
	app := f.application(`{}`)
	run := f.emailRun(app, aiRunRunning, "", 0)
	prepared, err := f.prepareEmail(app, run)
	if err != nil || prepared.Disposition != EmailApplyReady {
		t.Fatalf("prepare = %+v %v", prepared, err)
	}
	if got, err := f.repo.CancelEmailAIApplyRun(f.ctx, f.owner, run, canceledByCandidate); !errors.Is(err, errEmailApplyDelivering) || got != nil {
		t.Fatalf("cancel while sending = %+v %v, want errEmailApplyDelivering", got, err)
	}
	if run := f.get(run); run.Status != aiRunRunning {
		t.Fatalf("a refused cancel changed the run to %s", run.Status)
	}

	if ok, err := f.repo.RescheduleEmailApply(f.ctx, *prepared.Operation, time.Now().Add(-time.Second), "mail provider unavailable"); err != nil || !ok {
		t.Fatalf("reschedule = %v %v", ok, err)
	}
	if _, err := f.repo.FinishAIApplyRun(f.ctx, f.owner, run, aiRunNeedsUser, "email-pending", "", false, []string{aiRunRunning}, aiApplyEmailPacer); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		got, err := f.repo.CancelEmailAIApplyRun(f.ctx, f.owner, run, canceledByCandidate)
		if err != nil || got == nil || got.Status != aiRunNeedsUser || got.Reason != "email-review" {
			t.Fatalf("cancel while retrying = %+v %v, want needs_user/email-review", got, err)
		}
	}
	if state, lastError := f.emailDelivery(app); state != "needs_review" || lastError != "canceled by you before delivery was confirmed" {
		t.Fatalf("delivery = %q %q, want needs_review", state, lastError)
	}
	if claimed, err := f.repo.ClaimEmailApply(f.ctx); err != nil || (claimed != nil && claimed.ID == prepared.Operation.ID) {
		t.Fatalf("the worker claimed a canceled delivery: %+v %v", claimed, err)
	}

	resolved, err := f.repo.ResolveEmailApply(f.ctx, EmailApplyResolutionInput{
		OperationID: prepared.Operation.ID, ActorID: f.owner, Resolution: EmailApplyConfirmedNotSent, Note: "It was not sent.",
	})
	if err != nil || resolved.ApplicationState != "saved" || resolved.Balance != 3 {
		t.Fatalf("resolution = %+v %v, want saved and the credit back", resolved, err)
	}
	if got, err := f.repo.CancelEmailAIApplyRun(f.ctx, f.owner, run, canceledByCandidate); err != nil || got != nil {
		t.Fatalf("cancel after the review = %+v %v, want nil", got, err)
	}
}

func TestCancelEmailRunAfterTheProviderAcceptedIt(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	f.credits(3)
	app := f.application(`{}`)
	run := f.emailRun(app, aiRunRunning, "", 0)
	prepared, err := f.prepareEmail(app, run)
	if err != nil || prepared.Operation == nil {
		t.Fatalf("prepare = %+v %v", prepared, err)
	}
	if ok, err := f.repo.MarkEmailApplySent(f.ctx, *prepared.Operation, "provider-1"); err != nil || !ok {
		t.Fatalf("mark sent = %v %v", ok, err)
	}
	if ok, err := f.repo.RescheduleEmailApply(f.ctx, *prepared.Operation, time.Now(), "mail record unavailable"); err != nil || !ok {
		t.Fatalf("reschedule = %v %v", ok, err)
	}
	if _, err := f.repo.CancelEmailAIApplyRun(f.ctx, f.owner, run, canceledByCandidate); !errors.Is(err, errEmailApplyDelivering) {
		t.Fatalf("cancel after the send = %v, want errEmailApplyDelivering", err)
	}
	if state, _ := f.emailDelivery(app); state != "sent" {
		t.Fatalf("delivery = %q, want sent", state)
	}
}

func TestCanceledEmailRunNeverStartsItsDelivery(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	f.credits(3)
	app := f.application(`{}`)
	run := f.emailRun(app, aiRunRunning, "", 0)
	got, err := f.repo.CancelEmailAIApplyRun(f.ctx, f.owner, run, canceledByCandidate)
	if err != nil || got == nil || got.Status != aiRunCanceled {
		t.Fatalf("cancel before delivery = %+v %v, want canceled", got, err)
	}
	if prepared, err := f.prepareEmail(app, run); !errors.Is(err, errEmailApplyRunStopped) || prepared.Operation != nil {
		t.Fatalf("prepare after the cancel = %+v %v, want errEmailApplyRunStopped", prepared, err)
	}
	if current, err := f.repo.GetApplication(f.ctx, app, f.owner); err != nil || current == nil || current.Status != "saved" {
		t.Fatalf("application = %+v %v, want saved", current, err)
	}
}

func TestQueuedRunsListInTheOrderTheyRun(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	f.credits(5)
	queue := func(age time.Duration) string {
		id := f.run(f.application(`{}`), aiRunQueued)
		if _, err := f.pool.Exec(f.ctx, `update jobs.jobtrace_ai_apply_runs set queued_at = now() - make_interval(secs => $2) where id = $1::uuid`, id, age.Seconds()); err != nil {
			t.Fatal(err)
		}
		return id
	}
	oldest, middle, newest := queue(3*time.Hour), queue(2*time.Hour), queue(time.Hour)
	waiting := f.run(f.application(`{}`), aiRunNeedsUser)
	check := func(step string, want ...string) {
		t.Helper()
		for name, list := range map[string]func(limit int) ([]AIApplyRun, error){
			"all":    func(limit int) ([]AIApplyRun, error) { return f.repo.ListAIApplyRuns(f.ctx, f.owner, limit) },
			"active": func(limit int) ([]AIApplyRun, error) { return f.repo.ListAIApplyActiveRuns(f.ctx, f.owner, limit) },
		} {
			// The short page must keep the runs that start first.
			for _, limit := range []int{len(want), 2} {
				runs, err := list(limit)
				if err != nil || len(runs) != limit {
					t.Fatalf("%s: %s runs = %d %v, want %d", step, name, len(runs), err, limit)
				}
				for i, run := range runs {
					if run.ID != want[i] {
						t.Fatalf("%s: %s run %d is %s, want %s", step, name, i, run.ID, want[i])
					}
				}
			}
		}
	}
	check("queued", waiting, oldest, middle, newest)
	if moved, err := f.repo.PrioritizeAIApplyRun(f.ctx, f.owner, newest); err != nil || moved == nil {
		t.Fatalf("prioritize = %+v %v", moved, err)
	}
	check("moved to the top", waiting, newest, oldest, middle)
	if claimed, err := f.repo.ClaimAIApplyRun(f.ctx, f.owner, "runner-1", time.Minute, 5); err != nil || claimed == nil || claimed.ID != newest {
		t.Fatalf("claimed = %+v %v, want the run at the top", claimed, err)
	}
}

func TestSettingsSaveReleasesEmailRunsItHeld(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	settings := defaultAIApplySettings()
	save := func(enabled bool, dailyLimit int) {
		t.Helper()
		settings.Enabled, settings.DailyLimit = enabled, dailyLimit
		if _, err := f.repo.UpsertAIApplySettings(f.ctx, f.owner, settings); err != nil {
			t.Fatal(err)
		}
	}
	for _, tc := range []struct {
		name         string
		from, to     bool
		limit, after int
		released     bool
	}{
		{"turned on", false, true, 0, 0, true},
		{"limit raised", true, true, 3, 10, true},
		{"limit removed", true, true, 3, 0, true},
		{"limit lowered", true, true, 10, 3, false},
		{"turned off", true, false, 3, 10, false},
		{"unrelated save", true, true, 3, 3, false},
	} {
		save(tc.from, tc.limit)
		paused := f.emailRun(f.application(`{}`), aiRunQueued, aiHoldModePaused, 0)
		limited := f.emailRun(f.application(`{}`), aiRunQueued, aiHoldPersonalDaily, 0)
		employer := f.emailRun(f.application(`{}`), aiRunQueued, aiHoldSiteDaily, 0)
		save(tc.to, tc.after)
		for id, want := range map[string]bool{paused: tc.released, limited: tc.released, employer: false} {
			run := f.get(id)
			if released := run.HoldReason == "" && run.HoldUntil == nil; released != want {
				t.Fatalf("%s: hold = %q until %v, released want %v", tc.name, run.HoldReason, run.HoldUntil, want)
			}
		}
	}
}

func TestAcceptedOfferHoldsRunsThatMayHaveReachedTheEmployer(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	f.credits(8)
	queued := f.run(f.application(`{}`), aiRunQueued)
	submitted := f.run(f.application(`{}`), aiRunRunning, "fill", "submit")
	waiting := f.emailRun(f.application(`{}`), aiRunQueued, "", 0)
	retryingApp, sendingApp := f.application(`{}`), f.application(`{}`)
	retrying, sending := f.emailRun(retryingApp, aiRunRunning, "", 0), f.emailRun(sendingApp, aiRunRunning, "", 0)
	prepared, err := f.prepareEmail(retryingApp, retrying)
	if err != nil || prepared.Operation == nil {
		t.Fatalf("prepare = %+v %v", prepared, err)
	}
	if ok, err := f.repo.RescheduleEmailApply(f.ctx, *prepared.Operation, time.Now().Add(-time.Second), "mail provider unavailable"); err != nil || !ok {
		t.Fatalf("reschedule = %v %v", ok, err)
	}
	if prepared, err := f.prepareEmail(sendingApp, sending); err != nil || prepared.Operation == nil {
		t.Fatalf("prepare = %+v %v", prepared, err)
	}

	n, err := f.repo.CancelOpenAIApplyRuns(f.ctx, f.owner, "Offer accepted")
	if err != nil || n != 2 {
		t.Fatalf("canceled = %d %v, want only the queued runs", n, err)
	}
	for id, want := range map[string][2]string{
		queued:    {aiRunCanceled, "Offer accepted"},
		waiting:   {aiRunCanceled, "Offer accepted"},
		submitted: {aiRunNeedsUser, "uncertain-submit"},
		retrying:  {aiRunNeedsUser, "email-review"},
		sending:   {aiRunRunning, ""},
	} {
		if run := f.get(id); run.Status != want[0] || run.Reason != want[1] {
			t.Fatalf("run = %s/%s, want %v", run.Status, run.Reason, want)
		}
	}
	if state, why := f.emailDelivery(retryingApp); state != "needs_review" || why != "Offer accepted before delivery was confirmed" {
		t.Fatalf("retrying delivery = %q (%q), want needs_review for the offer", state, why)
	}
}

func TestNewFollowUpDateEndsAnEarlierSnooze(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	app := f.application(`{}`)
	inDays := func(n int) *time.Time {
		at := time.Now().UTC().Truncate(time.Millisecond).AddDate(0, 0, n)
		return &at
	}
	update := func(upd ApplicationUpdate) *Application {
		t.Helper()
		got, err := f.repo.UpdateApplication(f.ctx, app, f.owner, upd)
		if err != nil || got == nil {
			t.Fatalf("update = %+v %v", got, err)
		}
		return got
	}
	first, snooze, next := inDays(5), inDays(3), inDays(1)
	var upd ApplicationUpdate
	upd.SetNextFollowUpAt, upd.NextFollowUpAt = true, first
	update(upd)
	upd = ApplicationUpdate{}
	upd.SetSnoozedUntil, upd.SnoozedUntil = true, snooze
	update(upd)
	upd = ApplicationUpdate{}
	upd.SetNextFollowUpAt, upd.NextFollowUpAt = true, first
	if got := update(upd); got.SnoozedUntil == nil {
		t.Fatal("the same date sent again ended the snooze")
	}
	upd.NextFollowUpAt = next
	if got := update(upd); got.SnoozedUntil != nil || got.NextFollowUpAt == nil || !got.NextFollowUpAt.Equal(*next) {
		t.Fatalf("after a new date: next=%v snoozed=%v", got.NextFollowUpAt, got.SnoozedUntil)
	}
}

func TestRepairCanceledRetryingEmailAppliesDryRunAndPreservesOtherStates(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	f.credits(8)

	// 1) Historical canceled email run whose delivery is still retrying (unleased).
	retryingApp := f.application(`{}`)
	retryingRun := f.emailRun(retryingApp, aiRunRunning, "", 0)
	prepRetry, err := f.prepareEmail(retryingApp, retryingRun)
	if err != nil || prepRetry.Operation == nil {
		t.Fatalf("prepare retrying = %+v %v", prepRetry, err)
	}
	if ok, err := f.repo.RescheduleEmailApply(f.ctx, *prepRetry.Operation, time.Now().Add(time.Minute), "mail temporary error"); err != nil || !ok {
		t.Fatalf("reschedule retrying = %v %v", ok, err)
	}
	if _, err := f.pool.Exec(f.ctx, `update jobs.jobtrace_ai_apply_runs set status='canceled', reason='canceled by candidate' where id=$1::uuid`, retryingRun); err != nil {
		t.Fatal(err)
	}

	// 2) Sent delivery whose run is canceled historically must remain 'sent'.
	sentApp := f.application(`{}`)
	sentRun := f.emailRun(sentApp, aiRunRunning, "", 0)
	prepSent, err := f.prepareEmail(sentApp, sentRun)
	if err != nil || prepSent.Operation == nil {
		t.Fatalf("prepare sent = %+v %v", prepSent, err)
	}
	if ok, err := f.repo.MarkEmailApplySent(f.ctx, *prepSent.Operation, "provider-123"); err != nil || !ok {
		t.Fatalf("mark sent = %v %v", ok, err)
	}
	if _, err := f.pool.Exec(f.ctx, `update jobs.jobtrace_ai_apply_runs set status='canceled' where id=$1::uuid`, sentRun); err != nil {
		t.Fatal(err)
	}

	// 3) Actively leased in-flight delivery must remain untouched.
	leasedApp := f.application(`{}`)
	leasedRun := f.emailRun(leasedApp, aiRunRunning, "", 0)
	if prepLeased, err := f.prepareEmail(leasedApp, leasedRun); err != nil || prepLeased.Operation == nil {
		t.Fatalf("prepare leased = %+v %v", prepLeased, err)
	}
	if _, err := f.pool.Exec(f.ctx, `update jobs.jobtrace_ai_apply_runs set status='canceled' where id=$1::uuid`, leasedRun); err != nil {
		t.Fatal(err)
	}

	// 4) Canceled before delivery was prepared has nothing to repair.
	neverPreparedApp := f.application(`{}`)
	_ = f.emailRun(neverPreparedApp, aiRunCanceled, "", 0)

	wouldRepair, err := f.repo.CountCanceledRetryingEmailApplies(f.ctx)
	if err != nil || wouldRepair != 1 {
		t.Fatalf("dry-run count = %d %v, want 1", wouldRepair, err)
	}
	repaired, err := f.repo.RepairCanceledRetryingEmailApplies(f.ctx)
	if err != nil || repaired != 1 {
		t.Fatalf("repaired = %d %v, want 1", repaired, err)
	}
	if got := f.get(retryingRun); got.Status != aiRunNeedsUser || got.Reason != "email-review" {
		t.Fatalf("repaired run = %s/%s, want needs_user/email-review", got.Status, got.Reason)
	}
	if state, _ := f.emailDelivery(retryingApp); state != "needs_review" {
		t.Fatalf("repaired delivery = %q, want needs_review", state)
	}
	if state, _ := f.emailDelivery(sentApp); state != "sent" {
		t.Fatalf("sent delivery = %q, want sent", state)
	}
	if state, _ := f.emailDelivery(leasedApp); state != "sending" {
		t.Fatalf("leased delivery = %q, want sending", state)
	}
	// Idempotent second dry-run reports 0 discrepancies.
	if remaining, err := f.repo.CountCanceledRetryingEmailApplies(f.ctx); err != nil || remaining != 0 {
		t.Fatalf("second dry-run = %d %v, want 0", remaining, err)
	}
}
