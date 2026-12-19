package jobs

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
)

// AdminKPIs aggregates the lean Jobs operator dashboard in one round trip.
func (r *Repository) AdminKPIs(ctx context.Context) (JobsKPIs, error) {
	var k JobsKPIs
	k.GeneratedAt = time.Now().UTC()
	err := r.db.Pool().QueryRow(ctx, `
select
  (select count(*) from linear_job.jobtrace_applications)::int,
  (select count(*) from linear_job.jobtrace_applications where created_at >= now() - interval '7 days')::int,
  (select count(*) from linear_job.resumes where deleted_at is null)::int,
  (select count(*) from linear_job.jobtrace_extension_tokens where revoked_at is null and expires_at > now())::int,
  (select count(*) from linear_job.employer_organizations)::int,
  (select count(*) from linear_job.employer_organizations where verification_status in ('verified', 'manual_verified'))::int,
  (select count(*) from linear_job.employer_organizations where verification_status = 'manual_pending')::int,
  (select count(*) from linear_job.employer_job_postings where status = 'published')::int,
  (select count(*) from linear_job.employer_application_submissions where submitted_at >= now() - interval '7 days')::int,
  (select coalesce(-sum(delta) filter (where delta < 0), 0) from linear_job.jobtrace_credit_ledger where created_at >= now() - interval '30 days')::int,
  (select coalesce(sum(delta) filter (where delta > 0), 0) from linear_job.jobtrace_credit_ledger where created_at >= now() - interval '30 days')::int,
  (select count(*) from linear_job.notification_email_outbox where delivered_at is null and dead_lettered_at is null and suppressed_at is null)::int,
  (select count(*) from linear_job.notification_email_outbox where dead_lettered_at is not null)::int,
  (select count(*) from linear_job.jobtrace_email_forward_outbox where delivered_at is null)::int,
  (select count(*) from linear_job.jobtrace_email_forward_outbox where delivered_at is null and attempts >= $1)::int,
  (select count(*) from linear_job.jobtrace_email_apply_operations where state = 'needs_review' and completed_at is null)::int`,
		forwardStuckAttempts,
	).Scan(
		&k.Candidates.Applications, &k.Candidates.Applications7d, &k.Candidates.Resumes,
		&k.Candidates.ActiveExtensionTokens,
		&k.Employers.Organizations, &k.Employers.Verified, &k.Employers.ManualPending,
		&k.Employers.PublishedPostings, &k.Employers.Submissions7d,
		&k.Credits.Spent30d, &k.Credits.Granted30d,
		&k.Outbox.NotificationPending, &k.Outbox.NotificationDead,
		&k.Outbox.ForwardPending, &k.Outbox.ForwardStuck, &k.Outbox.EmailApplyNeedsReview,
	)
	if err != nil {
		return JobsKPIs{}, fmt.Errorf("jobs kpis: %w", err)
	}
	return k, nil
}

// RevokeExtensionTokenForAdmin revokes an active Job Companion token by ID.
func (r *Repository) RevokeExtensionTokenForAdmin(ctx context.Context, id pgtype.UUID) (bool, error) {
	tag, err := r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_extension_tokens set revoked_at = now()
where id = $1 and revoked_at is null`, id)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

// ListPendingEmployerVerifications lists employers awaiting manual verification.
func (r *Repository) ListPendingEmployerVerifications(ctx context.Context) ([]PendingVerification, error) {
	rows, err := r.db.Pool().Query(ctx, `
select id::text, name, claimed_domain, verification_status, updated_at
from linear_job.employer_organizations
where verification_status = 'manual_pending'
order by updated_at
limit 200`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PendingVerification{}
	for rows.Next() {
		var v PendingVerification
		if err := rows.Scan(&v.OrganizationID, &v.Name, &v.ClaimedDomain, &v.Status, &v.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}
