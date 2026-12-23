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
	return queryOwnsApplication(ctx, o.DB, id, owner)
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
	return queryOwnsJob(ctx, o.DB, id, owner)
}
