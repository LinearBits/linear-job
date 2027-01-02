package jobs

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// PrioritizeAIApplyRun moves a queued run ahead of every other queued run for
// the same profile by updating queued_at atomically inside a transaction.
// Pacing holds remain intact so employer limits are never bypassed.
func (r *Repository) PrioritizeAIApplyRun(ctx context.Context, profileID, runID string) (*AIApplyRun, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rid, err := database.ParseUUID(runID)
	if err != nil {
		return nil, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// Serialize against concurrent claims and priority moves for this profile.
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtextextended('jobs-ai-apply-claim:' || $1::text, 0))`, pid); err != nil {
		return nil, err
	}
	var updatedID string
	err = tx.QueryRow(ctx, `
with earliest as (
  select coalesce(min(queued_at), now()) as min_queued_at
  from jobs.jobtrace_ai_apply_runs
  where profile_id = $1 and status = 'queued' and id <> $2
)
update jobs.jobtrace_ai_apply_runs r
set queued_at = least(earliest.min_queued_at, now()) - interval '1 second',
    updated_at = now()
from earliest
where r.profile_id = $1 and r.id = $2 and r.status = 'queued'
returning r.id::text`, pid, rid).Scan(&updatedID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, tx.Commit(ctx)
	}
	if err != nil {
		return nil, err
	}
	uid, err := database.ParseUUID(updatedID)
	if err != nil {
		return nil, err
	}
	run, err := getAIApplyRunTx(ctx, tx, pid, uid)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return run, nil
}
