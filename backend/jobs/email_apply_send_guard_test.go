package jobs

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

type guardedEmailApplyStore struct {
	Store
	job         *JobDetail
	reason      string
	err         error
	quarantined bool
}

func (s *guardedEmailApplyStore) GetJob(context.Context, string) (*JobDetail, error) {
	return s.job, nil
}

func TestEmailApplyRechecksAgeBeforeSendingQueuedOperation(t *testing.T) {
	old := time.Now().Add(-31 * 24 * time.Hour)
	store := &guardedEmailApplyStore{job: &JobDetail{JobSummary: JobSummary{
		ID: testJobID, Status: "active", PostedAt: &old,
	}}}
	h := &Handler{repo: store}
	err := h.deliverEmailApplyOperation(context.Background(), EmailApplyOperation{
		State: "sending", JobID: testJobID, ProfileID: testProfileID,
		Subject: "Application", BodyText: "Please find my application attached.",
	}, time.Now)
	if !errors.Is(err, errEmailApplyNeedsReview) || !store.quarantined {
		t.Fatalf("error=%v quarantined=%v", err, store.quarantined)
	}
}

func (s *guardedEmailApplyStore) EmailApplySendReviewReason(context.Context, EmailApplyOperation) (string, error) {
	return s.reason, s.err
}

func (s *guardedEmailApplyStore) QuarantineEmailApply(context.Context, EmailApplyOperation, string) (bool, error) {
	s.quarantined = true
	return true, nil
}

func (s *guardedEmailApplyStore) RescheduleEmailApply(context.Context, EmailApplyOperation, time.Time, string) (bool, error) {
	return false, nil
}

func TestEmailApplyStopsBeforeProviderSendWhenStateOrLeaseChanged(t *testing.T) {
	for _, tc := range []struct {
		name, reason string
		err          error
		review       bool
	}{
		{"withdrawn", "application state changed", nil, true},
		{"closed posting", "job posting is no longer available", nil, true},
		{"lease changed", "", errEmailApplyLeaseChanged, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := &guardedEmailApplyStore{reason: tc.reason, err: tc.err}
			h := &Handler{repo: store}
			err := h.deliverEmailApplyOperation(context.Background(), EmailApplyOperation{State: "sending"}, time.Now)
			want := errEmailApplyPending
			if tc.review {
				want = errEmailApplyNeedsReview
			}
			if !errors.Is(err, want) || store.quarantined != tc.review {
				t.Fatalf("error=%v quarantined=%v", err, store.quarantined)
			}
		})
	}
}

