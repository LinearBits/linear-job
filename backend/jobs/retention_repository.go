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
// week of registering, and usage rows older than every daily window.
var retentionDeletes = []string{
	`delete from linear_job.jobtrace_oauth_codes where ctid in (
  select ctid from linear_job.jobtrace_oauth_codes
   where expires_at < now() - interval '7 days' limit $1)`,
	`delete from linear_job.jobtrace_oauth_tokens where ctid in (
  select ctid from linear_job.jobtrace_oauth_tokens
   where greatest(access_expires_at, coalesce(refresh_expires_at, access_expires_at)) < now() - interval '7 days'
   limit $1)`,
	`delete from linear_job.jobtrace_oauth_clients where ctid in (
  select c.ctid from linear_job.jobtrace_oauth_clients c
   where c.created_at < now() - interval '7 days'
     and not exists (select 1 from linear_job.jobtrace_oauth_codes k where k.client_id = c.client_id)
     and not exists (select 1 from linear_job.jobtrace_oauth_tokens t where t.client_id = c.client_id)
   limit $1)`,
	`delete from linear_job.jobtrace_usage_events where ctid in (
  select ctid from linear_job.jobtrace_usage_events
   where created_at < now() - interval '7 days' limit $1)`,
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
