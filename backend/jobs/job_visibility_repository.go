package jobs

import (
	"context"

	database "github.com/LinearBits/linear-job/internal/jobdb"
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
	return database.JobVisibleTo(ctx, r.db.Pool(), jid, viewer)
}
