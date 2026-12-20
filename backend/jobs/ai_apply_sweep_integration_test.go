//go:build integration

package jobs

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
)

// exec runs fixture SQL.
func (f *possibleSubmitFixture) exec(sql string, args ...any) {
	f.t.Helper()
	if _, err := f.pool.Exec(f.ctx, sql, args...); err != nil {
		f.t.Fatal(err)
	}
}

// other is a second profile on the same database.
func (f *possibleSubmitFixture) other() *possibleSubmitFixture {
	f.t.Helper()
	o := *f
	o.owner = uuid.NewString()
	cleanApplyFixtureProfiles(f.t, f.pool, o.owner)
	f.exec(`insert into public.profiles(id,email) values($1,$2)`, o.owner, o.owner+"@example.test")
	return &o
}

func (f *possibleSubmitFixture) credits(n int) {
	f.t.Helper()
	f.exec(`insert into linear_job.jobtrace_apply_credits(profile_id,balance) values($1,$2)
on conflict (profile_id) do update set balance = excluded.balance`, f.owner, n)
}

func (f *possibleSubmitFixture) charges(runID string) (ledger, balance int) {
	f.t.Helper()
	if err := f.pool.QueryRow(f.ctx, `select
  (select count(*)::int from linear_job.jobtrace_credit_ledger where profile_id=$1 and reason='ai_apply' and ref_id=$2),
  coalesce((select balance from linear_job.jobtrace_apply_credits where profile_id=$1), 0)`, f.owner, runID).Scan(&ledger, &balance); err != nil {
		f.t.Fatal(err)
	}
	return ledger, balance
}

func (f *possibleSubmitFixture) lapse(runID string, attempts int) {
	f.t.Helper()
	f.exec(`update linear_job.jobtrace_ai_apply_runs set lease_expires_at = now() - interval '1 minute', attempts = $2 where id = $1`, runID, attempts)
}

func sweptByID(runs []aiApplySweptRun) map[string]aiApplySweptRun {
	out := map[string]aiApplySweptRun{}
	for _, run := range runs {
		out[run.RunID] = run
	}
	return out
}

func TestSweepReleasesLapsedLeasesForEveryProfile(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	g := f.other()
	requeue := f.run(f.application(`{}`), aiRunRunning, "open", "fill")
	f.lapse(requeue, 1)
	uncertain := g.run(g.application(`{}`), aiRunRunning, "fill", "submit")
	g.lapse(uncertain, 1)
	spent := g.run(g.application(`{}`), aiRunRunning, "fill")
	g.lapse(spent, 3)
	live := f.run(f.application(`{}`), aiRunRunning, "fill")

	swept, err := f.repo.ReleaseAllExpiredAIApplyRuns(f.ctx)
	if err != nil {
		t.Fatal(err)
	}
	byID := sweptByID(swept)
	for id, want := range map[string]struct{ owner, status, reason string }{
		requeue:   {f.owner, aiRunQueued, ""},
		uncertain: {g.owner, aiRunNeedsUser, "uncertain-submit"},
		spent:     {g.owner, aiRunFailed, "timeout"},
	} {
		got, ok := byID[id]
		if !ok || got.ProfileID != want.owner || got.Status != want.status || got.Reason != want.reason || got.JobTitle != "Backend Engineer" || got.JobCompany != "Example" {
			t.Fatalf("swept %s = %+v (found %v), want %+v", id, got, ok, want)
		}
	}
	if _, ok := byID[live]; ok {
		t.Fatal("swept a run whose lease is live")
	}
	if got := f.get(live); got.Status != aiRunRunning {
		t.Fatalf("live run moved to %s", got.Status)
	}
	if again, err := f.repo.ReleaseAllExpiredAIApplyRuns(f.ctx); err != nil || sweptByID(again)[requeue].RunID != "" {
		t.Fatalf("second sweep moved a run again: %+v %v", again, err)
	}
}

