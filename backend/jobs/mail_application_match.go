package jobs

import (
	"context"
	"strings"
	"unicode"

	"github.com/LinearBits/linear-job/internal/applymail"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func mailMatchText(text string) string {
	return " " + strings.Join(strings.FieldsFunc(strings.ToLower(text), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r) && r != '+' && r != '#'
	}), " ") + " "
}

func applicationForMail(apps []Application, subject, body string) *Application {
	text := mailMatchText(subject + "\n" + body)
	var match *Application
	for i := range apps {
		title, company := mailMatchText(apps[i].JobTitle), mailMatchText(apps[i].JobCompany)
		if len(strings.TrimSpace(title)) < 8 || len(strings.TrimSpace(company)) < 3 ||
			!strings.Contains(text, title) || !strings.Contains(text, company) {
			continue
		}
		if match != nil {
			return nil
		}
		match = &apps[i]
	}
	return match
}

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
