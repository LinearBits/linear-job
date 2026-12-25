package resume

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

// dbUserFileStore reads and writes identity.user_files in the test database,
// matching the host adapter's semantics.
type dbUserFileStore struct {
	db *database.DB
}

func (s dbUserFileStore) UpsertResumeOriginalFileTx(ctx context.Context, tx pgx.Tx, file jobcontract.UserFile) (string, error) {
	uid, err := database.ParseUUID(file.OwnerProfileID)
	if err != nil {
		return "", err
	}
	purpose := file.Purpose
	if purpose == "" {
		purpose = "resume_original"
	}
	var fileID string
	err = tx.QueryRow(ctx, `
		insert into identity.user_files
			(owner_profile_id, purpose, storage_key, file_name, content_type, size_bytes, sha256)
		values ($1, $2, $3, $4, $5, $6, $7)
		on conflict (storage_key) do update
		   set file_name = excluded.file_name,
		       content_type = excluded.content_type,
		       size_bytes = excluded.size_bytes,
		       sha256 = excluded.sha256
		 where identity.user_files.owner_profile_id = excluded.owner_profile_id
		returning id::text`,
		uid, purpose, file.StorageKey, file.FileName,
		file.ContentType, file.SizeBytes, file.SHA256,
	).Scan(&fileID)
	if database.IsNoRows(err) {
		return "", jobcontract.ErrUserFileKeyOwnedElsewhere
	}
	if err != nil {
		return "", err
	}
	return fileID, nil
}

func (s dbUserFileStore) GetUserFileByIDAndOwner(ctx context.Context, fileID, ownerID string) (*jobcontract.UserFile, error) {
	fid, ok := database.ResourceUUID(fileID)
	if !ok {
		return nil, nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, err
	}
	var file jobcontract.UserFile
	var createdAt pgtype.Timestamptz
	err = s.db.Pool().QueryRow(ctx, `
		select id::text, owner_profile_id::text, purpose, storage_key, file_name,
		       content_type, size_bytes, sha256, created_at
		from identity.user_files
		where id = $1 and owner_profile_id = $2`,
		fid, uid,
	).Scan(
		&file.ID, &file.OwnerProfileID, &file.Purpose, &file.StorageKey,
		&file.FileName, &file.ContentType, &file.SizeBytes, &file.SHA256, &createdAt,
	)
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	file.CreatedAt = database.PgTimestamptzTime(createdAt)
	return &file, nil
}

func (s dbUserFileStore) GetUserFileByIDAndOwnerTx(ctx context.Context, tx pgx.Tx, fileID, ownerID string) (*jobcontract.UserFile, error) {
	fid, ok := database.ResourceUUID(fileID)
	if !ok {
		return nil, nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, err
	}
	var file jobcontract.UserFile
	var createdAt pgtype.Timestamptz
	err = tx.QueryRow(ctx, `
		select id::text, owner_profile_id::text, purpose, storage_key, file_name,
		       content_type, size_bytes, sha256, created_at
		from identity.user_files
		where id = $1 and owner_profile_id = $2
		for share`,
		fid, uid,
	).Scan(
		&file.ID, &file.OwnerProfileID, &file.Purpose, &file.StorageKey,
		&file.FileName, &file.ContentType, &file.SizeBytes, &file.SHA256, &createdAt,
	)
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	file.CreatedAt = database.PgTimestamptzTime(createdAt)
	return &file, nil
}

func (s dbUserFileStore) DeleteUserFile(ctx context.Context, fileID, ownerID string) error {
	fid, ok := database.ResourceUUID(fileID)
	if !ok {
		return nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return err
	}
	_, err = s.db.Pool().Exec(ctx,
		`delete from identity.user_files where id = $1 and owner_profile_id = $2`,
		fid, uid,
	)
	return err
}

func (s dbUserFileStore) DeleteUserFileTx(ctx context.Context, tx pgx.Tx, fileID, ownerID string) (string, bool, error) {
	fid, ok := database.ResourceUUID(fileID)
	if !ok {
		return "", false, nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return "", false, err
	}
	var key string
	err = tx.QueryRow(ctx, `
		delete from identity.user_files
		where id = $1 and owner_profile_id = $2
		returning storage_key`,
		fid, uid,
	).Scan(&key)
	if database.IsNoRows(err) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return key, true, nil
}

func (s dbUserFileStore) ListUserFileKeysByOwner(ctx context.Context, ownerID string) ([]string, error) {
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, err
	}
	rows, err := s.db.Pool().Query(ctx,
		`select storage_key from identity.user_files where owner_profile_id = $1 order by created_at`,
		uid,
	)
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