func TestExpiredWaitingRunsStopHoldingCredit(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	f.credits(2)
	stale := f.run(f.application(`{}`), aiRunNeedsUser, "fill", "captcha")
	uncertain := f.run(f.application(`{}`), aiRunNeedsUser, "fill", "submit")
	fresh := f.run(f.application(`{}`), aiRunNeedsUser, "fill", "captcha")
	f.exec(`update linear_job.jobtrace_ai_apply_runs set reason = 'captcha' where id = any($1::uuid[])`, []string{stale, fresh})
	f.exec(`update linear_job.jobtrace_ai_apply_runs set reason = 'uncertain-submit' where id = $1`, uncertain)
	f.exec(`update linear_job.jobtrace_ai_apply_runs set updated_at = now() - interval '15 days' where id = any($1::uuid[])`, []string{stale, uncertain})
	f.exec(`update linear_job.jobtrace_ai_apply_runs set updated_at = now() - interval '13 days' where id = $1`, fresh)

	// Past the window a waiting run holds nothing, swept or not.
	if n, err := f.repo.CountAIApplyCreditHolds(f.ctx, f.owner); err != nil || n != 1 {
		t.Fatalf("holds before the sweep = %d, %v; want the fresh run only", n, err)
	}
	expired, err := f.repo.ExpireWaitingAIApplyRuns(f.ctx)
	if err != nil {
		t.Fatal(err)
	}
	byID := sweptByID(expired)
	if got, ok := byID[stale]; !ok || got.Status != aiRunFailed || got.Reason != aiApplyNeedsUserExpiredReason || got.ProfileID != f.owner {
		t.Fatalf("stale run swept = %+v (found %v)", got, ok)
	}
	if _, ok := byID[uncertain]; ok {
		t.Fatal("a run that may have submitted was failed")
	}
	if _, ok := byID[fresh]; ok {
		t.Fatal("a run inside the window was failed")
	}
	if got := f.get(uncertain); got.Status != aiRunNeedsUser || got.Reason != "uncertain-submit" {
		t.Fatalf("uncertain run = %s/%s, want it still waiting", got.Status, got.Reason)
	}
	if got := f.get(stale); got.Status != aiRunFailed || got.FinishedAt == nil {
		t.Fatalf("stale run = %s finished %v", got.Status, got.FinishedAt)
	}
	if n, err := f.repo.CountAIApplyCreditHolds(f.ctx, f.owner); err != nil || n != 1 {
		t.Fatalf("holds after the sweep = %d, %v; want the fresh run only", n, err)
	}
	in := AIApplyRunInput{ProfileID: f.owner, ApplicationID: f.application(`{}`), Channel: "browser", Status: aiRunQueued,
		ApplyURL: "https://jobs.example.test/apply", ATSProvider: "generic", SiteKey: "generic:jobs.example.test"}
	if run, created, err := f.repo.ReserveAIApplyRun(f.ctx, in, 0, 0); err != nil || !created || run.Status != aiRunQueued {
		t.Fatalf("reserve with the uncertain run's credit free: %+v created=%v err=%v", run, created, err)
	}
	in.ApplicationID = f.application(`{}`)
	if _, created, err := f.repo.ReserveAIApplyRun(f.ctx, in, 0, 0); !errors.Is(err, errAIApplyQueueCapacity) || created {
		t.Fatalf("reserve past capacity: created=%v err=%v", created, err)
	}
	// Retrying the uncertain run needs a free credit again; it has none.
	if run, err := f.repo.RequeueAIApplyRun(f.ctx, f.owner, uncertain, true); !errors.Is(err, errAIApplyQueueCapacity) || run != nil {
		t.Fatalf("retry of an expired waiting run without a free credit: %+v %v", run, err)
	}
}

