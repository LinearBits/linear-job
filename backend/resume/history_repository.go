package resume

import (
	"context"

	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

// pinSnapshot runs write, which adds or re-pins one pinned snapshot, when the
// résumé has room for it; except names a snapshot already counted (one being
// re-pinned). A résumé's pins are counted and written under one lock, so
// concurrent pins cannot both take the last place.
func (r *Repository) pinSnapshot(ctx context.Context, rid, uid pgtype.UUID, except string, write func(*postgres.Queries) error) error {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return err
	}
	defer database.RollbackTx(ctx, tx)
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtextextended('jobs.resume_pins:' || $1::text, 0))`, rid); err != nil {
		return err
	}
	var n int
	if err := tx.QueryRow(ctx, `
select count(*)::int from jobs.resume_snapshots
 where resume_id = $1 and owner_profile_id = $2 and kind = 'manual' and id::text <> $3`, rid, uid, except).Scan(&n); err != nil {
		return err
	}
	if n >= maxManualSnapshotsPerResume {
		return errSnapshotLimit
	}
	if err := write(r.db.Q.WithTx(tx)); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
