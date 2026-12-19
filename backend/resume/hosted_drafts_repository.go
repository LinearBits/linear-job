package resume

import "context"

func (r *Repository) claimHostedDraftLease(ctx context.Context, resumeID, key, leaseID string) (bool, error) {
	tag, err := r.db.Pool().Exec(ctx, `
insert into linear_job.resume_hosted_draft_leases (resume_id, cache_key, lease_id, expires_at)
values ($1::uuid, $2, $3, now() + interval '2 minutes')
on conflict (resume_id, cache_key) do update set lease_id = excluded.lease_id, expires_at = excluded.expires_at
where resume_hosted_draft_leases.expires_at <= now()`, resumeID, key, leaseID)
	return tag.RowsAffected() == 1, err
}

func (r *Repository) releaseHostedDraftLease(ctx context.Context, resumeID, key, leaseID string) error {
	_, err := r.db.Pool().Exec(ctx, `
delete from linear_job.resume_hosted_draft_leases
where resume_id = $1::uuid and cache_key = $2 and lease_id = $3`, resumeID, key, leaseID)
	return err
}
