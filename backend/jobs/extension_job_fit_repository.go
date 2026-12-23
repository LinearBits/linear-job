package jobs

import (
	"context"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func (r *Repository) ListWarmContactsAtCompany(ctx context.Context, profileID, companyName string, limit int) ([]extensionWarmContact, int, error) {
	empKey := normalizeEmployerKey(companyName)
	if empKey == "" {
		return nil, 0, nil
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, 0, err
	}
	if limit <= 0 || limit > 10 {
		limit = 3
	}
	rows, err := r.db.Pool().Query(ctx, `
select id::text, full_name, role, relationship, company_name
from linear_job.jobtrace_contacts
where profile_id = $1
order by updated_at desc
limit 250`, pid)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	matched := make([]extensionWarmContact, 0, limit)
	total := 0
	for rows.Next() {
		var c extensionWarmContact
		var cCompany string
		if err := rows.Scan(&c.ID, &c.FullName, &c.Role, &c.Relationship, &cCompany); err != nil {
			return nil, 0, err
		}
		if normalizeEmployerKey(cCompany) != empKey {
			continue
		}
		total++
		if len(matched) < limit {
			matched = append(matched, c)
		}
	}
	return matched, total, rows.Err()
}
