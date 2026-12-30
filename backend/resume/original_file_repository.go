package resume

import (
	"context"
	"errors"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// userFilePurposeResumeOriginal is the purpose value for the original file
// behind a résumé (migration 410).
const userFilePurposeResumeOriginal = "resume_original"

var errUserFileKeyOwnedElsewhere = errors.New("user file: storage key belongs to another owner")

var _ originalFileStore = (*Repository)(nil)

// AttachResumeOriginalFile indexes file via the owning UserFileStore and links
// it to the résumé, replacing whatever file the résumé linked before. It
// returns the storage keys of the index rows it replaced, so the caller can
// delete those objects. found is false when the résumé does not exist for ownerID.
func (r *Repository) AttachResumeOriginalFile(
	ctx context.Context, resumeID, ownerID string, file UserFile,
) (replacedKeys []string, found bool, err error) {
	if r.userFiles == nil {
		return nil, false, errors.New("user file store is required")
	}
	rid, ok := database.ResourceUUID(resumeID)
	if !ok {
		return nil, false, nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, false, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, false, err
	}
	defer database.RollbackTx(ctx, tx)

	var previous pgtype.UUID
	var sourceOnly bool
	var sourceSize int64
	var sourceHash string
	err = tx.QueryRow(ctx, `
select original_file_id, file_bytes is null, file_size_bytes, file_sha256 from jobs.resumes
 where id = $1 and owner_profile_id = $2 and deleted_at is null
 for update`, rid, uid).Scan(&previous, &sourceOnly, &sourceSize, &sourceHash)
	if database.IsNoRows(err) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}

	if sourceOnly && sourceSize > 0 && (file.SHA256 != sourceHash || file.SizeBytes != sourceSize) {
		return nil, false, errors.New("cannot replace a verified original with different source bytes")
	}

	// The key names the owner, résumé and content hash, so storing the same
	// bytes for the same résumé again lands on the same row.
	uf := jobcontract.UserFile{
		OwnerProfileID: ownerID,
		Purpose:        userFilePurposeResumeOriginal,
		StorageKey:     file.StorageKey,
		FileName:       file.FileName,
		ContentType:    file.ContentType,
		SizeBytes:      file.SizeBytes,
		SHA256:         file.SHA256,
	}
	txStore, sameDB := r.userFiles.(userFileTxStore)
	var fileIDStr string
	if sameDB {
		fileIDStr, err = txStore.UpsertResumeOriginalFileTx(ctx, tx, uf)
	} else if port, ok := r.userFiles.(jobcontract.UserFileStorePort); ok {
		fileIDStr, err = port.UpsertResumeOriginalFile(ctx, uf)
	} else {
		return nil, false, errors.New("user file store does not support resume original upsert")
	}
	if errors.Is(err, jobcontract.ErrUserFileKeyOwnedElsewhere) {
		return nil, false, errUserFileKeyOwnedElsewhere
	}
	if err != nil {
		return nil, false, err
	}
	fileID, err := database.ParseUUID(fileIDStr)
	if err != nil {
		return nil, false, err
	}
	if _, err := tx.Exec(ctx, `
update jobs.resumes set original_file_id = $3
 where id = $1 and owner_profile_id = $2`, rid, uid, fileID); err != nil {
		return nil, false, err
	}
	if previous.Valid && previous != fileID && sameDB {
		key, deleted, err := txStore.DeleteUserFileTx(ctx, tx, database.PgUUIDString(previous), ownerID)
		if err != nil {
			return nil, false, err
		}
		if deleted {
			replacedKeys = append(replacedKeys, key)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, false, err
	}
	if previous.Valid && previous != fileID && !sameDB {
		if port, ok := r.userFiles.(jobcontract.UserFileStorePort); ok {
			if key, deleted, delErr := port.DeleteUserFileReturningKey(ctx, database.PgUUIDString(previous), ownerID); delErr == nil && deleted {
				replacedKeys = append(replacedKeys, key)
			}
		}
	}
	return replacedKeys, true, nil
}

// ResumeOriginalFileForOwner returns the stored original a résumé links to, or
// nil when it links none (or is not ownerID's).
func (r *Repository) ResumeOriginalFileForOwner(ctx context.Context, resumeID, ownerID string) (*UserFile, error) {
	if r.userFiles == nil {
		return nil, errors.New("user file store is required")
	}
	rid, ok := database.ResourceUUID(resumeID)
	if !ok {
		return nil, nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, err
	}
	var fileID string
	err = r.db.Pool().QueryRow(ctx, `
select coalesce(original_file_id::text, '')
  from jobs.resumes
 where id = $1 and owner_profile_id = $2 and deleted_at is null`, rid, uid).Scan(&fileID)
	if database.IsNoRows(err) || (err == nil && fileID == "") {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	stored, err := r.userFiles.GetUserFileByIDAndOwner(ctx, fileID, ownerID)
	if err != nil || stored == nil {
		return nil, err
	}
	return &UserFile{
		ID:             stored.ID,
		OwnerProfileID: stored.OwnerProfileID,
		Purpose:        stored.Purpose,
		StorageKey:     stored.StorageKey,
		FileName:       stored.FileName,
		ContentType:    stored.ContentType,
		SizeBytes:      stored.SizeBytes,
		SHA256:         stored.SHA256,
	}, nil
}

// DeleteUserFile removes one of ownerID's index rows. A résumé that still links
// it is unlinked by the foreign key (on delete set null).
func (r *Repository) DeleteUserFile(ctx context.Context, fileID, ownerID string) error {
	if r.userFiles == nil {
		return errors.New("user file store is required")
	}
	return r.userFiles.DeleteUserFile(ctx, fileID, ownerID)
}

// UserFileKeysForOwner lists the storage key of every file ownerID has in media
// storage, for account erasure.
func (r *Repository) UserFileKeysForOwner(ctx context.Context, ownerID string) ([]string, error) {
	if r.userFiles == nil {
		return nil, errors.New("user file store is required")
	}
	return r.userFiles.ListUserFileKeysByOwner(ctx, ownerID)
}
