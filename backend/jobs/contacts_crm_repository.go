package jobs

import (
	"context"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgtype"
)

func (r *Repository) ListContactTouchSummary(ctx context.Context, profileID string) (map[string]contactTouchAgg, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select
  contact_id::text,
  count(*)::int,
  max(occurred_at),
  min(follow_up_at) filter (where follow_up_at is not null and follow_up_at >= now() - interval '30 days')
from linear_job.jobtrace_contact_touches
where profile_id = $1
group by contact_id`, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]contactTouchAgg{}
	for rows.Next() {
		var cid string
		var agg contactTouchAgg
		var lastAt, nextAt pgtype.Timestamptz
		if err := rows.Scan(&cid, &agg.TouchCount, &lastAt, &nextAt); err != nil {
			return nil, err
		}
		agg.LastTouchAt = pgTimestamptzPtr(lastAt)
		agg.NextFollowUpAt = pgTimestamptzPtr(nextAt)
		out[cid] = agg
	}
	return out, rows.Err()
}

func (r *Repository) ListOpenApplicationsForNetwork(ctx context.Context, profileID string) ([]NetworkApplicationMatch, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select
  a.id::text,
  coalesce(nullif(trim(a.job_title), ''), nullif(trim(j.title), ''), 'Role'),
  coalesce(nullif(trim(a.job_company), ''), nullif(trim(c.name), ''), ''),
  a.status
from linear_job.jobtrace_applications a
left join linear_job.jobtrace_jobs j on j.id = a.job_id
left join linear_job.jobtrace_companies c on c.id = j.company_id
where a.profile_id = $1
  and a.status in ('saved', 'applied', 'interviewing', 'offer')
order by a.updated_at desc
limit 500`, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]NetworkApplicationMatch, 0, 32)
	for rows.Next() {
		var m NetworkApplicationMatch
		if err := rows.Scan(&m.ApplicationID, &m.Title, &m.Company, &m.Status); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}
