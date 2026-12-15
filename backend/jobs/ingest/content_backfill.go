package ingest

import (
	"context"
	"log/slog"
	"slices"
	"strings"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/jobs/policyrules"
	"github.com/jackc/pgx/v5/pgtype"
)

const contentBackfillBatch = 500

// restrictedDetails are the sponsorship_details values ingest stores when a
// posting's text names a clearance or citizenship requirement.
var restrictedDetails = []string{"no_sponsorship_clearance", "clearance_or_citizenship"}

// contentRow is a stored posting the content backfill rewrites.
type contentRow struct {
	id           pgtype.UUID
	title        string
	description  string
	restrictions []string
}

// BackfillPostingContent brings rows stored before ingest kept excerpts and
// requirement codes up to date, a batch at a time, so no statement holds
// jobtrace_jobs for long:
//   - a link-out source's row that still holds its full text has its
//     requirements read from that text, then the text cut to an excerpt and
//     marked link-out (this replaces a migration-wide UPDATE);
//   - any other row whose sponsorship_details name a clearance or
//     citizenship requirement but which has no work_restrictions gets them
//     from its title and description.
//
// It returns how many rows it changed.
func BackfillPostingContent(ctx context.Context, db *database.DB) (int, error) {
	if db == nil {
		return 0, nil
	}
	providers := make([]string, 0, len(linkOutProviders))
	for provider := range linkOutProviders {
		providers = append(providers, provider)
	}
	slices.Sort(providers)
	changed := 0
	for _, linkOut := range []bool{true, false} {
		var after pgtype.UUID
		for {
			rows, err := loadContentBackfillRows(ctx, db, linkOut, providers, after, contentBackfillBatch)
			if err != nil {
				return changed, err
			}
			ids, descriptions, codes := backfillContent(rows, linkOut)
			if len(ids) > 0 {
				if err := saveContentBackfill(ctx, db, linkOut, ids, descriptions, codes); err != nil {
					return changed, err
				}
				changed += len(ids)
			}
			if len(rows) < contentBackfillBatch {
				break
			}
			after = rows[len(rows)-1].id
			if ctx.Err() != nil {
				return changed, ctx.Err()
			}
		}
	}
	return changed, nil
}

// backfillContent works out the rewrite of each row: requirement codes read
// from the stored text (added to any already stored) and, for a link-out
// row, its excerpt. A non-link-out row whose text yields no codes is left
// alone.
func backfillContent(rows []contentRow, linkOut bool) (ids []pgtype.UUID, descriptions, codes []string) {
	for _, row := range rows {
		found := policyrules.RequirementCodes(row.title + "\n" + row.description)
		merged := slices.Clone(row.restrictions)
		for _, code := range found {
			if !slices.Contains(merged, code) {
				merged = append(merged, code)
			}
		}
		slices.Sort(merged)
		if !linkOut && len(merged) == 0 {
			continue
		}
		ids = append(ids, row.id)
		descriptions = append(descriptions, Excerpt(row.description))
		codes = append(codes, strings.Join(merged, ","))
	}
	return ids, descriptions, codes
}

// backfillPostingContent is the content backfill loop's pass.
func backfillPostingContent(ctx context.Context, db *database.DB) {
	n, err := BackfillPostingContent(ctx, db)
	if err != nil {
		slog.Warn("jobs: posting content backfill failed", "error", err, "changed", n)
		return
	}
	if n > 0 {
		slog.Info("jobs: posting content backfilled", "changed", n)
	}
}
