package jobs

import (
	"context"
	"errors"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

func (r *Repository) JobVisibleTo(ctx context.Context, jobID, profileID string) (bool, error) {
	jid, err := database.ParseUUID(jobID)
	if err != nil {
		return false, nil
	}
	var viewer pgtype.UUID
	if profileID != "" {
		if viewer, err = database.ParseUUID(profileID); err != nil {
			return false, nil
		}
	}
	var visible bool
	err = r.db.Pool().QueryRow(ctx, `
select not hidden and (owner_profile_id is null or coalesce(owner_profile_id = $2::uuid, false))
from linear_job.jobtrace_jobs where id = $1`, jid, viewer).Scan(&visible)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	return visible, err
}
