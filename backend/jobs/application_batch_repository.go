package jobs

import (
	"context"
	"fmt"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgtype"
)

// ListApplicationsByIDs refreshes a burst of tracker changes in one lookup.
func (r *Repository) ListApplicationsByIDs(ctx context.Context, profileID string, ids []string) ([]Application, error) {
	const query = applicationSelectSQL + `
where a.profile_id = $1 and a.id = any($2::uuid[])`
	return r.listApplicationsByIDs(ctx, query, profileID, ids)
}

func (r *Repository) listApplicationsByIDs(ctx context.Context, query, profileID string, rawIDs []string) ([]Application, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	ids := make([]pgtype.UUID, 0, len(rawIDs))
	for _, raw := range rawIDs {
		if id, ok := database.ResourceUUID(raw); ok {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return []Application{}, nil
	}
	rows, err := r.db.Pool().Query(ctx, query, pid, ids)
	if err != nil {
		return nil, fmt.Errorf("application lookup: %w", err)
	}
	out, err := scanApplicationRows(rows, len(ids))
	if err != nil {
		return nil, fmt.Errorf("application lookup: %w", err)
	}
	r.attachApplicationsLeadFields(ctx, out)
	return out, nil
}
