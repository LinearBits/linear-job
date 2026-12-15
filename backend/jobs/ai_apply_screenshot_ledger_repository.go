package jobs

import (
	"context"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// RecordAIApplyScreenshotObject notes a capture's file-store key on the
// profile's run before the object is uploaded.
func (r *Repository) RecordAIApplyScreenshotObject(ctx context.Context, profileID, runID, key string) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	rid, err := database.ParseUUID(runID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
insert into linear_job.jobtrace_ai_apply_screenshot_objects (object_key, profile_id, run_id)
select $3, r.profile_id, r.id
  from linear_job.jobtrace_ai_apply_runs r
 where r.profile_id = $1 and r.id = $2
on conflict (object_key) do nothing`, pid, rid, key)
	return err
}

// ForgetAIApplyScreenshotObjects drops the ledger rows of objects deleted
// from the file store.
func (r *Repository) ForgetAIApplyScreenshotObjects(ctx context.Context, profileID string, keys []string) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
delete from linear_job.jobtrace_ai_apply_screenshot_objects
 where profile_id = $1 and object_key = any($2::text[])`, pid, keys)
	return err
}

// AIApplyScreenshotKeys lists the file-store key of every capture recorded
// for the profile, its deleted runs' included, for erasure.
func (r *Repository) AIApplyScreenshotKeys(ctx context.Context, profileID string) ([]string, error) {
	return r.aiApplyScreenshotObjects(ctx, profileID, false)
}

// OrphanedAIApplyScreenshotObjects lists the profile's captures whose run
// is gone with its application.
func (r *Repository) OrphanedAIApplyScreenshotObjects(ctx context.Context, profileID string) ([]string, error) {
	return r.aiApplyScreenshotObjects(ctx, profileID, true)
}

func (r *Repository) aiApplyScreenshotObjects(ctx context.Context, profileID string, orphaned bool) ([]string, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select l.object_key
  from linear_job.jobtrace_ai_apply_screenshot_objects l
 where l.profile_id = $1
   and (not $2 or not exists (select 1 from linear_job.jobtrace_ai_apply_runs r where r.id = l.run_id))
 order by l.created_at, l.object_key`, pid, orphaned)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	keys := []string{}
	for rows.Next() {
		var key string
		if err := rows.Scan(&key); err != nil {
			return nil, err
		}
		keys = append(keys, key)
	}
	return keys, rows.Err()
}
