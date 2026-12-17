package jobhub

import (
	"context"
	"errors"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

var errNoDatabase = errors.New("jobs: no database")

// CareerValue counts the member's tracked applications, the ones interviewing
// or at offer, and their live résumés, for billing's value prompts.
func (h *Hub) CareerValue(ctx context.Context, profileID string) (jobcontract.CareerValue, error) {
	var out jobcontract.CareerValue
	if h == nil || h.db == nil {
		return out, errNoDatabase
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return out, err
	}
	err = h.db.Pool().QueryRow(ctx, `
select
  count(*)::int,
  count(*) filter (where status = 'interviewing')::int,
  count(*) filter (where status in ('offer', 'accepted'))::int,
  (select count(*)::int from linear_job.resumes where owner_profile_id = $1 and deleted_at is null)
from linear_job.jobtrace_applications
where profile_id = $1`, pid).Scan(&out.TrackedApplications, &out.Interviewing, &out.Offers, &out.Resumes)
	return out, err
}

// dashboardMetricsQuery counts direct employer organizations, published direct
// postings, and member pipeline applications (crawled catalog polling retired).
const dashboardMetricsQuery = `
select
  (select count(*) from linear_job.employer_organizations)::int,
  (select count(*) from linear_job.employer_job_postings where status = 'published')::int,
  (select count(*) from linear_job.jobtrace_applications)::int`

// DashboardMetrics is the Jobs share of the admin dashboard KPIs.
func (h *Hub) DashboardMetrics(ctx context.Context) (jobcontract.DashboardMetrics, error) {
	var out jobcontract.DashboardMetrics
	if h == nil || h.db == nil {
		return out, errNoDatabase
	}
	err := h.db.Pool().QueryRow(ctx, dashboardMetricsQuery).Scan(
		&out.Companies, &out.ActiveJobs, &out.Applications,
	)
	return out, err
}
