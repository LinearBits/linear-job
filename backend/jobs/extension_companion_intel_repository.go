package jobs

import (
	"context"
	"strings"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func (r *Repository) ListRelatedApplicationsForCompany(ctx context.Context, profileID, company string, limit int) ([]extensionRelatedApplication, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 20 {
		limit = 5
	}
	trimmed := strings.TrimSpace(company)
	if trimmed == "" {
		return []extensionRelatedApplication{}, nil
	}
	escaped := likeEscaper.Replace(trimmed)
	rows, err := r.db.Pool().Query(ctx, `
select a.id::text, a.job_title, a.status, a.updated_at
from linear_job.jobtrace_applications a
where a.profile_id = $1::uuid
  and (
    lower(btrim(a.job_company)) = lower($2)
    or (char_length($2) >= 3 and a.job_company ilike '%' || $3 || '%')
  )
order by (lower(btrim(a.job_company)) = lower($2)) desc, a.updated_at desc, a.id desc
limit $4`, pid, trimmed, escaped, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]extensionRelatedApplication, 0, limit)
	for rows.Next() {
		var row extensionRelatedApplication
		if err := rows.Scan(&row.ID, &row.JobTitle, &row.Status, &row.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, row)
	}
	return out, rows.Err()
}
