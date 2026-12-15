package jobhub

import (
	"context"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// LinkOwnership answers whether a Learn scheduling link may reference a Jobs
// row. It reads linear_job directly: Jobs and Calendly share one database.
type LinkOwnership struct{ DB *database.DB }

// OwnsApplication reports whether applicationID is ownerID's own pipeline row.
func (o LinkOwnership) OwnsApplication(ctx context.Context, ownerID, applicationID string) (bool, error) {
	owner, ok := database.ResourceUUID(ownerID)
	if !ok || o.DB == nil {
		return false, nil
	}
	id, ok := database.ResourceUUID(applicationID)
	if !ok {
		return false, nil
	}
	var owns bool
	err := o.DB.Pool().QueryRow(ctx, `
select exists (
  select 1 from linear_job.jobtrace_applications
  where id = $1::uuid and profile_id = $2::uuid
)`, id, owner).Scan(&owns)
	return owns, err
}

// OwnsJob reports whether ownerID may link jobID: the caller tracks the job in
// their pipeline, or is an active member of the employer that posted it.
func (o LinkOwnership) OwnsJob(ctx context.Context, ownerID, jobID string) (bool, error) {
	owner, ok := database.ResourceUUID(ownerID)
	if !ok || o.DB == nil {
		return false, nil
	}
	id, ok := database.ResourceUUID(jobID)
	if !ok {
		return false, nil
	}
	var owns bool
	err := o.DB.Pool().QueryRow(ctx, `
select exists (
  select 1 from linear_job.jobtrace_applications
  where job_id = $1::uuid and profile_id = $2::uuid
) or exists (
  select 1
  from linear_job.employer_job_postings p
  join linear_job.employer_memberships m on m.organization_id = p.organization_id
  where p.catalog_job_id = $1::uuid and m.profile_id = $2::uuid and m.status = 'active'
)`, id, owner).Scan(&owns)
	return owns, err
}