func TestRequeueInterruptedRunInSQL(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	clean := f.run(f.application(`{}`), aiRunRunning, "open", "fill")
	if got, err := f.repo.RequeueInterruptedAIApplyRun(f.ctx, f.owner, clean, "runner-2"); err != nil || got != nil {
		t.Fatalf("another runner requeued it: %+v %v", got, err)
	}
	got, err := f.repo.RequeueInterruptedAIApplyRun(f.ctx, f.owner, clean, "runner-1")
	if err != nil || got == nil || got.Status != aiRunQueued || got.LeaseExpiresAt != nil || got.StartedAt != nil {
		t.Fatalf("interrupted before submit: %+v %v", got, err)
	}
	if got.runnerID != "" {
		t.Fatalf("requeued run still names runner %q", got.runnerID)
	}
	submitted := f.run(f.application(`{}`), aiRunRunning, "fill", "submit")
	if got, err := f.repo.RequeueInterruptedAIApplyRun(f.ctx, f.owner, submitted, "runner-1"); err != nil || got != nil {
		t.Fatalf("requeued a run that may have submitted: %+v %v", got, err)
	}
	spent := f.run(f.application(`{}`), aiRunRunning, "fill")
	f.exec(`update linear_job.jobtrace_ai_apply_runs set attempts = 3 where id = $1`, spent)
	if got, err := f.repo.RequeueInterruptedAIApplyRun(f.ctx, f.owner, spent, "runner-1"); err != nil || got != nil {
		t.Fatalf("requeued a run out of attempts: %+v %v", got, err)
	}
}

func TestLateSubmitFromSameRunnerChargesOnce(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	f.credits(3)
	run := f.run(f.application(`{}`), aiRunRunning, "fill", "submit")
	f.lapse(run, 1)
	if got, _, err := f.repo.SubmitRunnerAIApplyRun(f.ctx, f.owner, run, "runner-1", "Thanks"); err != nil || got != nil {
		t.Fatalf("live submit on a lapsed lease: %+v %v", got, err)
	}
	if got, _, err := f.repo.SubmitLateRunnerAIApplyRun(f.ctx, f.owner, run, "runner-2", "Thanks"); err != nil || got != nil {
		t.Fatalf("late submit from another runner: %+v %v", got, err)
	}
	got, claimed, err := f.repo.SubmitLateRunnerAIApplyRun(f.ctx, f.owner, run, "runner-1", "Thanks")
	if err != nil || got == nil || !claimed || got.Status != aiRunSubmitted || !got.CreditCharged {
		t.Fatalf("late submit: %+v claimed=%v %v", got, claimed, err)
	}
	if again, _, err := f.repo.SubmitLateRunnerAIApplyRun(f.ctx, f.owner, run, "runner-1", "Thanks"); err != nil || again != nil {
		t.Fatalf("second late submit: %+v %v", again, err)
	}
	if ledger, balance := f.charges(run); ledger != 1 || balance != 2 {
		t.Fatalf("ledger=%d balance=%d, want one charge", ledger, balance)
	}

	// Released by the sweep to the candidate, then reported by its runner.
	released := f.run(f.application(`{}`), aiRunRunning, "fill", "submit")
	f.lapse(released, 1)
	if _, err := f.repo.ReleaseAllExpiredAIApplyRuns(f.ctx); err != nil {
		t.Fatal(err)
	}
	if got := f.get(released); got.Status != aiRunNeedsUser || got.Reason != "uncertain-submit" {
		t.Fatalf("released run = %s/%s", got.Status, got.Reason)
	}
	if got, _, err := f.repo.SubmitLateRunnerAIApplyRun(f.ctx, f.owner, released, "runner-1", "Thanks"); err != nil || got == nil || got.Status != aiRunSubmitted {
		t.Fatalf("late submit after release: %+v %v", got, err)
	}

	// Claimed since by another runner: the late report is not the run's any
	// more. The lease is lapsed, so only the runner id can refuse it.
	taken := f.run(f.application(`{}`), aiRunRunning, "fill")
	f.lapse(taken, 1)
	f.exec(`update linear_job.jobtrace_ai_apply_runs set runner_id = 'runner-2' where id = $1`, taken)
	if got, _, err := f.repo.SubmitLateRunnerAIApplyRun(f.ctx, f.owner, taken, "runner-1", "Thanks"); err != nil || got != nil {
		t.Fatalf("late submit over another runner's claim: %+v %v", got, err)
	}
	if got, _, err := f.repo.SubmitLateRunnerAIApplyRun(f.ctx, f.owner, taken, "runner-2", "Thanks"); err != nil || got == nil || got.Status != aiRunSubmitted {
		t.Fatalf("late submit from the runner that holds it: %+v %v", got, err)
	}
}

