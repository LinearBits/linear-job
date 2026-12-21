package resume

import (
	"context"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5/pgtype"
)

func (r *Repository) RestoreResume(
	ctx context.Context, id, ownerID string, after time.Time,
) (*Resume, error) {
	resumeID, ok := database.ResourceUUID(id)
	if !ok {
		return nil, nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	// The same quota lock as an upload, so a restore and an upload racing
	// for the last slot cannot both win.
	if _, err := tx.Exec(
		ctx,
		`select pg_advisory_xact_lock(hashtextextended('linear_job.resume_quota:' || $1, 0))`,
		ownerID,
	); err != nil {
		return nil, err
	}
	qtx := r.db.Q.WithTx(tx)
	count, err := qtx.CountResumesForOwner(ctx, uid)
	if err != nil {
		return nil, err
	}
	limit, err := resumeSourceLimit(ctx, tx, uid)
	if err != nil {
		return nil, err
	}
	n, err := qtx.RestoreResume(ctx, postgres.RestoreResumeParams{
		ID:              resumeID,
		OwnerProfileID:  uid,
		RestorableAfter: pgtype.Timestamptz{Time: after.UTC(), Valid: true},
	})
	if err != nil {
		return nil, normalizeResumeCreateError(err)
	}
	if n == 0 {
		return nil, nil
	}
	// The trigger enforces the same limit; this keeps the answer plain even
	// where the trigger is not installed.
	if int(count) >= limit {
		return nil, ErrResumeLimitReached
	}
	row, err := qtx.GetResumeByIDForOwner(ctx, postgres.GetResumeByIDForOwnerParams{
		ID: resumeID, OwnerProfileID: uid,
	})
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, normalizeResumeCreateError(err)
	}
	res := resumeFromOwner(row)
	return &res, nil
}

// PurgeDeletedResumes deletes up to limit résumés deleted before deletedBefore,
// oldest first. Rows another replica is purging, or that a restore holds, are
// skipped rather than waited on.
func (r *Repository) PurgeDeletedResumes(ctx context.Context, deletedBefore time.Time, limit int) (int64, error) {
	tag, err := r.db.Pool().Exec(ctx, `
with due as (
  select id from linear_job.resumes
   where deleted_at is not null and deleted_at <= $1
   order by deleted_at
   limit $2
   for update skip locked
)
delete from linear_job.resumes r
 using due
 where r.id = due.id`, deletedBefore.UTC(), limit)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}
