package resume

import (
	"context"
	"errors"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func (r *Repository) ReserveUploadProcessing(ctx context.Context, owner string, size int64) (bool, error) {
	if size <= 0 || size > maxResumeFileBytes {
		return false, errors.New("invalid upload size")
	}
	uid, err := database.ParseUUID(owner)
	if err != nil {
		return false, err
	}
	var accepted bool
	err = r.db.Pool().QueryRow(ctx, `
 insert into jobs.resume_upload_usage(owner_profile_id,usage_day,bytes_processed,attempts)
 values($1,(now() at time zone 'UTC')::date,$2,1)
 on conflict(owner_profile_id) do update
 set usage_day=excluded.usage_day,
 bytes_processed=case when resume_upload_usage.usage_day=excluded.usage_day then resume_upload_usage.bytes_processed+excluded.bytes_processed else excluded.bytes_processed end,
 attempts=case when resume_upload_usage.usage_day=excluded.usage_day then resume_upload_usage.attempts+1 else 1 end
 where resume_upload_usage.usage_day<excluded.usage_day or
 (resume_upload_usage.usage_day=excluded.usage_day and resume_upload_usage.bytes_processed+excluded.bytes_processed <= $3 and resume_upload_usage.attempts < $4)
 returning true`, uid, size, MaxResumeUploadDailyBytes, MaxResumeUploadDailyAttempts).Scan(&accepted)
	if database.IsNoRows(err) {
		return false, nil
	}
	return accepted, err
}

func (r *Repository) ReleaseUploadProcessing(ctx context.Context, owner string, size int64) error {
	if size <= 0 {
		return nil
	}
	uid, err := database.ParseUUID(owner)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
 update jobs.resume_upload_usage
 set bytes_processed = greatest(bytes_processed - $2, 0),
     attempts = greatest(attempts - 1, 0)
 where owner_profile_id = $1
   and usage_day = (now() at time zone 'UTC')::date`, uid, size)
	return err
}
