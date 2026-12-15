package jobs

import (
	"context"
	"errors"
	"net"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestEmailApplyRepositoryAtomicPrepareAndRecovery(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)

	const (
		profileID          = "a1111111-1111-1111-1111-111111111111"
		companyID          = "a2222222-2222-4222-8222-222222222222"
		jobID              = "b2222222-2222-2222-2222-222222222222"
		newerJobID         = "b2222222-2222-2222-2222-222222222223"
		applicationID      = "c3333333-3333-3333-3333-333333333333"
		newerApplicationID = "c3333333-3333-3333-3333-333333333334"
	)
	cleanup := func() {
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_email_apply_resolution_audit where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_notifications where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_credit_ledger where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_applications where id in ($1::uuid, $2::uuid)`, applicationID, newerApplicationID)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_apply_credits where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_jobs where id in ($1::uuid, $2::uuid)`, jobID, newerJobID)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_companies where id=$1::uuid`, companyID)
		_, _ = db.Pool().Exec(ctx, `delete from public.profiles where id=$1::uuid`, profileID)
	}
	cleanup()
	defer cleanup()
	if _, err := db.Pool().Exec(ctx, `insert into public.profiles (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `
    insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token)
    values ($1::uuid, 'Test Employer', 'test-employer-atomic', 'manual', '')`, companyID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `
    insert into linear_job.jobtrace_jobs (id, company_id, external_id, title)
    values ($1::uuid, $2::uuid, 'atomic-test-job', 'Staff Engineer')`, jobID, companyID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `
    insert into linear_job.jobtrace_applications (id, profile_id, job_id, status)
    values ($1::uuid, $2::uuid, $3::uuid, 'saved')`, applicationID, profileID, jobID); err != nil {
		t.Fatal(err)
	}
	if granted, err := repo.GrantMonthlyCredits(ctx, profileID, 5, "calendar:2026-08"); err != nil || !granted {
		t.Fatalf("monthly grant=%v error=%v", granted, err)
	}

	prepare := EmailApplyPrepare{
		ApplicationID: applicationID,
		ProfileID:     profileID,
		JobID:         "not-a-uuid",
		FromAddress:   "ada@careers.example.com",
		ToAddress:     "jobs@employer.example",
		Subject:       "Application",
		BodyText:      "Hello",
		JobTitle:      "Staff Engineer",
		JobCompany:    "Employer Inc",
	}
	if _, err := repo.PrepareEmailApply(ctx, prepare); err == nil {
		t.Fatal("PrepareEmailApply with invalid job id succeeded")
	}
	assertEmailApplyDatabaseState(t, ctx, db, profileID, applicationID, "saved", 5, 1, 0)

	prepare.JobID = jobID
	prepared, err := repo.PrepareEmailApply(ctx, prepare)
	if err != nil {
		t.Fatal(err)
	}
	if prepared.Disposition != EmailApplyReady || prepared.Balance != 4 || prepared.Operation == nil {
		t.Fatalf("prepared=%+v", prepared)
	}
	if prepared.Operation.IdempotencyKey != "linear-job-email-apply-"+applicationID {
		t.Fatalf("idempotency key=%q", prepared.Operation.IdempotencyKey)
	}
	assertEmailApplyDatabaseState(t, ctx, db, profileID, applicationID, "applied", 4, 2, 1)
	busy, err := repo.PrepareEmailApply(ctx, EmailApplyPrepare{ApplicationID: applicationID, ProfileID: profileID})
	if err != nil || busy.Disposition != EmailApplyBusy || busy.Balance != 4 {
		t.Fatalf("active lease replay=%+v error=%v", busy, err)
	}
	if claimed, err := repo.ClaimEmailApply(ctx); err != nil || (claimed != nil && claimed.ID == prepared.Operation.ID) {
		t.Fatalf("a send under a live lease must not be claimed: %+v error=%v", claimed, err)
	}

	if _, err := db.Pool().Exec(ctx, `
    update linear_job.jobtrace_email_apply_operations
    set state='pending', lease_token='', lease_expires_at=null, next_attempt_at=now()
    where application_id=$1::uuid`, applicationID); err != nil {
		t.Fatal(err)
	}
	// The retry worker claims the due send: it takes a lease and counts the attempt.
	claimed, err := repo.ClaimEmailApply(ctx)
	if err != nil || claimed == nil || claimed.ID != prepared.Operation.ID ||
		claimed.State != "sending" || claimed.LeaseToken == "" || claimed.Attempts != 2 {
		t.Fatalf("claim=%+v error=%v", claimed, err)
	}
	quarantined, err := repo.QuarantineEmailApply(ctx, *claimed, "prepared email has unfinished template fields; no send attempted")
	if err != nil || !quarantined {
		t.Fatalf("quarantine=%v error=%v", quarantined, err)
	}
	var reviewState, reviewError, reviewLease string
	if err := db.Pool().QueryRow(ctx, `
    select state, last_error, lease_token from linear_job.jobtrace_email_apply_operations
    where id=$1::uuid`, claimed.ID).Scan(&reviewState, &reviewError, &reviewLease); err != nil {
		t.Fatal(err)
	}
	if reviewState != "needs_review" || reviewError != "prepared email has unfinished template fields; no send attempted" || reviewLease != "" {
		t.Fatalf("quarantined operation state=%q error=%q lease=%q", reviewState, reviewError, reviewLease)
	}
	reviews, err := repo.ListEmailApplyReviews(ctx, profileID, nil, "", 2)
	if err != nil || len(reviews) != 1 || reviews[0].ID != claimed.ID || reviews[0].Kind != "content" {
		t.Fatalf("owner reviews=%+v error=%v", reviews, err)
	}
	if _, err := db.Pool().Exec(ctx, `
    insert into linear_job.jobtrace_jobs (id, company_id, external_id, title)
    values ($1::uuid, $2::uuid, 'review-page-newer', 'Newer Review')`, newerJobID, companyID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `
    insert into linear_job.jobtrace_applications (id, profile_id, job_id, status)
    values ($1::uuid, $2::uuid, $3::uuid, 'saved')`, newerApplicationID, profileID, newerJobID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `
    insert into linear_job.jobtrace_email_apply_operations (
      application_id, profile_id, state, idempotency_key, from_address,
      to_address, subject, job_title, job_company, created_at
    ) values ($1::uuid, $2::uuid, 'needs_review', 'review-page-newer',
              'ada@careers.example.com', 'jobs@employer.example', 'Application',
              'Newer Review', 'Employer Inc', now() + interval '1 minute')`, newerApplicationID, profileID); err != nil {
		t.Fatal(err)
	}
	newest, err := repo.ListEmailApplyReviews(ctx, profileID, nil, "", 1)
	if err != nil || len(newest) != 1 || newest[0].JobTitle != "Newer Review" {
		t.Fatalf("newest reviews=%+v error=%v", newest, err)
	}
	loadedWindow, err := repo.ListEmailApplyReviews(ctx, profileID, nil, "", emailApplyReviewMaxLimit+1)
	if err != nil || len(loadedWindow) != 2 || loadedWindow[1].ID != claimed.ID {
		t.Fatalf("loaded review window=%+v error=%v", loadedWindow, err)
	}
	older, err := repo.ListEmailApplyReviews(ctx, profileID, &newest[0].CreatedAt, newest[0].ID, 1)
	if err != nil || len(older) != 1 || older[0].ID != claimed.ID {
		t.Fatalf("older reviews=%+v error=%v", older, err)
	}
	otherReviews, err := repo.ListEmailApplyReviews(ctx, "a9999999-9999-4999-8999-999999999999", nil, "", 2)
	if err != nil || len(otherReviews) != 0 {
		t.Fatalf("other profile reviews=%+v error=%v", otherReviews, err)
	}
	if _, err := db.Pool().Exec(ctx, `delete from linear_job.jobtrace_applications where id=$1::uuid`, newerApplicationID); err != nil {
		t.Fatal(err)
	}
	held, err := repo.PrepareEmailApply(ctx, EmailApplyPrepare{ApplicationID: applicationID, ProfileID: profileID})
	if err != nil || held.Disposition != EmailApplyNeedsReview {
		t.Fatalf("quarantined operation replay=%+v error=%v", held, err)
	}
	if _, err := db.Pool().Exec(ctx, `
    update linear_job.jobtrace_email_apply_operations
    set state='pending', lease_token='', lease_expires_at=null, next_attempt_at=now(), attempts=1
    where application_id=$1::uuid`, applicationID); err != nil {
		t.Fatal(err)
	}
	retry, err := repo.PrepareEmailApply(ctx, EmailApplyPrepare{ApplicationID: applicationID, ProfileID: profileID})
	if err != nil {
		t.Fatal(err)
	}
	if retry.Disposition != EmailApplyReady || retry.Operation == nil || retry.Operation.ID != prepared.Operation.ID {
		t.Fatalf("retry=%+v", retry)
	}
	if retry.Balance != 4 || retry.Operation.Attempts != 2 {
		t.Fatalf("retry balance=%d attempts=%d", retry.Balance, retry.Operation.Attempts)
	}
	if count, err := repo.CountEmailAppliesInWindow(ctx, profileID, 24); err != nil || count != 0 {
		t.Fatalf("pending send count=%d error=%v", count, err)
	}
	assertEmailApplyDatabaseState(t, ctx, db, profileID, applicationID, "applied", 4, 2, 1)

	marked, err := repo.MarkEmailApplySent(ctx, *retry.Operation, "resend-email-1")
	if err != nil || !marked {
		t.Fatalf("mark sent=%v error=%v", marked, err)
	}
	retry.Operation.State = "sent"
	retry.Operation.ProviderID = "resend-email-1"
	completed, err := repo.CompleteEmailApply(ctx, *retry.Operation)
	if err != nil || !completed {
		t.Fatalf("complete=%v error=%v", completed, err)
	}
	if count, err := repo.CountEmailAppliesInWindow(ctx, profileID, 24); err != nil || count != 1 {
		t.Fatalf("completed send count=%d error=%v", count, err)
	}
	replayed, err := repo.PrepareEmailApply(ctx, EmailApplyPrepare{ApplicationID: applicationID, ProfileID: profileID})
	if err != nil || replayed.Disposition != EmailApplyCompleted || replayed.Balance != 4 {
		t.Fatalf("replayed=%+v error=%v", replayed, err)
	}
	if claimed, err := repo.ClaimEmailApply(ctx); err != nil || (claimed != nil && claimed.ID == prepared.Operation.ID) {
		t.Fatalf("a completed send must not be claimed: %+v error=%v", claimed, err)
	}
}

