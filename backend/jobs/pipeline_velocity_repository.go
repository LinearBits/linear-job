package jobs

import (
	"context"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgtype"
)

func (r *Repository) QueryPipelineVelocityData(ctx context.Context, profileID string, since time.Time) ([]velocityAppRow, []velocityTransitionRow, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, nil, err
	}
	appRows, err := r.db.Pool().Query(ctx, `
select
  a.id::text,
  coalesce(a.job_id::text, ''),
  coalesce(nullif(trim(a.job_company), ''), nullif(trim(c.name), ''), 'Unknown employer'),
  a.status,
  a.applied_at,
  a.created_at,
  coalesce(a.stage_entered_at, a.pipeline_activity_at, a.applied_at, a.created_at),
  ms.score,
  coalesce((
    select r.channel
    from linear_job.jobtrace_ai_apply_runs r
    where r.application_id = a.id and r.profile_id = a.profile_id and r.status = 'submitted'
    order by r.finished_at desc nulls last, r.created_at desc
    limit 1
  ), ''),
  coalesce(nullif(a.employment_type, ''), coalesce(j.employment_type, '')),
  coalesce(a.lead_source, ''),
  (exists (select 1 from linear_job.jobtrace_application_contacts ac where ac.application_id = a.id)
   or exists (select 1 from linear_job.jobtrace_application_events e where e.application_id = a.id and e.profile_id = a.profile_id and e.kind = 'outreach'))
from linear_job.jobtrace_applications a
left join linear_job.jobtrace_jobs j on j.id = a.job_id
left join linear_job.jobtrace_companies c on c.id = j.company_id
left join linear_job.jobtrace_match_scores ms on ms.job_id = a.job_id and ms.resume_id = a.resume_id
where a.profile_id = $1
  and coalesce(a.applied_at, a.created_at) >= $2
order by a.created_at desc
limit 5000`, pid, since)
	if err != nil {
		return nil, nil, err
	}
	defer appRows.Close()

	apps := make([]velocityAppRow, 0, 128)
	for appRows.Next() {
		var row velocityAppRow
		var appliedAt pgtype.Timestamptz
		var score pgtype.Int4
		if err := appRows.Scan(&row.ID, &row.JobID, &row.Company, &row.Status, &appliedAt, &row.CreatedAt, &row.StageEnteredAt, &score, &row.AIChannel, &row.EmploymentType, &row.LeadSource, &row.HasOutreach); err != nil {
			return nil, nil, err
		}
		row.AppliedAt = pgTimestamptzPtr(appliedAt)
		if score.Valid {
			v := int(score.Int32)
			row.MatchScore = &v
		}
		apps = append(apps, row)
	}
	if err := appRows.Err(); err != nil {
		return nil, nil, err
	}

	evRows, err := r.db.Pool().Query(ctx, `
select e.application_id::text, coalesce(e.from_status, ''), coalesce(e.to_status, ''), e.created_at
from linear_job.jobtrace_application_events e
join linear_job.jobtrace_applications a on a.id = e.application_id
where e.profile_id = $1
  and e.kind in ('stage_change', 'status_change')
  and coalesce(a.applied_at, a.created_at) >= $2
order by e.application_id, e.created_at asc
limit 20000`, pid, since)
	if err != nil {
		return nil, nil, err
	}
	defer evRows.Close()

	transitions := make([]velocityTransitionRow, 0, 256)
	for evRows.Next() {
		var tr velocityTransitionRow
		if err := evRows.Scan(&tr.ApplicationID, &tr.FromStatus, &tr.ToStatus, &tr.CreatedAt); err != nil {
			return nil, nil, err
		}
		transitions = append(transitions, tr)
	}
	return apps, transitions, evRows.Err()
}
