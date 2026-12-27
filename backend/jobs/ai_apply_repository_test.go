package jobs

import (
	"context"
	"testing"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestCompleteAIApplyRunKeepsApplicationAndRunConsistent(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)
	const (
		profileID     = "d1111111-1111-4111-8111-111111111111"
		companyID     = "d2222222-2222-4222-8222-222222222222"
		jobID         = "d3333333-3333-4333-8333-333333333333"
		applicationID = "d4444444-4444-4444-8444-444444444444"
	)
	cleanup := func() {
		_, _ = db.Pool().Exec(ctx, `delete from jobs.jobtrace_ai_apply_runs where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(ctx, `delete from jobs.jobtrace_applications where id=$1::uuid`, applicationID)
		_, _ = db.Pool().Exec(ctx, `delete from jobs.jobtrace_jobs where id=$1::uuid`, jobID)
		_, _ = db.Pool().Exec(ctx, `delete from jobs.jobtrace_companies where id=$1::uuid`, companyID)
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), profileID)
		_, _ = db.Pool().Exec(ctx, `delete from identity.users where id=$1::uuid`, profileID)
	}
	cleanup()
	defer cleanup()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_companies
		(id, name, slug, ats_provider, board_token)
		values ($1::uuid, 'AI Test Employer', 'ai-test-employer', 'manual', '')`, companyID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_jobs
		(id, company_id, external_id, title)
		values ($1::uuid, $2::uuid, 'ai-test-job', 'Engineer')`, jobID, companyID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_applications
		(id, profile_id, job_id, status)
		values ($1::uuid, $2::uuid, $3::uuid, 'saved')`, applicationID, profileID, jobID); err != nil {
		t.Fatal(err)
	}
	newWaitingRun := func() AIApplyRun {
		t.Helper()
		run, created, err := repo.CreateAIApplyRun(ctx, AIApplyRunInput{
			ProfileID: profileID, ApplicationID: applicationID, JobID: jobID,
			Status: aiRunNeedsUser,
		})
		if err != nil || !created {
			t.Fatalf("create run: created=%v error=%v", created, err)
		}
		return run
	}
	assertApplication := func(wantStatus, wantMethod string) {
		t.Helper()
		var status, method string
		if err := db.Pool().QueryRow(ctx, `select status, coalesce(apply_method, '')
			from jobs.jobtrace_applications where id=$1::uuid`, applicationID).Scan(&status, &method); err != nil {
			t.Fatal(err)
		}
		if status != wantStatus || method != wantMethod {
			t.Fatalf("application status=%q method=%q; want %q/%q", status, method, wantStatus, wantMethod)
		}
	}

	canceled := newWaitingRun()
	if _, err := repo.FinishAIApplyRun(ctx, profileID, canceled.ID, aiRunCanceled, "canceled", "", false, []string{aiRunNeedsUser}, ""); err != nil {
		t.Fatal(err)
	}
	if completed, err := repo.CompleteAIApplyRun(ctx, profileID, canceled.ID); err != nil || completed != nil {
		t.Fatalf("canceled completion=%+v error=%v", completed, err)
	}
	assertApplication("saved", "external")

	setApplicationStatus := func(status string) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_applications
			set status=$2 where id=$1::uuid`, applicationID, status); err != nil {
			t.Fatal(err)
		}
	}

	// A withdrawn application is settled on the application, not by the run.
	withdrawn := newWaitingRun()
	setApplicationStatus("withdrawn")
	if completed, err := repo.CompleteAIApplyRun(ctx, profileID, withdrawn.ID); err != nil || completed != nil {
		t.Fatalf("withdrawn completion=%+v error=%v", completed, err)
	}
	stillWaiting, err := repo.GetAIApplyRun(ctx, profileID, withdrawn.ID)
	if err != nil || stillWaiting == nil || stillWaiting.Status != aiRunNeedsUser {
		t.Fatalf("run after refused completion=%+v error=%v", stillWaiting, err)
	}

	// The extension recorded the send while the run waited (saved → applied):
	// "I finished it" ends the run without rewriting the application's stage.
	setApplicationStatus("applied")
	alreadySent, err := repo.CompleteAIApplyRun(ctx, profileID, withdrawn.ID)
	if err != nil || alreadySent == nil || alreadySent.Status != aiRunSubmitted {
		t.Fatalf("already applied completion=%+v error=%v", alreadySent, err)
	}
	assertApplication("applied", "external")
	setApplicationStatus("interviewing")
	beyond := newWaitingRun()
	if completed, err := repo.CompleteAIApplyRun(ctx, profileID, beyond.ID); err != nil || completed == nil || completed.Status != aiRunSubmitted {
		t.Fatalf("interviewing completion=%+v error=%v", completed, err)
	}
	assertApplication("interviewing", "external")

	setApplicationStatus("saved")
	waiting := newWaitingRun()
	completed, err := repo.CompleteAIApplyRun(ctx, profileID, waiting.ID)
	if err != nil || completed == nil || completed.Status != aiRunSubmitted {
		t.Fatalf("waiting completion=%+v error=%v", completed, err)
	}
	assertApplication("applied", "ai")

	if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_applications
		set status='saved', apply_method='external' where id=$1::uuid`, applicationID); err != nil {
		t.Fatal(err)
	}
	postSubmit := newWaitingRun()
	if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_ai_apply_runs
		set steps='[{"step":"submit"}]'::jsonb where id=$1::uuid`, postSubmit.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.FinishAIApplyRun(ctx, profileID, postSubmit.ID, aiRunCanceled, "canceled by you", "", false, []string{aiRunNeedsUser}, ""); err != nil {
		t.Fatal(err)
	}
	replacement, created, err := repo.CreateAIApplyRun(ctx, AIApplyRunInput{
		ProfileID: profileID, ApplicationID: applicationID, JobID: jobID, Status: aiRunQueued,
	})
	if err != nil || !created {
		t.Fatalf("replacement run: created=%v error=%v", created, err)
	}
	if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_ai_apply_runs
		set status='running', runner_id='runner-next', lease_expires_at=now()+interval '5 minutes'
		where id=$1::uuid`, replacement.ID); err != nil {
		t.Fatal(err)
	}
	confirmed, err := repo.CompleteAIApplyRun(ctx, profileID, postSubmit.ID)
	if err != nil || confirmed == nil || confirmed.Status != aiRunSubmitted {
		t.Fatalf("confirmed post-submit completion=%+v error=%v", confirmed, err)
	}
	assertApplication("applied", "ai")
	closed, err := repo.GetAIApplyRun(ctx, profileID, replacement.ID)
	if err != nil || closed == nil || closed.Status != aiRunCanceled {
		t.Fatalf("replacement after confirmed submit=%+v error=%v", closed, err)
	}
	if duplicate, claimed, err := repo.SubmitRunnerAIApplyRun(ctx, profileID, replacement.ID, "runner-next", "late employer confirmation"); err != nil || duplicate != nil || claimed {
		t.Fatalf("closed runner submitted again: run=%+v claimed=%t error=%v", duplicate, claimed, err)
	}

	emailRun, created, err := repo.CreateAIApplyRun(ctx, AIApplyRunInput{
		ProfileID: profileID, ApplicationID: applicationID, JobID: jobID,
		Channel: "email", Status: aiRunSubmitted, CreditCharged: true,
	})
	if err != nil || !created || !emailRun.CreditCharged || emailRun.FinishedAt == nil {
		t.Fatalf("submitted email run=%+v created=%v error=%v", emailRun, created, err)
	}
}
