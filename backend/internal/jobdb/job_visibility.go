package jobdb

import (
	"context"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

// JobVisibleTo reports whether viewer may reference jobID: a shared-catalog
// job, or the viewer's own private clip. A hidden row and another member's
// clip answer false, like a job that does not exist.
func JobVisibleTo(ctx context.Context, q postgres.DBTX, jobID, viewer pgtype.UUID) (bool, error) {
	var visible bool
	err := q.QueryRow(ctx, `
select not hidden and (owner_profile_id is null or coalesce(owner_profile_id = $2::uuid, false))
from jobs.jobtrace_jobs where id = $1`, jobID, viewer).Scan(&visible)
	if IsNoRows(err) {
		return false, nil
	}
	return visible, err
}
