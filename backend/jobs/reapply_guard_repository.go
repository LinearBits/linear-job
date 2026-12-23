package jobs

import (
	"context"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgtype"
)

func (r *Repository) ListRecentSubmittedApplications(ctx context.Context, profileID string, since time.Time) ([]priorSubmittedRow, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select
  a.id::text,
  coalesce(a.job_id::text, ''),
  coalesce(nullif(a.canonical_url, ''), nullif(j.canonical_apply_url, ''), ''),
  coalesce(nullif(trim(a.job_company), ''), nullif(trim(c.name), ''), ''),
  coalesce(nullif(trim(a.job_title), ''), nullif(trim(j.title), ''), ''),
  a.status,
  coalesce(a.applied_at, a.created_at) as eff_at
from linear_job.jobtrace_applications a
left join linear_job.jobtrace_jobs j on j.id = a.job_id
left join linear_job.jobtrace_companies c on c.id = j.company_id
where a.profile_id = $1
  and a.status in ('applied', 'interviewing', 'offer', 'accepted', 'rejected', 'no_response')
  and coalesce(a.applied_at, a.created_at) >= $2
order by eff_at desc
limit 1000`, pid, since)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]priorSubmittedRow, 0, 32)
	for rows.Next() {
		var row priorSubmittedRow
		var jobID pgtype.Text
		if err := rows.Scan(&row.ID, &jobID, &row.CanonicalURL, &row.Company, &row.Title, &row.Status, &row.AppliedAt); err != nil {
			return nil, err
		}
		row.JobID = jobID.String
		out = append(out, row)
	}
	return out, rows.Err()
}