func (s dbUserFileStore) ListUserFilesByPurposeBefore(
	ctx context.Context,
	purpose string,
	before time.Time,
	afterID string,
	limit int,
) ([]jobcontract.UserFile, error) {
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	var after pgtype.UUID
	if trimmed := strings.TrimSpace(afterID); trimmed != "" {
		uid, ok := database.ResourceUUID(trimmed)
		if !ok {
			return nil, nil
		}
		after = uid
	}
	rows, err := s.db.Pool().Query(ctx, `
		select id::text, owner_profile_id::text, purpose, storage_key,
		       file_name, content_type, size_bytes, sha256, created_at
		from identity.user_files
		where purpose = $1
		  and created_at < $2
		  and ($3::uuid is null or id > $3::uuid)
		order by id
		limit $4`,
		purpose, before.UTC(), after, limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []jobcontract.UserFile
	for rows.Next() {
		var file jobcontract.UserFile
		var createdAt pgtype.Timestamptz
		if err := rows.Scan(
			&file.ID, &file.OwnerProfileID, &file.Purpose, &file.StorageKey,
			&file.FileName, &file.ContentType, &file.SizeBytes, &file.SHA256, &createdAt,
		); err != nil {
			return nil, err
		}
		file.CreatedAt = database.PgTimestamptzTime(createdAt)
		out = append(out, file)
	}
	return out, rows.Err()
}

func (s dbUserFileStore) LockAndPurgeUserFile(
	ctx context.Context,
	fileID, purpose string,
	before time.Time,
	checkAndRemove func(ctx context.Context, tx pgx.Tx, file jobcontract.UserFile) (bool, error),
) (bool, error) {
	fid, ok := database.ResourceUUID(fileID)
	if !ok {
		return false, nil
	}
	tx, err := s.db.Pool().BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	var file jobcontract.UserFile
	var createdAt pgtype.Timestamptz
	err = tx.QueryRow(ctx, `
		select id::text, owner_profile_id::text, purpose, storage_key,
		       file_name, content_type, size_bytes, sha256, created_at
		from identity.user_files
		where id = $1 and purpose = $2 and created_at < $3
		for update skip locked`,
		fid, purpose, before.UTC(),
	).Scan(
		&file.ID, &file.OwnerProfileID, &file.Purpose, &file.StorageKey,
		&file.FileName, &file.ContentType, &file.SizeBytes, &file.SHA256, &createdAt,
	)
	if database.IsNoRows(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	file.CreatedAt = database.PgTimestamptzTime(createdAt)

	shouldDelete, err := checkAndRemove(ctx, tx, file)
	if err != nil || !shouldDelete {
		return false, err
	}
	if _, err := tx.Exec(ctx, `delete from identity.user_files where id = $1`, fid); err != nil {
		return false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return false, err
	}
	return true, nil
}

// dbLearningEvidenceReader reads issued public credentials and portfolio
// progress from the test database, matching the host adapter queries.
type dbLearningEvidenceReader struct {
	db *database.DB
}

func (l dbLearningEvidenceReader) ListIssuedPublicCredentials(ctx context.Context, profileID string, limit int) ([]jobcontract.IssuedCredentialSummary, error) {
	oid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	rows, err := l.db.Pool().Query(ctx, `
		select c.id::text,
		       c.subject_kind,
		       e.subject_id,
		       e.content_version,
		       e.evidence,
		       c.public_slug,
		       c.issued_at
		from learn.credentials c
		join learn.credential_evidence e on e.id = c.evidence_id
		where c.profile_id = $1
		  and c.status = 'issued'
		  and c.revoked_at is null
		order by c.issued_at desc
		limit $2`,
		oid, limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]jobcontract.IssuedCredentialSummary, 0)
	for rows.Next() {
		var item jobcontract.IssuedCredentialSummary
		if err := rows.Scan(
			&item.ID, &item.SubjectKind, &item.SubjectID, &item.ContentVersion,
			&item.Evidence, &item.PublicSlug, &item.IssuedAt,
		); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (l dbLearningEvidenceReader) ResumePortfolioProgress(ctx context.Context, profileID string) (jobcontract.ResumePortfolioProgress, error) {
	oid, err := database.ParseUUID(profileID)
	if err != nil {
		return jobcontract.ResumePortfolioProgress{}, err
	}
	var out jobcontract.ResumePortfolioProgress
	err = l.db.Pool().QueryRow(ctx, `
		select
		  count(*) filter (where correct > 0)::int,
		  count(*) filter (where mastered)::int,
		  coalesce((select max(run_length)::int from (
		    select count(*) as run_length from (
		      select day - row_number() over (order by day)::int as run_key
		      from (select distinct day from learn.learning_activity_days
		            where profile_id = $1 and day <= current_date) activity
		    ) grouped_days group by run_key
		  ) runs), 0)
		from learn.problem_progress
		where profile_id = $1`,
		oid,
	).Scan(&out.SolvedCount, &out.MasteredCount, &out.BestStreakDays)
	return out, err
}

func (dbLearningEvidenceReader) WeeklyLearningProgress(context.Context, string, time.Time, time.Time) (jobcontract.WeeklyLearningProgress, error) {
	return jobcontract.WeeklyLearningProgress{}, errors.New("unexpected WeeklyLearningProgress call")
}