func TestLateSubmitCancelsTheApplicationsNewerRun(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	f.credits(5)
	app := f.application(`{}`)
	timedOut := f.run(app, aiRunFailed, "fill", "submit")
	f.exec(`update linear_job.jobtrace_ai_apply_runs set reason = 'timeout', runner_id = 'runner-1' where id = $1`, timedOut)
	f.exec(`update linear_job.jobtrace_ai_apply_runs set steps = steps || '[{"step":"retry"}]'::jsonb where id = $1`, timedOut)
	newer := f.run(app, aiRunQueued)
	got, _, err := f.repo.SubmitLateRunnerAIApplyRun(f.ctx, f.owner, timedOut, "runner-1", "Thanks")
	if err != nil || got == nil || got.Status != aiRunSubmitted {
		t.Fatalf("late submit: %+v %v", got, err)
	}
	if run := f.get(newer); run.Status != aiRunCanceled || run.Reason != "application already submitted" {
		t.Fatalf("newer run = %s/%s, want canceled", run.Status, run.Reason)
	}
	if holds, err := f.repo.CountAIApplyCreditHolds(f.ctx, f.owner); err != nil || holds != 0 {
		t.Fatalf("credit holds = %d %v, want none", holds, err)
	}
}

func TestSubmitChargesWhenTheApplicationWasMarkedAppliedDuringTheRun(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	f.credits(5)

	// The extension's tracker marked it applied while the run was on the form.
	tracked := f.application(`{}`)
	runner := f.run(tracked, aiRunRunning, "fill", "submit")
	f.exec(`update linear_job.jobtrace_applications set status = 'applied', applied_at = now() where id = $1`, tracked)
	got, _, err := f.repo.SubmitRunnerAIApplyRun(f.ctx, f.owner, runner, "runner-1", "Thanks")
	if err != nil || got == nil || !got.CreditCharged {
		t.Fatalf("submit after the tracker marked it applied: %+v %v", got, err)
	}

	// The candidate marked it applied before clicking "Mark finished".
	marked := f.application(`{}`)
	waiting := f.run(marked, aiRunNeedsUser, "fill", "submit")
	f.exec(`update linear_job.jobtrace_applications set status = 'applied', applied_at = now() where id = $1`, marked)
	if got, err := f.repo.CompleteAIApplyRun(f.ctx, f.owner, waiting); err != nil || got == nil || got.Status != aiRunSubmitted || !got.CreditCharged {
		t.Fatalf("complete after the candidate marked it applied: %+v %v", got, err)
	}

	// Applied before this run existed: the run did not send it.
	earlier := f.application(`{}`)
	f.exec(`update linear_job.jobtrace_applications set status = 'applied', applied_at = now() - interval '2 days' where id = $1`, earlier)
	before := f.run(earlier, aiRunNeedsUser, "fill", "submit")
	if got, err := f.repo.CompleteAIApplyRun(f.ctx, f.owner, before); err != nil || got == nil || got.Status != aiRunSubmitted || got.CreditCharged {
		t.Fatalf("complete on an application applied before the run: %+v %v", got, err)
	}
	if ledger, _ := f.charges(before); ledger != 0 {
		t.Fatal("charged a run for an application sent before it")
	}
	for _, id := range []string{runner, waiting} {
		if ledger, _ := f.charges(id); ledger != 1 {
			t.Fatalf("run %s charged %d times", id, ledger)
		}
	}
}

