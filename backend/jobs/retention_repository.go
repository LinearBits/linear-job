package jobs

import (
	"context"
	"errors"
)

// retentionBatch bounds each delete so one pass never holds a long lock.
const retentionBatch = 5000

// retentionDeletes remove rows that no longer do anything: OAuth codes and
// tokens a week past expiry (a revoked token that has not expired stays, so
// a replayed refresh is still caught), clients no one connected within a
// week of registering, usage rows older than every daily window, and gone
// catalog jobs past 90 days that nothing user-facing references.
var retentionDeletes = []string{
	`delete from jobs.jobtrace_oauth_codes where ctid in (
  select ctid from jobs.jobtrace_oauth_codes
   where expires_at < now() - interval '7 days' limit $1)`,
	`delete from jobs.jobtrace_oauth_tokens where ctid in (
  select ctid from jobs.jobtrace_oauth_tokens
   where greatest(access_expires_at, coalesce(refresh_expires_at, access_expires_at)) < now() - interval '7 days'
   limit $1)`,
	`delete from jobs.jobtrace_oauth_clients where ctid in (
  select c.ctid from jobs.jobtrace_oauth_clients c
   where c.created_at < now() - interval '7 days'
     and not exists (select 1 from jobs.jobtrace_oauth_codes k where k.client_id = c.client_id)
     and not exists (select 1 from jobs.jobtrace_oauth_tokens t where t.client_id = c.client_id)
   limit $1)`,
	`delete from jobs.jobtrace_usage_events where ctid in (
  select ctid from jobs.jobtrace_usage_events
   where created_at < now() - interval '7 days' limit $1)`,
	`delete from jobs.jobtrace_jobs where ctid in (
  select j.ctid from jobs.jobtrace_jobs j
   where j.status = 'gone'
     and j.owner_profile_id is null
     and coalesce(j.disappeared_at, j.last_seen_at) < now() - interval '90 days'
     and not exists (select 1 from jobs.jobtrace_jobs c where c.canonical_job_id = j.id)
     and not exists (select 1 from jobs.employer_application_submissions x where x.catalog_job_id = j.id)
     and not exists (select 1 from jobs.employer_job_postings x where x.catalog_job_id = j.id)
     and not exists (select 1 from jobs.jobtrace_ai_apply_runs x where x.job_id = j.id)
     and not exists (select 1 from jobs.jobtrace_application_discovery x where x.matched_job_id = j.id)
     and not exists (select 1 from jobs.jobtrace_applications x where x.job_id = j.id)
     and not exists (select 1 from jobs.jobtrace_bookmarks x where x.job_id = j.id)
     and not exists (select 1 from jobs.jobtrace_cover_letters x where x.job_id = j.id)
     and not exists (select 1 from jobs.jobtrace_email_apply_operations x where x.job_id = j.id)
     and not exists (select 1 from jobs.jobtrace_email_threads x where x.job_id = j.id)
     and not exists (select 1 from jobs.jobtrace_imports x where x.job_id = j.id)
     and not exists (select 1 from jobs.jobtrace_interview_events x where x.job_id = j.id)
     and not exists (select 1 from jobs.jobtrace_mock_interviews x where x.job_id = j.id)
     and not exists (select 1 from jobs.jobtrace_notifications x where x.job_id = j.id)
     and not exists (select 1 from jobs.jobtrace_salary_history x where x.job_id = j.id)
     and not exists (select 1 from jobs.resume_variants x where x.job_id = j.id)
   limit $1)`,
}

// PruneExpiredRecords runs every retention delete once.
func (r *Repository) PruneExpiredRecords(ctx context.Context) error {
	var errs []error
	for _, stmt := range retentionDeletes {
		if _, err := r.db.Pool().Exec(ctx, stmt, retentionBatch); err != nil {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}
