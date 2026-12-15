package ingest

import (
	"context"
	"log/slog"
	"slices"
	"strings"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgtype"
)

const credibilityBatchSize = 1000

// RecomputeCredibility refreshes ghost scores and the user_reported flag.
// A posting's score rises as it ages even when no poll touches it (a feed
// role, a slow board) and whenever members report it. With ids it
// recomputes just those postings; otherwise every active posting, in pages.
// It returns how many rows changed.
func RecomputeCredibility(ctx context.Context, db *database.DB, ids []string) (int, error) {
	if db == nil {
		return 0, nil
	}
	var only []pgtype.UUID
	for _, id := range ids {
		if uid, err := database.ParseUUID(id); err == nil {
			only = append(only, uid)
		}
	}
	if len(ids) > 0 && len(only) == 0 {
		return 0, nil
	}
	changed := 0
	var after pgtype.UUID
	for {
		rows, err := loadCredibilityRows(ctx, db, after, only, credibilityBatchSize)
		if err != nil {
			return changed, err
		}
		var upIDs []pgtype.UUID
		var upScores []int32
		var upFlags []string
		for _, row := range rows {
			flags := reportedFlags(row.flags, row.reports)
			score := int32(credibilityScore(row.firstSeen, row.lastChanged, row.postedAt, flags, row.reports))
			if score == row.score && slices.Equal(flags, row.flags) {
				continue
			}
			upIDs = append(upIDs, row.id)
			upScores = append(upScores, score)
			upFlags = append(upFlags, strings.Join(flags, ","))
		}
		if len(upIDs) > 0 {
			if err := saveCredibility(ctx, db, upIDs, upScores, upFlags); err != nil {
				return changed, err
			}
			changed += len(upIDs)
		}
		if len(only) > 0 || len(rows) < credibilityBatchSize {
			return changed, nil
		}
		after = rows[len(rows)-1].id
		if ctx.Err() != nil {
			return changed, ctx.Err()
		}
	}
}

// recomputeCredibility is the credibility loop's pass.
func recomputeCredibility(ctx context.Context, db *database.DB) {
	n, err := RecomputeCredibility(ctx, db, nil)
	if err != nil {
		slog.Warn("jobs: credibility recompute failed", "error", err, "changed", n)
		return
	}
	if n > 0 {
		slog.Info("jobs: credibility recomputed", "changed", n)
	}
}
