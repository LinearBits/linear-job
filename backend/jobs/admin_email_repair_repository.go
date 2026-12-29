package jobs

import (
	"context"

	"github.com/jackc/pgx/v5"
)

// RepairCanceledRetryingEmailApplies moves any email AI Apply run that was
// canceled while its delivery was still retrying into needs_user/needs_review
// so operators and candidates can safely resolve it (MISSING_FEATURES #160).
func (r *Repository) RepairCanceledRetryingEmailApplies(ctx context.Context) (int, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	rows, err := tx.Query(ctx, `
select o.id::text, o.application_id::text, o.profile_id::text, r.id::text
from jobs.jobtrace_email_apply_operations o
join jobs.jobtrace_ai_apply_runs r on r.application_id = o.application_id and r.profile_id = o.profile_id
where r.channel = 'email'
  and r.status = 'canceled'
  and o.completed_at is null
  and o.state not in ('needs_review', 'sent')
  and (o.lease_token = '' or coalesce(o.lease_expires_at <= now(), true))
for update of o skip locked`)
	if err != nil {
		return 0, err
	}
	type pair struct {
		opID, appID, profileID, runID string
	}
	var pairs []pair
	for rows.Next() {
		var p pair
		if err := rows.Scan(&p.opID, &p.appID, &p.profileID, &p.runID); err != nil {
			rows.Close()
			return 0, err
		}
		pairs = append(pairs, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}
	repaired := 0
	for _, p := range pairs {
		if _, err := tx.Exec(ctx, `
update jobs.jobtrace_email_apply_operations
set state = 'needs_review', lease_token = '', lease_expires_at = null,
    last_error = 'repaired: run was canceled while delivery was retrying', updated_at = now()
where id = $1::uuid and completed_at is null`, p.opID); err != nil {
			return 0, err
		}
		tag, err := tx.Exec(ctx, `
update jobs.jobtrace_ai_apply_runs
set status = 'needs_user', reason = 'email-review', updated_at = now()
where id = $1::uuid and profile_id = $2::uuid and status = 'canceled'`, p.runID, p.profileID)
		if err != nil && err != pgx.ErrNoRows {
			return 0, err
		}
		if tag.RowsAffected() > 0 {
			repaired++
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	return repaired, nil
}