func TestEmailApplySendGuardAndRefundPreserveLaterPipelineStages(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	for _, tc := range []struct {
		name, status, method, posting, want string
		sent                                bool
		hidden                              bool
	}{
		{"withdrawn", "withdrawn", "email", "active", "withdrawn", false, false},
		{"interviewing", "interviewing", "email", "active", "interviewing", false, false},
		{"offer", "offer", "email", "active", "offer", false, false},
		{"rejected", "rejected", "email", "active", "rejected", false, false},
		{"manual submission", "applied", "manual", "active", "applied", false, false},
		{"closed posting", "applied", "email", "gone", "saved", false, false},
		{"hidden posting", "applied", "email", "active", "saved", false, true},
		{"confirmed sent after withdrawal", "withdrawn", "email", "active", "withdrawn", true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			owner, company, job, app := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
			t.Cleanup(func() {
				bg := context.Background()
				_ = database.CleanProfileJobsData(bg, db.Pool(), owner)
				_, _ = db.Pool().Exec(bg, `delete from identity.users where id=$1::uuid`, owner)
				_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_companies where id=$1::uuid`, company)
			})
			if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, owner); err != nil {
				t.Fatal(err)
			}
			if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_companies (id, name, slug, ats_provider, board_token) values ($1::uuid, 'Send guard', $1, 'manual', $1)`, company); err != nil {
				t.Fatal(err)
			}
			if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_jobs (id, company_id, external_id, title) values ($1::uuid, $2::uuid, 'role', 'Backend Engineer')`, job, company); err != nil {
				t.Fatal(err)
			}
			if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_applications (id, profile_id, job_id, status) values ($1::uuid, $2::uuid, $3::uuid, 'saved')`, app, owner, job); err != nil {
				t.Fatal(err)
			}
			if _, err := repo.GrantMonthlyCredits(ctx, owner, 5, "calendar:2026-11"); err != nil {
				t.Fatal(err)
			}
			prepared, err := repo.PrepareEmailApply(ctx, EmailApplyPrepare{
				ProfileID: owner, ApplicationID: app, JobID: job,
				FromAddress: "ada@careers.example.invalid", ToAddress: "recruiter@example.invalid",
				Subject: "Backend Engineer application", BodyText: "Application", JobTitle: "Backend Engineer",
			})
			if err != nil || prepared.Operation == nil {
				t.Fatalf("prepare disposition=%s operationPresent=%v error=%v", prepared.Disposition, prepared.Operation != nil, err)
			}
			op := *prepared.Operation
			if reason, err := repo.EmailApplySendReviewReason(ctx, op); err != nil || reason != "" {
				t.Fatalf("valid send was blocked: reason=%q error=%v", reason, err)
			}
			stale := op
			stale.LeaseToken = "stale"
			if _, err := repo.EmailApplySendReviewReason(ctx, stale); !errors.Is(err, errEmailApplyLeaseChanged) {
				t.Fatalf("stale lease accepted: %v", err)
			}
			if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_email_apply_operations set lease_expires_at=now()-interval '1 second' where id=$1::uuid`, op.ID); err != nil {
				t.Fatal(err)
			}
			if _, err := repo.EmailApplySendReviewReason(ctx, op); !errors.Is(err, errEmailApplyLeaseChanged) {
				t.Fatalf("expired lease accepted: %v", err)
			}
			if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_email_apply_operations set lease_expires_at=now()+interval '5 minutes' where id=$1::uuid`, op.ID); err != nil {
				t.Fatal(err)
			}
			if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_applications set status=$2, apply_method=$3 where id=$1::uuid`, app, tc.status, tc.method); err != nil {
				t.Fatal(err)
			}
			if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_jobs set status=$2, hidden=$3 where id=$1::uuid`, job, tc.posting, tc.hidden); err != nil {
				t.Fatal(err)
			}
			h := &Handler{repo: repo}
			input := EmailApplyResolutionInput{OperationID: op.ID, ActorID: owner, Resolution: EmailApplyConfirmedNotSent, Note: "Verified no delivery in the local test."}
			balance := 5
			if tc.sent {
				held, err := repo.QuarantineEmailApply(ctx, op, "provider timed out after accepting the message")
				if err != nil || !held {
					t.Fatalf("uncertain delivery held = %v, error = %v", held, err)
				}
				input.Resolution = EmailApplyConfirmedSent
				input.ProviderID = "verified-local-provider-id"
				input.Note = "Verified earlier delivery in the local test."
				balance = 4
			} else {
				if err := h.deliverEmailApplyOperation(ctx, op, time.Now); !errors.Is(err, errEmailApplyNeedsReview) {
					t.Fatalf("changed application was not held: %v", err)
				}
				invalid := input
				invalid.Resolution = EmailApplyConfirmedSent
				if _, err := repo.ResolveEmailApply(ctx, invalid); !errors.Is(err, ErrEmailApplyResolutionConflict) {
					t.Fatalf("stopped email accepted as sent: %v", err)
				}
			}
			for attempt := 0; attempt < 2; attempt++ {
				result, err := repo.ResolveEmailApply(ctx, input)
				if err != nil || result.Balance != balance || result.ApplicationState != tc.want || result.AlreadyResolved != (attempt > 0) {
					t.Fatalf("resolution=%+v error=%v", result, err)
				}
			}
			if tc.sent {
				finalize, err := repo.PrepareEmailApply(ctx, EmailApplyPrepare{ApplicationID: app, ProfileID: owner})
				if err != nil || finalize.Disposition != EmailApplyFinalize || finalize.Operation == nil {
					t.Fatalf("could not finalize accepted email: disposition=%s error=%v", finalize.Disposition, err)
				}
				if err := h.deliverEmailApplyOperation(ctx, *finalize.Operation, time.Now); err != nil {
					t.Fatalf("accepted email could not finish recording: %v", err)
				}
			}
			current, err := repo.GetApplication(ctx, app, owner)
			if err != nil || current == nil || current.Status != tc.want {
				t.Fatalf("pipeline stage changed: %+v error=%v", current, err)
			}
		})
	}
}
