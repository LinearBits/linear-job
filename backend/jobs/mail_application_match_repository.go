package jobs

import (
	"context"

	"github.com/LinearBits/linear-job/internal/applymail"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func (r *Repository) FindApplicationForInboundMail(ctx context.Context, profileID, subject, body string) (*Application, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select a.id::text, coalesce(a.job_id::text, ''),
  coalesce(nullif(a.job_title, ''), j.title, ''),
  coalesce(nullif(a.job_company, ''), c.name, '')
from linear_job.jobtrace_applications a
left join linear_job.jobtrace_jobs j on j.id = a.job_id
left join linear_job.jobtrace_companies c on c.id = j.company_id
where a.profile_id = $1 and a.updated_at > now() - interval '180 days'
order by a.updated_at desc, a.id desc
limit 201`, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	apps := make([]Application, 0)
	for rows.Next() {
		var app Application
		if err := rows.Scan(&app.ID, &app.JobID, &app.JobTitle, &app.JobCompany); err != nil {
			return nil, err
		}
		apps = append(apps, app)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(apps) > 200 {
		return nil, nil
	}
	return applicationForMail(apps, subject, body), nil
}

func (r *Repository) MatchInboundApplication(ctx context.Context, profileID, subject, body string) (*applymail.InboundApplication, error) {
	matched, err := r.FindApplicationForInboundMail(ctx, profileID, subject, body)
	if err != nil || matched == nil {
		return nil, err
	}
	return &applymail.InboundApplication{
		ID:    matched.ID,
		JobID: matched.JobID,
	}, nil
}
