package resume

import (
	"context"
	"errors"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgtype"
)

// userFilePurposeResumeOriginal is public.user_files.purpose for the original
// file behind a résumé (migration 410).
const userFilePurposeResumeOriginal = "resume_original"

var errUserFileKeyOwnedElsewhere = errors.New("user file: storage key belongs to another owner")

var _ originalFileStore = (*Repository)(nil)

// AttachResumeOriginalFile indexes file in public.user_files and links it to the
// résumé, replacing whatever file the résumé linked before. It returns the
// storage keys of the index rows it replaced, so the caller can delete those
// objects. found is false when the résumé does not exist for ownerID.
func (r *Repository) AttachResumeOriginalFile(
	ctx context.Context, resumeID, ownerID string, file UserFile,
) (replacedKeys []string, found bool, err error) {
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
	defer tx.Rollback(ctx) //nolint:errcheck

	var previous pgtype.UUID
	var sourceOnly bool
	var sourceSize int64
	var sourceHash string
	err = tx.QueryRow(ctx, `
select original_file_id, file_bytes is null, file_size_bytes, file_sha256 from linear_job.resumes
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
	var fileID pgtype.UUID
	err = tx.QueryRow(ctx, `
insert into public.user_files
  (owner_profile_id, purpose, storage_key, file_name, content_type, size_bytes, sha256)
values ($1, $2, $3, $4, $5, $6, $7)
on conflict (storage_key) do update
   set file_name = excluded.file_name,
       content_type = excluded.content_type,
       size_bytes = excluded.size_bytes,
       sha256 = excluded.sha256
 where public.user_files.owner_profile_id = excluded.owner_profile_id
returning id`,
		uid, userFilePurposeResumeOriginal, file.StorageKey, file.FileName,
		file.ContentType, file.SizeBytes, file.SHA256,
	).Scan(&fileID)
	if database.IsNoRows(err) {
		return nil, false, errUserFileKeyOwnedElsewhere
	}
	if err != nil {
		return nil, false, err
	}
	if _, err := tx.Exec(ctx, `
update linear_job.resumes set original_file_id = $3
 where id = $1 and owner_profile_id = $2`, rid, uid, fileID); err != nil {
		return nil, false, err
	}
	if previous.Valid && previous != fileID {
		rows, err := tx.Query(ctx, `
delete from public.user_files
 where id = $1 and owner_profile_id = $2
returning storage_key`, previous, uid)
		if err != nil {
			return nil, false, err
		}
		for rows.Next() {
			var key string
			if err := rows.Scan(&key); err != nil {
				rows.Close()
				return nil, false, err
			}
			replacedKeys = append(replacedKeys, key)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return nil, false, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, false, err
	}
	return replacedKeys, true, nil
}

// ResumeOriginalFileForOwner returns the stored original a résumé links to, or
// nil when it links none (or is not ownerID's).
func (r *Repository) ResumeOriginalFileForOwner(ctx context.Context, resumeID, ownerID string) (*UserFile, error) {
	rid, ok := database.ResourceUUID(resumeID)
	if !ok {
		return nil, nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, err
	}
	file := UserFile{OwnerProfileID: ownerID}
	err = r.db.Pool().QueryRow(ctx, `
select f.id::text, f.purpose, f.storage_key, f.file_name, f.content_type, f.size_bytes, f.sha256
  from linear_job.resumes r
  join public.user_files f
    on f.id = r.original_file_id and f.owner_profile_id = r.owner_profile_id
 where r.id = $1 and r.owner_profile_id = $2 and r.deleted_at is null`, rid, uid).Scan(
		&file.ID, &file.Purpose, &file.StorageKey, &file.FileName,
		&file.ContentType, &file.SizeBytes, &file.SHA256,
	)
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &file, nil
}

// DeleteUserFile removes one of ownerID's index rows. A résumé that still links
// it is unlinked by the foreign key (on delete set null).
func (r *Repository) DeleteUserFile(ctx context.Context, fileID, ownerID string) error {
	fid, ok := database.ResourceUUID(fileID)
	if !ok {
		return nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx,
		`delete from public.user_files where id = $1 and owner_profile_id = $2`, fid, uid)
	return err
}

// UserFileKeysForOwner lists the storage key of every file ownerID has in media
// storage, for account erasure.
func (r *Repository) UserFileKeysForOwner(ctx context.Context, ownerID string) ([]string, error) {
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx,
		`select storage_key from public.user_files where owner_profile_id = $1 order by created_at`, uid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var keys []string
	for rows.Next() {
		var key string
		if err := rows.Scan(&key); err != nil {
			return nil, err
		}
		keys = append(keys, key)
	}
	return keys, rows.Err()
}
