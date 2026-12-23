package resume

import (
	"context"
	"log/slog"
)

// ReleaseResumeDatabaseCopy rechecks the object and conditionally releases only the
// exact source that was verified; concurrent replacement, deletion, or relinking wins.
func (r *Repository) ReleaseResumeDatabaseCopy(ctx context.Context, resumeID, ownerID string) (bool, error) {
	if !canCompactOriginals(r.files) || r.userFiles == nil {
		return false, nil
	}
	file, _, err := r.storedResumeSource(ctx, resumeID, ownerID)
	if err != nil || file == nil {
		return false, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	locked, err := r.userFiles.GetUserFileByIDAndOwnerTx(ctx, tx, file.ID, ownerID)
	if err != nil || locked == nil {
		return false, err
	}
	if locked.Purpose != userFilePurposeResumeOriginal ||
		locked.StorageKey != file.StorageKey ||
		locked.SHA256 != file.SHA256 ||
		locked.SizeBytes != file.SizeBytes {
		return false, nil
	}
	result, err := tx.Exec(ctx, `
 update linear_job.resumes r
 set file_bytes = null, file_sha256 = $4, original_file_verified_at = now()
 where r.id=$1::uuid and r.owner_profile_id=$2::uuid and r.deleted_at is null
   and r.original_file_id=$3::uuid
   and r.file_size_bytes=$5
   and encode(sha256(r.file_bytes), 'hex')=$4`,
		resumeID, ownerID, locked.ID, locked.SHA256, locked.SizeBytes)
	if err != nil {
		return false, err
	}
	if result.RowsAffected() != 1 {
		return false, nil
	}
	if err := tx.Commit(ctx); err != nil {
		return false, err
	}
	return true, nil
}

func (r *Repository) compactOriginalBatch(ctx context.Context, after string) (string, error) {
	rows, err := r.db.Pool().Query(ctx, `
 select id::text, owner_profile_id::text from linear_job.resumes
 where original_file_id is not null and file_bytes is not null and deleted_at is null
   and ($1::uuid is null or id > $1::uuid)
 order by id limit 25`, nullableCursor(after))
	if err != nil {
		return after, err
	}
	type candidate struct{ id, owner string }
	var candidates []candidate
	for rows.Next() {
		var item candidate
		if err := rows.Scan(&item.id, &item.owner); err != nil {
			rows.Close()
			return after, err
		}
		candidates = append(candidates, item)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return after, err
	}
	if len(candidates) == 0 {
		return "", nil
	}
	for _, item := range candidates {
		if ctx.Err() != nil {
			return after, ctx.Err()
		}
		if _, err := r.ReleaseResumeDatabaseCopy(ctx, item.id, item.owner); err != nil {
			slog.Warn("resume: original compaction deferred", "resume", item.id, "error", err)
		}
		after = item.id
	}
	return after, nil
}
