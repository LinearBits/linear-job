package resume

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"log/slog"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5"

	database "github.com/LinearBits/linear-job/internal/jobdb"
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
	defer database.RollbackTx(ctx, tx)

	var locked *jobcontract.UserFile
	if txStore, ok := r.userFiles.(userFileTxStore); ok {
		locked, err = txStore.GetUserFileByIDAndOwnerTx(ctx, tx, file.ID, ownerID)
	} else {
		locked, err = r.userFiles.GetUserFileByIDAndOwner(ctx, file.ID, ownerID)
	}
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
 update jobs.resumes r
 set file_bytes = null, file_size_bytes = $5, file_sha256 = $4, original_file_verified_at = now()
 where r.id=$1::uuid and r.owner_profile_id=$2::uuid and r.deleted_at is null
   and r.original_file_id=$3::uuid
   and coalesce(nullif(r.file_size_bytes, 0), octet_length(r.file_bytes))=$5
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

// backfillUnlinkedOriginal uploads legacy database-only file_bytes to durable
// object storage and links identity.user_files so ReleaseResumeDatabaseCopy can
// verify and release the database copy.
func (r *Repository) backfillUnlinkedOriginal(ctx context.Context, resumeID, ownerID string) error {
	if !canCompactOriginals(r.files) || r.userFiles == nil {
		return nil
	}
	var (
		filename    string
		contentType string
		data        []byte
	)
	err := r.db.Pool().QueryRow(ctx, `
select original_filename, content_type, file_bytes
from jobs.resumes
where id = $1::uuid and owner_profile_id = $2::uuid
  and deleted_at is null and original_file_id is null
  and file_bytes is not null and octet_length(file_bytes) > 0`,
		resumeID, ownerID).Scan(&filename, &contentType, &data)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && len(data) == 0) {
		return nil
	}
	if err != nil {
		return err
	}
	sum := sha256.Sum256(data)
	digest := hex.EncodeToString(sum[:])
	key := originalFileKey(ownerID, resumeID, digest, filename, contentType)
	if _, err := r.files.Upload(ctx, key, bytes.NewReader(data), contentType); err != nil {
		return err
	}
	replaced, found, err := r.AttachResumeOriginalFile(ctx, resumeID, ownerID, UserFile{
		OwnerProfileID: ownerID,
		Purpose:        userFilePurposeResumeOriginal,
		StorageKey:     key,
		FileName:       filename,
		ContentType:    contentType,
		SizeBytes:      int64(len(data)),
		SHA256:         digest,
	})
	if err != nil || !found {
		deleteStoredObject(ctx, r.files, key)
		return err
	}
	for _, old := range replaced {
		if old != key {
			deleteStoredObject(ctx, r.files, old)
		}
	}
	return nil
}

func (r *Repository) compactOriginalBatch(ctx context.Context, after string) (string, error) {
	rows, err := r.db.Pool().Query(ctx, `
 select id::text, owner_profile_id::text, (original_file_id is not null)
 from jobs.resumes
 where file_bytes is not null and octet_length(file_bytes) > 0 and deleted_at is null
   and ($1::uuid is null or id > $1::uuid)
 order by id limit 25`, nullableCursor(after))
	if err != nil {
		return after, err
	}
	type candidate struct {
		id     string
		owner  string
		linked bool
	}
	var candidates []candidate
	for rows.Next() {
		var item candidate
		if err := rows.Scan(&item.id, &item.owner, &item.linked); err != nil {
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
		if !item.linked {
			if err := r.backfillUnlinkedOriginal(ctx, item.id, item.owner); err != nil {
				slog.WarnContext(ctx, "resume: unlinked original backfill deferred", "resume", item.id, "error", err)
				after = item.id
				continue
			}
		}
		if _, err := r.ReleaseResumeDatabaseCopy(ctx, item.id, item.owner); err != nil {
			slog.WarnContext(ctx, "resume: original compaction deferred", "resume", item.id, "error", err)
		}
		after = item.id
	}
	return after, nil
}