func TestEmailApplyResolutionRepositoryAuthorizationConcurrencyAndRecovery(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)

	const (
		profileID     = "a5555555-5555-4555-8555-555555555555"
		adminID       = "a6666666-6666-4666-8666-666666666666"
		otherID       = "a7777777-7777-4777-8777-777777777777"
		companyID     = "a8888888-8888-4888-8888-888888888888"
		jobID         = "b5555555-5555-4555-8555-555555555555"
		applicationID = "c5555555-5555-4555-8555-555555555555"
	)
	cleanup := func() {
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_email_apply_resolution_audit where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_notifications where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_credit_ledger where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_email_apply_operations where application_id=$1::uuid`, applicationID)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_applications where id=$1::uuid`, applicationID)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_apply_credits where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_jobs where id=$1::uuid`, jobID)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_companies where id=$1::uuid`, companyID)
		_, _ = db.Pool().Exec(ctx, `delete from public.profiles where id in ($1::uuid, $2::uuid)`, profileID, adminID)
	}
	cleanup()
	defer cleanup()
	if _, err := db.Pool().Exec(ctx, `insert into public.profiles (id) values ($1::uuid), ($2::uuid)`, profileID, adminID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `
    insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token)
    values ($1::uuid, 'Test Employer', 'test-employer-resolution', 'manual', '')`, companyID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `
    insert into linear_job.jobtrace_jobs (id, company_id, external_id, title)
    values ($1::uuid, $2::uuid, 'resolution-test-job', 'Staff Engineer')`, jobID, companyID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `
    insert into linear_job.jobtrace_applications (id, profile_id, job_id, status)
    values ($1::uuid, $2::uuid, $3::uuid, 'saved')`, applicationID, profileID, jobID); err != nil {
		t.Fatal(err)
	}
	if granted, err := repo.GrantMonthlyCredits(ctx, profileID, 5, "calendar:2026-08"); err != nil || !granted {
		t.Fatalf("monthly grant=%v error=%v", granted, err)
	}

	prepare := EmailApplyPrepare{
		ApplicationID: applicationID, ProfileID: profileID, JobID: jobID,
		FromAddress: "ada@careers.example.com", ToAddress: "jobs@employer.example",
		Subject: "Application", BodyText: "Hello", JobTitle: "Staff Engineer", JobCompany: "Employer Inc",
	}
	first, err := repo.PrepareEmailApply(ctx, prepare)
	if err != nil || first.Operation == nil {
		t.Fatalf("prepare=%+v error=%v", first, err)
	}
	if _, err := db.Pool().Exec(ctx, `
    update linear_job.jobtrace_email_apply_operations
    set state='needs_review', lease_token='', lease_expires_at=null
    where id=$1::uuid`, first.Operation.ID); err != nil {
		t.Fatal(err)
	}

	if _, err := repo.ResolveEmailApply(ctx, EmailApplyResolutionInput{
		OperationID: first.Operation.ID, ActorID: otherID,
		Resolution: EmailApplyConfirmedNotSent, Note: "not the owner",
	}); !errors.Is(err, ErrEmailApplyResolutionForbidden) {
		t.Fatalf("unauthorized resolution error=%v", err)
	}
	assertEmailApplyDatabaseState(t, ctx, db, profileID, applicationID, "applied", 4, 2, 1)

	const workers = 16
	start := make(chan struct{})
	results := make(chan EmailApplyResolutionResult, workers)
	errs := make(chan error, workers)
	var wg sync.WaitGroup
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			result, err := repo.ResolveEmailApply(ctx, EmailApplyResolutionInput{
				OperationID: first.Operation.ID, ActorID: profileID,
				Resolution: EmailApplyConfirmedNotSent,
				Note:       "Employer confirmed the application was not delivered",
			})
			if err != nil {
				errs <- err
				return
			}
			results <- result
		}()
	}
	close(start)
	wg.Wait()
	close(errs)
	close(results)
	for err := range errs {
		t.Error(err)
	}
	newDecisions := 0
	resolved := 0
	for result := range results {
		resolved++
		if !result.AlreadyResolved {
			newDecisions++
		}
		if result.Resolution != EmailApplyConfirmedNotSent || result.ApplicationState != "saved" || result.Balance != 5 {
			t.Errorf("resolution=%+v", result)
		}
	}
	if resolved != workers || newDecisions != 1 {
		t.Fatalf("resolved=%d new decisions=%d, want %d/1", resolved, newDecisions, workers)
	}
	if t.Failed() {
		return
	}
	assertEmailApplyDatabaseState(t, ctx, db, profileID, applicationID, "saved", 5, 3, 0)
	var auditRows int
	if err := db.Pool().QueryRow(ctx, `
    select count(*)::int from linear_job.jobtrace_email_apply_resolution_audit
    where operation_id=$1::uuid and resolution='confirmed_not_sent'
      and actor_profile_id=$2::uuid and actor_was_admin=false`, first.Operation.ID, profileID).Scan(&auditRows); err != nil {
		t.Fatal(err)
	}
	if auditRows != 1 {
		t.Fatalf("confirmed-not-sent audit rows=%d", auditRows)
	}
	if _, err := repo.ResolveEmailApply(ctx, EmailApplyResolutionInput{
		OperationID: first.Operation.ID, ActorID: profileID,
		Resolution: EmailApplyConfirmedSent, Note: "conflicting replay",
	}); !errors.Is(err, ErrEmailApplyResolutionConflict) {
		t.Fatalf("conflicting replay error=%v", err)
	}

	second, err := repo.PrepareEmailApply(ctx, prepare)
	if err != nil || second.Operation == nil {
		t.Fatalf("second prepare=%+v error=%v", second, err)
	}
	if second.Operation.IdempotencyKey != "linear-job-email-apply-"+applicationID+"-r2" {
		t.Fatalf("second idempotency key=%q", second.Operation.IdempotencyKey)
	}
	if _, err := db.Pool().Exec(ctx, `
    update linear_job.jobtrace_email_apply_operations
    set state='needs_review', lease_token='', lease_expires_at=null
    where id=$1::uuid`, second.Operation.ID); err != nil {
		t.Fatal(err)
	}
	sent, err := repo.ResolveEmailApply(ctx, EmailApplyResolutionInput{
		OperationID: second.Operation.ID, ActorID: adminID, ActorIsAdmin: true,
		Resolution: EmailApplyConfirmedSent, ProviderID: "provider-confirmed-2",
		Note: "Provider support confirmed delivery",
	})
	if err != nil || sent.AlreadyResolved || sent.Balance != 4 || sent.ApplicationState != "applied" {
		t.Fatalf("confirmed sent=%+v error=%v", sent, err)
	}
	replayed, err := repo.ResolveEmailApply(ctx, EmailApplyResolutionInput{
		OperationID: second.Operation.ID, ActorID: profileID,
		Resolution: EmailApplyConfirmedSent, ProviderID: "ignored-on-idempotent-replay",
		Note: "owner replay",
	})
	if err != nil || !replayed.AlreadyResolved || replayed.ProviderID != "provider-confirmed-2" {
		t.Fatalf("confirmed-sent replay=%+v error=%v", replayed, err)
	}
	if _, err := repo.ResolveEmailApply(ctx, EmailApplyResolutionInput{
		OperationID: second.Operation.ID, ActorID: profileID,
		Resolution: EmailApplyConfirmedNotSent, Note: "conflicting replay",
	}); !errors.Is(err, ErrEmailApplyResolutionConflict) {
		t.Fatalf("confirmed-sent conflict error=%v", err)
	}

	finalize, err := repo.PrepareEmailApply(ctx, EmailApplyPrepare{ApplicationID: applicationID, ProfileID: profileID})
	if err != nil || finalize.Disposition != EmailApplyFinalize || finalize.Operation == nil {
		t.Fatalf("finalize=%+v error=%v", finalize, err)
	}
	if finalize.Operation.ProviderID != "provider-confirmed-2" {
		t.Fatalf("finalize provider id=%q", finalize.Operation.ProviderID)
	}
	completed, err := repo.CompleteEmailApply(ctx, *finalize.Operation)
	if err != nil || !completed {
		t.Fatalf("complete=%v error=%v", completed, err)
	}
	assertEmailApplyDatabaseState(t, ctx, db, profileID, applicationID, "applied", 4, 4, 1)
	if err := db.Pool().QueryRow(ctx, `
    select count(*)::int from linear_job.jobtrace_email_apply_resolution_audit
    where profile_id=$1::uuid`, profileID).Scan(&auditRows); err != nil {
		t.Fatal(err)
	}
	if auditRows != 2 {
		t.Fatalf("audit rows=%d", auditRows)
	}
}

