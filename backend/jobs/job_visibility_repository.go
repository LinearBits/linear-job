package jobs

import (
	"context"

	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func (r *Repository) JobVisibleTo(ctx context.Context, jobID, profileID string) (bool, error) {
	jid, err := database.ParseUUID(jobID)
	if err != nil {
		return false, nil //nolint:nilerr // malformed UUID treated as not visible
	}
	var viewer pgtype.UUID
	if profileID != "" {
		if viewer, err = database.ParseUUID(profileID); err != nil {
			return false, nil //nolint:nilerr // malformed UUID treated as not visible
		}
	}
	return database.JobVisibleTo(ctx, r.db.Pool(), jid, viewer)
}