// An application moved back to Saved after AI Apply submitted it must not be
// sent again without the candidate saying so, once per confirmation.
func TestPossibleSubmitCheckCoversSubmittedRuns(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	f.credits(5)
	reopened := f.application(`{}`)
	sent := f.run(reopened, aiRunSubmitted, "fill", "submit", "confirm")
	if possible, err := f.repo.AIApplyApplicationPossiblySubmitted(f.ctx, f.owner, reopened); err != nil || !possible {
		t.Fatalf("a submitted run = %v %v, want the candidate asked", possible, err)
	}
	in := AIApplyRunInput{ProfileID: f.owner, ApplicationID: reopened, Channel: "browser", Status: aiRunQueued,
		ApplyURL: "https://jobs.example.test/apply", ATSProvider: "generic", SiteKey: "generic:jobs.example.test"}
	if _, _, err := f.repo.ReserveAIApplyRun(f.ctx, in, 0, 0); !errors.Is(err, errAIApplyPossibleSubmit) {
		t.Fatalf("reserve after a submitted run, unconfirmed: %v, want errAIApplyPossibleSubmit", err)
	}
	in.ConfirmNotSubmitted = true
	again, created, err := f.repo.ReserveAIApplyRun(f.ctx, in, 0, 0)
	if err != nil || !created || again.Status != aiRunQueued {
		t.Fatalf("confirmed reserve after a submitted run: %+v created=%v err=%v", again, created, err)
	}
	if possible, err := f.repo.AIApplyApplicationPossiblySubmitted(f.ctx, f.owner, reopened); err != nil || possible {
		t.Fatalf("confirmation did not settle the submitted run: %v %v", possible, err)
	}
	if steps := f.get(sent).Steps; steps[len(steps)-1].Step != "reapply" {
		t.Fatalf("submitted run steps = %+v, want a reapply mark", steps)
	}
	f.exec(`update linear_job.jobtrace_ai_apply_runs set status = 'canceled' where id = $1`, again.ID)

	retried := f.application(`{}`)
	f.run(retried, aiRunSubmitted, "fill", "submit")
	stale := f.run(retried, aiRunFailed, "fill")
	if got, err := f.repo.RequeueAIApplyRun(f.ctx, f.owner, stale, false); !errors.Is(err, errAIApplyPossibleSubmit) {
		t.Fatalf("retry beside a submitted run: %+v %v, want errAIApplyPossibleSubmit", got, err)
	}
	in.ConfirmNotSubmitted = false

	failed := f.application(`{}`)
	f.run(failed, aiRunFailed, "fill", "submit")
	if possible, err := f.repo.AIApplyApplicationPossiblySubmitted(f.ctx, f.owner, failed); err != nil || !possible {
		t.Fatalf("a failed run after submit = %v %v, want a possible submit", possible, err)
	}
	in.ApplicationID, in.ConfirmNotSubmitted = failed, true
	if _, created, err := f.repo.ReserveAIApplyRun(f.ctx, in, 0, 0); err != nil || !created {
		t.Fatalf("confirmed reserve: created=%v err=%v", created, err)
	}
	if possible, err := f.repo.AIApplyApplicationPossiblySubmitted(f.ctx, f.owner, failed); err != nil || possible {
		t.Fatalf("confirmation did not settle the run it was asked about: %v %v", possible, err)
	}
}

