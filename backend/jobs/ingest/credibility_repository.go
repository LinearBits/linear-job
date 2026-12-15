package ingest

import (
	"context"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgtype"
)

type credibilityRow struct {
	id          pgtype.UUID
	firstSeen   time.Time
	lastChanged time.Time
	postedAt    time.Time
	flags       []string
	score       int32
	reports     map[string]int
}

// loadCredibilityRows reads a keyset page of active postings after `after`,
// or, when ids is non-empty, those postings whatever their status.
func loadCredibilityRows(ctx context.Context, db *database.DB, after pgtype.UUID, ids []pgtype.UUID, limit int) ([]credibilityRow, error) {
	rows, err := db.Pool().Query(ctx, `
select j.id, j.first_seen_at, j.last_changed_at, j.posted_at, j.risk_flags, j.ghost_score,
       coalesce(r.reasons, '{}'::text[])
from linear_job.jobtrace_jobs j
left join lateral (
  select array_agg(reason) as reasons
  from linear_job.jobtrace_job_reports
  where job_id = j.id
) r on true
where case when cardinality($2::uuid[]) > 0 then j.id = any($2::uuid[])
           else j.status = 'active' and ($1::uuid is null or j.id > $1::uuid) end
order by j.id
limit $3`, after, ids, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []credibilityRow
	for rows.Next() {
		var row credibilityRow
		var firstSeen, lastChanged, postedAt pgtype.Timestamptz
		var reasons []string
		if err := rows.Scan(&row.id, &firstSeen, &lastChanged, &postedAt, &row.flags, &row.score, &reasons); err != nil {
			return nil, err
		}
		row.firstSeen = database.PgTimestamptzTime(firstSeen)
		row.lastChanged = database.PgTimestamptzTime(lastChanged)
		row.postedAt = database.PgTimestamptzTime(postedAt)
		row.reports = map[string]int{}
		for _, reason := range reasons {
			row.reports[reason]++
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

// saveCredibility writes recomputed ghost scores and risk flags.
func saveCredibility(ctx context.Context, db *database.DB, ids []pgtype.UUID, scores []int32, flags []string) error {
	_, err := db.Pool().Exec(ctx, `
update linear_job.jobtrace_jobs j
set ghost_score = v.score,
    risk_flags = case when v.flags = '' then '{}'::text[] else string_to_array(v.flags, ',') end
from (
  select unnest($1::uuid[]) as id, unnest($2::int[]) as score, unnest($3::text[]) as flags
) v
where j.id = v.id`, ids, scores, flags)
	return err
}
