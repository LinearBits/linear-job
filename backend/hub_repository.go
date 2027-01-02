package jobhub

import (
	"context"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func queryCareerValue(ctx context.Context, db *database.DB, pid pgtype.UUID) (jobcontract.CareerValue, error) {
	if db == nil || db.Pool() == nil {
		return jobcontract.CareerValue{}, nil
	}
	var out jobcontract.CareerValue
	err := db.Pool().QueryRow(ctx, `
select
  count(*)::int,
  count(*) filter (where status = 'interviewing')::int,
  count(*) filter (where status in ('offer', 'accepted'))::int,
  (select count(*)::int from jobs.resumes where owner_profile_id = $1 and deleted_at is null)
from jobs.jobtrace_applications
where profile_id = $1`, pid).Scan(&out.TrackedApplications, &out.Interviewing, &out.Offers, &out.Resumes)
	return out, err
}

// dashboardMetricsQuery counts direct employer organizations, published direct
// postings, and member pipeline applications (crawled catalog polling retired).
const dashboardMetricsQuery = `
select
  (select count(*) from jobs.employer_organizations)::int,
  (select count(*) from jobs.employer_job_postings where status = 'published')::int,
  (select count(*) from jobs.jobtrace_applications)::int`

func queryDashboardMetrics(ctx context.Context, db *database.DB) (jobcontract.DashboardMetrics, error) {
	if db == nil || db.Pool() == nil {
		return jobcontract.DashboardMetrics{}, nil
	}
	var out jobcontract.DashboardMetrics
	err := db.Pool().QueryRow(ctx, dashboardMetricsQuery).Scan(
		&out.Companies, &out.ActiveJobs, &out.Applications,
	)
	return out, err
}

func queryOwnsApplication(ctx context.Context, db *database.DB, id, owner pgtype.UUID) (bool, error) {
	if db == nil || db.Pool() == nil {
		return false, nil
	}
	var owns bool
	err := db.Pool().QueryRow(ctx, `
select exists (
  select 1 from jobs.jobtrace_applications
  where id = $1::uuid and profile_id = $2::uuid
)`, id, owner).Scan(&owns)
	return owns, err
}

func queryOwnsJob(ctx context.Context, db *database.DB, id, owner pgtype.UUID) (bool, error) {
	if db == nil || db.Pool() == nil {
		return false, nil
	}
	var owns bool
	err := db.Pool().QueryRow(ctx, `
select exists (
  select 1 from jobs.jobtrace_applications
  where job_id = $1::uuid and profile_id = $2::uuid
) or exists (
  select 1
  from jobs.employer_job_postings p
  join jobs.employer_memberships m on m.organization_id = p.organization_id
  where p.catalog_job_id = $1::uuid and m.profile_id = $2::uuid and m.status = 'active'
)`, id, owner).Scan(&owns)
	return owns, err
}

func queryCareerSearchEntities(ctx context.Context, db *database.DB, uid pgtype.UUID, q, pat string, limit int) ([]CareerSearchHit, error) {
	if db == nil || db.Pool() == nil {
		return []CareerSearchHit{}, nil
	}
	// Planned for this text: two letters hold no trigram, and a plan shared by all
	// searches would walk both indexes for them.
	rows, err := db.Pool().Query(ctx, careerSearchSQL, pgx.QueryExecModeCacheDescribe, uid, q, pat, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]CareerSearchHit, 0, limit)
	for rows.Next() {
		var hit CareerSearchHit
		if err := rows.Scan(&hit.Kind, &hit.ID, &hit.Title, &hit.Subtitle, &hit.Score); err != nil {
			return nil, err
		}
		hit.URL = careerSearchHitURL(hit.Kind, hit.ID, hit.Title)
		out = append(out, hit)
	}
	return out, rows.Err()
}
