package jobs

import (
	"context"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func (r *Repository) ListDueFollowUpContactRows(ctx context.Context, profileID string, horizon time.Time) ([]followUpContactRow, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select
  c.id::text,
  c.full_name,
  c.company_name,
  c.role,
  c.email,
  c.linkedin_url,
  c.relationship,
  coalesce(c.lead_status, 'new'),
  coalesce(c.next_follow_up_at, lt.follow_up_at) as due_at,
  coalesce(lt.summary, c.notes, ''),
  coalesce(la.id::text, ''),
  coalesce(la.title, ''),
  coalesce(la.status, '')
from linear_job.jobtrace_contacts c
left join lateral (
  select t.follow_up_at, t.summary, t.application_id
  from linear_job.jobtrace_contact_touches t
  where t.contact_id = c.id and t.profile_id = c.profile_id
    and t.follow_up_at is not null
  order by t.follow_up_at asc
  limit 1
) lt on true
left join lateral (
  select a.id, coalesce(nullif(trim(a.job_title), ''), 'Role') as title, a.status
  from linear_job.jobtrace_applications a
  left join linear_job.jobtrace_application_contacts ac on ac.application_id = a.id and ac.contact_id = c.id
  where a.profile_id = c.profile_id
    and a.status in ('saved', 'in_progress', 'applied', 'interviewing', 'offer')
    and (a.id = lt.application_id or ac.contact_id is not null or (c.company_name <> '' and lower(trim(a.job_company)) = lower(trim(c.company_name))))
  order by (a.id = lt.application_id) desc, (ac.contact_id is not null) desc, a.updated_at desc
  limit 1
) la on true
where c.profile_id = $1
  and coalesce(c.next_follow_up_at, lt.follow_up_at) is not null
  and coalesce(c.next_follow_up_at, lt.follow_up_at) <= $2
order by coalesce(c.next_follow_up_at, lt.follow_up_at) asc
limit $3`, pid, horizon, followUpContactLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]followUpContactRow, 0, 16)
	for rows.Next() {
		var row followUpContactRow
		if err := rows.Scan(
			&row.ContactID, &row.FullName, &row.CompanyName, &row.Role,
			&row.Email, &row.LinkedInURL, &row.Relationship, &row.LeadStatus,
			&row.DueAt, &row.Summary, &row.ApplicationID, &row.AppTitle, &row.AppStatus,
		); err != nil {
			return nil, err
		}
		out = append(out, row)
	}
	return out, rows.Err()
}
