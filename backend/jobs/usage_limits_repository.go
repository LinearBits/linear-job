package jobs

import (
	"context"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func (r *Repository) ReleaseUsage(ctx context.Context, profileID string, id int64) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `delete from linear_job.jobtrace_usage_events where id = $2 and profile_id = $1`, pid, id)
	return err
}

func (r *Repository) TakeUsage(ctx context.Context, profileID, kind string, limit int, since time.Time) (int64, bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, false, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return 0, false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtextextended($1::text || ':' || $2, 408))`, profileID, kind); err != nil {
		return 0, false, err
	}
	var used int
	if err := tx.QueryRow(ctx, `
select count(*) from linear_job.jobtrace_usage_events
 where profile_id = $1 and kind = $2 and created_at >= $3`, pid, kind, since).Scan(&used); err != nil {
		return 0, false, err
	}
	if used >= limit {
		return 0, false, nil
	}
	var id int64
	if err := tx.QueryRow(ctx, `insert into linear_job.jobtrace_usage_events (profile_id, kind) values ($1, $2) returning id`, pid, kind).Scan(&id); err != nil {
		return 0, false, err
	}
	return id, true, tx.Commit(ctx)
}
