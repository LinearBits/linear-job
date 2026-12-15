package ingest

import (
	"context"
	"log/slog"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/access"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const (
	skillsBackfillBatch = 500
	// skillsBackfillMaxRows bounds one pass; the next pass continues where
	// the cursor stopped, so a large table is covered over a few passes.
	skillsBackfillMaxRows = 20000
)

// BackfillJobSkills fills jobtrace_jobs.skills for active rows whose skills
// array is still empty, mining title + department + description with the same
// extractor the upsert uses. It walks the candidates by id (keyset), so rows
// whose text names no lexicon skill cannot pin the pass to the same batch.
// Safe to re-run: the update only touches rows that are still empty.
func BackfillJobSkills(ctx context.Context, db *database.DB) (updated int, err error) {
	if db == nil || skillsExtractor == nil {
		return 0, nil
	}
	cursor := "00000000-0000-0000-0000-000000000000"
	for scanned := 0; scanned < skillsBackfillMaxRows; {
		batch, err := loadEmptySkillRows(ctx, db, cursor)
		if err != nil {
			return updated, err
		}
		if len(batch) == 0 {
			return updated, nil
		}
		scanned += len(batch)
		cursor = batch[len(batch)-1].id
		ids := make([]string, 0, len(batch))
		values := make([][]string, 0, len(batch))
		for _, r := range batch {
			skills := skillsExtractor(r.title, r.dept, r.desc, nil)
			if len(skills) == 0 {
				continue
			}
			ids = append(ids, r.id)
			values = append(values, skills)
		}
		n, err := writeBackfilledSkills(ctx, db, ids, values)
		if err != nil {
			return updated, err
		}
		updated += n
		if len(batch) < skillsBackfillBatch {
			return updated, nil
		}
	}
	return updated, nil
}

type emptySkillRow struct {
	id, title, dept, desc string
}

func loadEmptySkillRows(ctx context.Context, db *database.DB, after string) ([]emptySkillRow, error) {
	rows, err := db.Pool().Query(ctx, `
select id::text, title, department, description
from linear_job.jobtrace_jobs
where status = 'active'
  and cardinality(skills) = 0
  and id > $1::uuid
order by id
limit $2`, after, skillsBackfillBatch)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var batch []emptySkillRow
	for rows.Next() {
		var r emptySkillRow
		if err := rows.Scan(&r.id, &r.title, &r.dept, &r.desc); err != nil {
			return nil, err
		}
		batch = append(batch, r)
	}
	return batch, rows.Err()
}

// writeBackfilledSkills stores one batch in a single statement. Each skills
// array travels as a text value and is split server-side, because a jagged
// text[][] cannot be bound.
func writeBackfilledSkills(ctx context.Context, db *database.DB, ids []string, skills [][]string) (int, error) {
	if len(ids) == 0 {
		return 0, nil
	}
	joined := make([]string, len(skills))
	for i, s := range skills {
		joined[i] = strings.Join(s, "\x1f")
	}
	tag, err := db.Pool().Exec(ctx, `
update linear_job.jobtrace_jobs j
set skills = string_to_array(v.skills, chr(31))
from unnest($1::uuid[], $2::text[]) as v(id, skills)
where j.id = v.id
  and cardinality(j.skills) = 0`, ids, joined)
	if err != nil {
		return 0, err
	}
	return int(tag.RowsAffected()), nil
}

// RunNormalizeWorker keeps derived catalog fields filled even when
// JOBS_INGEST_ENABLED is off: it crawls nothing, it only re-reads stored
// postings. Runs once shortly after boot, then every six hours.
func RunNormalizeWorker(ctx context.Context, db *database.DB, enabled access.Switch) {
	if db == nil {
		return
	}
	runPollLoop(ctx, db, enabled, "normalize", 30*time.Second, 6*time.Hour, func(ctx context.Context, db *database.DB) {
		n, err := BackfillJobSkills(ctx, db)
		if err != nil {
			slog.Warn("jobs: skills backfill failed", "error", err)
			return
		}
		if n > 0 {
			slog.Info("jobs: skills backfill", "updated", n)
		}
	})
}