func TestClaimPriorsFindSentAndInFlightDuplicates(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	target := f.application(`{}`)
	sentBefore := f.application(`{}`)
	f.exec(`update linear_job.jobtrace_applications set status = 'applied', applied_at = now() - interval '1 day' where id = $1`, sentBefore)
	claim := f.run(target, aiRunQueued)
	sentSince := f.application(`{}`)
	f.exec(`update linear_job.jobtrace_applications set status = 'applied', applied_at = now() where id = $1`, sentSince)
	busy := f.application(`{}`)
	f.exec(`update linear_job.jobtrace_ai_apply_runs set started_at = now() - interval '1 minute' where id = $1`, f.run(busy, aiRunRunning, "fill"))
	startedLater := f.application(`{}`)
	f.exec(`update linear_job.jobtrace_ai_apply_runs set started_at = now() + interval '1 minute' where id = $1`, f.run(startedLater, aiRunRunning, "fill"))
	uncertain := f.application(`{}`)
	f.run(uncertain, aiRunNeedsUser, "fill", "submit")
	reopened := f.application(`{}`)
	f.run(reopened, aiRunSubmitted, "fill", "submit")
	reapplied := f.application(`{}`)
	f.run(reapplied, aiRunSubmitted, "fill", "submit", "reapply")
	lapsed := f.application(`{}`)
	f.lapse(f.run(lapsed, aiRunRunning, "fill"), 1)

	priors, err := f.repo.ListAIApplyClaimPriors(f.ctx, f.owner, claim, time.Now().Add(-30*24*time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for _, prior := range priors {
		got[prior.ID] = prior.Status
	}
	want := map[string]string{sentSince: "applied", busy: aiApplyClaimPriorInProgress, uncertain: aiApplyClaimPriorInProgress,
		reopened: aiApplyClaimPriorInProgress}
	if len(got) != len(want) {
		t.Fatalf("priors = %v, want %v", got, want)
	}
	for id, status := range want {
		if got[id] != status {
			t.Fatalf("priors = %v, want %v", got, want)
		}
	}
	conflict := detectReapplyConflict(reapplyTarget{Company: "Example", Title: "Backend Engineer"}, priors, 30, time.Now())
	if conflict == nil {
		t.Fatal("the same role at the same company was not a duplicate")
	}
}

// Two runs for one role claimed in the same instant: only the later one (by
// id) sees the other, so exactly one stands down.
func TestClaimPriorsTieBreakSimultaneousClaims(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	a := f.run(f.application(`{}`), aiRunRunning, "open")
	b := f.run(f.application(`{}`), aiRunRunning, "open")
	f.exec(`update linear_job.jobtrace_ai_apply_runs set started_at = date_trunc('second', now()) where id in ($1, $2)`, a, b)
	sees := func(claim string) int {
		priors, err := f.repo.ListAIApplyClaimPriors(f.ctx, f.owner, claim, time.Now().Add(-24*time.Hour))
		if err != nil {
			t.Fatal(err)
		}
		return len(priors)
	}
	if got := sees(a) + sees(b); got != 1 {
		t.Fatalf("simultaneous claims saw %d in-flight duplicates between them, want 1", got)
	}
}

func TestDeliveringEmailRunsHoldNoSecondCredit(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	for _, reason := range []string{"email-pending", "email-review"} {
		id := f.run(f.application(`{}`), aiRunNeedsUser)
		f.exec(`update linear_job.jobtrace_ai_apply_runs set channel = 'email', reason = $2 where id = $1`, id, reason)
	}
	if n, err := f.repo.CountAIApplyCreditHolds(f.ctx, f.owner); err != nil || n != 0 {
		t.Fatalf("holds = %d, %v; the send already spent these credits", n, err)
	}
	waiting := f.run(f.application(`{}`), aiRunNeedsUser, "fill")
	f.exec(`update linear_job.jobtrace_ai_apply_runs set reason = 'captcha' where id = $1`, waiting)
	if n, err := f.repo.CountAIApplyCreditHolds(f.ctx, f.owner); err != nil || n != 1 {
		t.Fatalf("holds with a captcha run = %d, %v; want 1", n, err)
	}
}