func TestMonthlyCreditRepositoryTransitionAndConcurrency(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)
	const profileID = "d4444444-4444-4444-4444-444444444444"
	cleanup := func() {
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_credit_ledger where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_apply_credits where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(ctx, `delete from public.profiles where id=$1::uuid`, profileID)
	}
	cleanup()
	defer cleanup()
	if _, err := db.Pool().Exec(ctx, `insert into public.profiles (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	if granted, err := repo.GrantMonthlyCredits(ctx, profileID, 200, "subscription:2026-09-27T12:00:00Z"); err == nil || granted {
		t.Fatalf("non-canonical grant=%v error=%v", granted, err)
	}

	now := time.Date(2026, time.August, 27, 12, 0, 0, 0, time.UTC)
	freeRef := monthlyCreditPeriodRef(now)
	paidRef := monthlyCreditPeriodRef(now.AddDate(0, 0, 3))
	if freeRef != paidRef {
		t.Fatalf("plan change within a month changed the cycle: free=%q paid=%q", freeRef, paidRef)
	}
	granted, err := repo.GrantMonthlyCredits(ctx, profileID, 5, freeRef)
	if err != nil || !granted {
		t.Fatalf("free grant=%v error=%v", granted, err)
	}

	const workers = 16
	start := make(chan struct{})
	errCh := make(chan error, workers)
	var grantedUpgrades atomic.Int32
	var wg sync.WaitGroup
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			granted, err := repo.GrantMonthlyCredits(ctx, profileID, 200, paidRef)
			if err != nil {
				errCh <- err
				return
			}
			if granted {
				grantedUpgrades.Add(1)
			}
		}()
	}
	close(start)
	wg.Wait()
	close(errCh)
	for err := range errCh {
		t.Error(err)
	}
	if grantedUpgrades.Load() != 1 {
		t.Fatalf("concurrent upgrade grants=%d, want 1", grantedUpgrades.Load())
	}
	if t.Failed() {
		return
	}

	var balance, sum, rows int
	if err := db.Pool().QueryRow(ctx, `
    select (select balance from linear_job.jobtrace_apply_credits where profile_id=$1::uuid),
           (select coalesce(sum(delta), 0)::int from linear_job.jobtrace_credit_ledger
             where profile_id=$1::uuid and reason='monthly_grant' and ref_id=$2),
           (select count(*)::int from linear_job.jobtrace_credit_ledger
             where profile_id=$1::uuid and reason='monthly_grant' and ref_id=$2)`,
		profileID, freeRef).Scan(&balance, &sum, &rows); err != nil {
		t.Fatal(err)
	}
	if balance != 200 || sum != 200 || rows != 2 {
		t.Fatalf("balance=%d monthly sum=%d rows=%d, want 200/200/2", balance, sum, rows)
	}
	if granted, err := repo.GrantMonthlyCredits(ctx, profileID, 5, freeRef); err != nil || granted {
		t.Fatalf("same-cycle downgrade grant=%v error=%v", granted, err)
	}
}

func openJobsIntegrationDatabase(t *testing.T) *database.DB {
	t.Helper()
	databaseURL := strings.TrimSpace(os.Getenv("TEST_DATABASE_URL"))
	if databaseURL == "" {
		t.Skip("TEST_DATABASE_URL is not set")
	}
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	name, host := cfg.ConnConfig.Database, cfg.ConnConfig.Host
	loopback := host == "localhost" || net.ParseIP(host).IsLoopback()
	auditDatabase := loopback && (name == "linear_learn_audit" || name == "linear_learn_audit_integration")
	if !strings.Contains(strings.ToLower(name), "test") && !auditDatabase {
		t.Fatalf("refusing to use non-test database %q", cfg.ConnConfig.Database)
	}
	pool, err := pgxpool.NewWithConfig(context.Background(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	if err := database.Migrate(context.Background(), pool); err != nil {
		t.Fatal(err)
	}
	return database.NewDB(pool)
}

func assertEmailApplyDatabaseState(
	t *testing.T,
	ctx context.Context,
	db *database.DB,
	profileID string,
	applicationID string,
	wantStatus string,
	wantBalance int,
	wantLedger int,
	wantOperations int,
) {
	t.Helper()
	var status string
	if err := db.Pool().QueryRow(ctx, `
    select status from linear_job.jobtrace_applications where id=$1::uuid`, applicationID).Scan(&status); err != nil {
		t.Fatal(err)
	}
	var balance, ledger, operations int
	if err := db.Pool().QueryRow(ctx, `
    select coalesce((select balance from linear_job.jobtrace_apply_credits where profile_id=$1::uuid), 0),
           (select count(*)::int from linear_job.jobtrace_credit_ledger where profile_id=$1::uuid),
           (select count(*)::int from linear_job.jobtrace_email_apply_operations where application_id=$2::uuid)`,
		profileID, applicationID).Scan(&balance, &ledger, &operations); err != nil {
		t.Fatal(err)
	}
	if status != wantStatus || balance != wantBalance || ledger != wantLedger || operations != wantOperations {
		t.Fatalf("database status=%q balance=%d ledger=%d operations=%d; want %q/%d/%d/%d",
			status, balance, ledger, operations, wantStatus, wantBalance, wantLedger, wantOperations)
	}
}
