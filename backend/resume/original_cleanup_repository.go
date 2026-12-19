package resume

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	storage "github.com/LinearBits/linear-bits/shared/jobcontract"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5"
)

func (r *Repository) OrphanedOriginalFilesAfter(ctx context.Context, before time.Time, after string, limit int) ([]UserFile, error) {
	if limit < 1 || limit > originalCleanupBatch {
		limit = originalCleanupBatch
	}
	rows, err := r.db.Pool().Query(ctx, `
 select f.id::text, f.owner_profile_id::text, f.purpose, f.storage_key
 from public.user_files f
 where f.purpose=$1 and f.created_at < $2 and ($3::uuid is null or f.id > $3::uuid)
 and not exists(select 1 from linear_job.resumes r where r.original_file_id=f.id)
 order by f.id limit $4`, userFilePurposeResumeOriginal, before.UTC(), nullableCursor(after), limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []UserFile
	for rows.Next() {
		var file UserFile
		if err := rows.Scan(&file.ID, &file.OwnerProfileID, &file.Purpose, &file.StorageKey); err != nil {
			return nil, err
		}
		out = append(out, file)
	}
	return out, rows.Err()
}

// The row lock prevents a new foreign-key link while its object is deleted.
// Check references in a second Read Committed statement after acquiring the lock.
func (r *Repository) PurgeOrphanedOriginal(ctx context.Context, id string, before time.Time, remove func(context.Context, string) error) (bool, error) {
	fid, ok := database.ResourceUUID(id)
	if !ok {
		return false, nil
	}
	tx, err := r.db.Pool().BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var key, owner string
	err = tx.QueryRow(ctx, `select storage_key,owner_profile_id::text from public.user_files
 where id=$1 and purpose=$2 and created_at < $3 for update skip locked`, fid, userFilePurposeResumeOriginal, before.UTC()).Scan(&key, &owner)
	if database.IsNoRows(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if !strings.HasPrefix(key, "private/resumes/"+owner+"/") {
		return false, fmt.Errorf("invalid private original key")
	}
	var linked bool
	if err := tx.QueryRow(ctx, `select exists(select 1 from linear_job.resumes where original_file_id=$1)`, fid).Scan(&linked); err != nil {
		return false, err
	}
	if linked {
		return false, nil
	}
	if err := remove(ctx, key); err != nil && !errors.Is(err, storage.ErrFileNotFound) {
		return false, err
	}
	if _, err := tx.Exec(ctx, `delete from public.user_files where id=$1`, fid); err != nil {
		return false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return false, err
	}
	return true, nil
}
