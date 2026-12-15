package ingest

import (
	"context"

	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

// A selected pair inherits rich fields. Bulk expiry only carries over trusted dates.
func mergeJobIdentity(ctx context.Context, q *postgres.Queries, winner, old pgtype.UUID) error {
	if winner == old {
		return nil
	}
	if err := q.MergeJobRichFieldsToCanonical(ctx, postgres.MergeJobRichFieldsToCanonicalParams{
		WinnerID: winner, SourceID: old,
	}); err != nil {
		return err
	}
	return q.RepointJobIdentity(ctx, postgres.RepointJobIdentityParams{WinnerID: winner, OldID: old})
}

func promoteSiblingsOfClosedPrimaries(ctx context.Context, tx pgx.Tx) error {
	return postgres.New(tx).RepointJobIdentity(ctx, postgres.RepointJobIdentityParams{PromoteClosed: true})
}
