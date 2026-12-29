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
  (select count(*) from jobs.jobtrace_applications)::int,
  (select count(*) from jobs.jobtrace_applications where created_at >= now() - interval '7 days')::int,
  (select count(*) from jobs.resumes where deleted_at is null)::int,
  (select count(*) from jobs.jobtrace_extension_tokens where revoked_at is null and expires_at > now())::int,
  (select count(*) from jobs.employer_organizations)::int,
  (select count(*) from jobs.employer_organizations where verification_status in ('verified', 'manual_verified'))::int,
  (select count(*) from jobs.employer_organizations where verification_status = 'manual_pending')::int,
  (select count(*) from jobs.employer_job_postings where status = 'published')::int,
  (select count(*) from jobs.employer_application_submissions where submitted_at >= now() - interval '7 days')::int,
  (select coalesce(-sum(delta) filter (where delta < 0), 0) from jobs.jobtrace_credit_ledger where created_at >= now() - interval '30 days')::int,
  (select coalesce(sum(delta) filter (where delta > 0), 0) from jobs.jobtrace_credit_ledger where created_at >= now() - interval '30 days')::int,
  (select count(*) from jobs.notification_email_outbox where delivered_at is null and dead_lettered_at is null and suppressed_at is null)::int,
  (select count(*) from jobs.notification_email_outbox where dead_lettered_at is not null)::int,
  (select count(*) from jobs.jobtrace_email_forward_outbox where delivered_at is null)::int,
  (select count(*) from jobs.jobtrace_email_forward_outbox where delivered_at is null and attempts >= $1)::int,
  (select count(*) from jobs.jobtrace_email_apply_operations where state = 'needs_review' and completed_at is null)::int,
  (select count(*) from jobs.jobtrace_ai_apply_runs where status = 'queued')::int,
  (select count(*) from jobs.jobtrace_ai_apply_runs where status = 'running' and (lease_expires_at is null or lease_expires_at > now()))::int,
  (select count(*) from jobs.jobtrace_ai_apply_runs where status = 'needs_user')::int,
  (select count(*) from jobs.jobtrace_ai_apply_runs where status = 'failed' and coalesce(finished_at, updated_at) >= now() - interval '24 hours')::int,
  (select count(*) from jobs.jobtrace_ai_apply_runs where status = 'submitted' and coalesce(finished_at, updated_at) >= now() - interval '24 hours')::int,
  (select count(*) from jobs.jobtrace_ai_apply_site_pacing where cooldown_until > now())::int`,
		forwardStuckAttempts,
	).Scan(
		&k.Candidates.Applications, &k.Candidates.Applications7d, &k.Candidates.Resumes,
		&k.Candidates.ActiveExtensionTokens,
		&k.Employers.Organizations, &k.Employers.Verified, &k.Employers.ManualPending,
		&k.Employers.PublishedPostings, &k.Employers.Submissions7d,
		&k.Credits.Spent30d, &k.Credits.Granted30d,
		&k.Outbox.NotificationPending, &k.Outbox.NotificationDead,
		&k.Outbox.ForwardPending, &k.Outbox.ForwardStuck, &k.Outbox.EmailApplyNeedsReview,
		&k.AIApply.Queued, &k.AIApply.Running, &k.AIApply.NeedsUser,
		&k.AIApply.Failed24h, &k.AIApply.Submitted24h, &k.AIApply.ActiveCooldowns,
	)
	if err != nil {
		return JobsKPIs{}, fmt.Errorf("jobs kpis: %w", err)
	}
	return k, nil
}

// RevokeExtensionTokenForAdmin revokes an active Job Companion token by ID.
func (r *Repository) RevokeExtensionTokenForAdmin(ctx context.Context, id pgtype.UUID) (bool, error) {
	tag, err := r.db.Pool().Exec(ctx, `
update jobs.jobtrace_extension_tokens set revoked_at = now()
where id = $1 and revoked_at is null`, id)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

// ListPendingEmployerVerifications pages employers awaiting manual verification.
func (r *Repository) ListPendingEmployerVerifications(ctx context.Context, limit, offset int) ([]PendingVerification, int, error) {
	var total int
	if err := r.db.Pool().QueryRow(ctx, `
select count(*)::int from jobs.employer_organizations
where verification_status = 'manual_pending'`).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select id::text, name, claimed_domain, verification_status, updated_at
from jobs.employer_organizations
where verification_status = 'manual_pending'
order by updated_at
limit $1 offset $2`, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := []PendingVerification{}
	for rows.Next() {
		var v PendingVerification
		if err := rows.Scan(&v.OrganizationID, &v.Name, &v.ClaimedDomain, &v.Status, &v.UpdatedAt); err != nil {
			return nil, 0, err
		}
		out = append(out, v)
	}
	return out, total, rows.Err()
}
