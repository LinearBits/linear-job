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
    a.id::text as id,
    a.profile_id::text as profile_id,
    coalesce(nullif(btrim(a.job_title), ''), 'Role') as job_title,
    coalesce(nullif(btrim(a.job_company), ''), '') as job_company,
    coalesce(a.in_progress_started_at, a.updated_at, a.created_at) as started_at,
    a.updated_at as updated_at,
    due.in_progress_reminded_at as prev_reminded_at,
    due.in_progress_reminder_count as prev_count
)
select id, profile_id, job_title, job_company, started_at, updated_at, prev_reminded_at, prev_count
from updated
order by profile_id, updated_at asc, id`, now, staleBefore, cooldownBefore, maxCount, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]inProgressReminderRow, 0, 32)
	for rows.Next() {
		row := inProgressReminderRow{ClaimedAt: now}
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

func (r *Repository) ReleaseInProgressReminderClaim(ctx context.Context, ids []string, prev []inProgressReminderRow) error {
	if len(prev) == 0 {
		return nil
	}
	profileIDs := make([]string, len(prev))
	remindedAt := make([]*time.Time, len(prev))
	counts := make([]int, len(prev))
	for i, row := range prev {
		profileIDs[i] = row.ProfileID
		remindedAt[i] = row.PrevRemindedAt
		counts[i] = row.PrevCount
	}
	_, err := r.db.Pool().Exec(ctx, `
update jobs.jobtrace_applications a
set in_progress_reminded_at = u.reminded_at,
    in_progress_reminder_count = u.reminder_count
from unnest($1::uuid[], $2::uuid[], $3::timestamptz[], $4::int[])
  as u(id, profile_id, reminded_at, reminder_count)
where a.id = u.id and a.profile_id = u.profile_id and a.status = 'in_progress'
  and a.in_progress_reminded_at = $5 and a.in_progress_reminder_count = u.reminder_count + 1`,
		ids, profileIDs, remindedAt, counts, prev[0].ClaimedAt)
	return err
}
