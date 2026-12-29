package jobs

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
)

func (r *Repository) ClaimStaleInProgressApplications(ctx context.Context, now time.Time, staleBefore, cooldownBefore time.Time, maxCount, limit int) ([]inProgressReminderRow, error) {
	if limit <= 0 || limit > 500 {
		limit = inProgressReminderBatchCap
	}
	if maxCount <= 0 {
		maxCount = inProgressReminderMaxCount
	}
	rows, err := r.db.Pool().Query(ctx, `
with due as (
  select id, in_progress_reminded_at, in_progress_reminder_count
  from jobs.jobtrace_applications a
  where status = 'in_progress'
    and jobs.application_history_reason(a) = ''
    and updated_at <= $2
    and (snoozed_until is null or snoozed_until <= $1)
    and in_progress_reminder_count < $4
    and (in_progress_reminded_at is null or in_progress_reminded_at <= $3)
  order by profile_id, updated_at asc, id
  limit $5
  for update skip locked
), updated as (
  update jobs.jobtrace_applications a
  set in_progress_reminded_at = $1,
      in_progress_reminder_count = a.in_progress_reminder_count + 1
  from due
  where a.id = due.id
  returning
    a.id::text,
    a.profile_id::text,
    coalesce(nullif(btrim(a.job_title), ''), 'Role'),
    coalesce(nullif(btrim(a.job_company), ''), ''),
    coalesce(a.in_progress_started_at, a.updated_at, a.created_at),
    a.updated_at,
    due.in_progress_reminded_at,
    due.in_progress_reminder_count
)
select * from updated
order by profile_id, updated_at asc, id`, now, staleBefore, cooldownBefore, maxCount, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]inProgressReminderRow, 0, 32)
	for rows.Next() {
		var row inProgressReminderRow
		var prevReminded pgtype.Timestamptz
		if err := rows.Scan(
			&row.ApplicationID,
			&row.ProfileID,
			&row.JobTitle,
			&row.JobCompany,
			&row.StartedAt,
			&row.UpdatedAt,
			&prevReminded,
			&row.PrevCount,
		); err != nil {
			return nil, err
		}
		row.PrevRemindedAt = pgTimestamptzPtr(prevReminded)
		out = append(out, row)
	}
	return out, rows.Err()
}

func (r *Repository) ReleaseInProgressReminderClaim(ctx context.Context, _ []string, prev []inProgressReminderRow) error {
	for _, row := range prev {
		if _, err := r.db.Pool().Exec(ctx, `
update jobs.jobtrace_applications
set in_progress_reminded_at = $2,
    in_progress_reminder_count = $3
where id = $1::uuid and profile_id = $4::uuid and status = 'in_progress'`,
			row.ApplicationID, row.PrevRemindedAt, row.PrevCount, row.ProfileID); err != nil {
			return err
		}
	}
	return nil
}
