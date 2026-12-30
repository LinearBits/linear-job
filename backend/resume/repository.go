package resume

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/LinearBits/linear-job/access"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

func syncResumeStructureMeta(ctx context.Context, tx pgx.Tx, resumeID pgtype.UUID, mapping json.RawMessage) error {
	templateID, presentation, contentHash, sectionHashes := extractResumeStructure(mapping)
	hashesJSON, err := json.Marshal(sectionHashes)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `
		update jobs.resumes
		set template_id = $2,
		    presentation = $3::jsonb,
		    content_hash = $4,
		    section_hashes = $5::jsonb
		where id = $1::uuid
	`, resumeID, templateID, []byte(presentation), contentHash, hashesJSON)
	return err
}

const MaxResumesPerOwner = access.FreeResumeSlots

var ErrResumeLimitReached = errors.New("resume limit reached")

type userFilePort interface {
	GetUserFileByIDAndOwner(ctx context.Context, fileID, ownerID string) (*jobcontract.UserFile, error)
	DeleteUserFile(ctx context.Context, fileID, ownerID string) error
	ListUserFileKeysByOwner(ctx context.Context, ownerID string) ([]string, error)
	ListUserFilesByPurposeBefore(ctx context.Context, purpose string, before time.Time, afterID string, limit int) ([]jobcontract.UserFile, error)
}

type userFileTxStore interface {
	UpsertResumeOriginalFileTx(ctx context.Context, tx pgx.Tx, file jobcontract.UserFile) (string, error)
	GetUserFileByIDAndOwnerTx(ctx context.Context, tx pgx.Tx, fileID, ownerID string) (*jobcontract.UserFile, error)
	DeleteUserFileTx(ctx context.Context, tx pgx.Tx, fileID, ownerID string) (storageKey string, deleted bool, err error)
	LockAndPurgeUserFile(ctx context.Context, fileID, purpose string, before time.Time, checkAndRemove func(ctx context.Context, tx pgx.Tx, file jobcontract.UserFile) (bool, error)) (bool, error)
}

type Repository struct {
	db            *database.DB
	files         FileStore
	profileLookup jobcontract.ProfileLookupPort
	userFiles     userFilePort
	learning      jobcontract.LearningEvidenceReader
}

func NewRepository(db *database.DB) *Repository { return &Repository{db: db} }

func (r *Repository) SetProfileLookup(p jobcontract.ProfileLookup) {
	if r != nil {
		r.profileLookup = p
	}
}

func (r *Repository) SetProfileLookupPort(p jobcontract.ProfileLookupPort) {
	if r != nil {
		r.profileLookup = p
	}
}

func (r *Repository) SetUserFileStore(s jobcontract.UserFileStore) {
	if r != nil {
		r.userFiles = s
	}
}

func (r *Repository) SetUserFileStorePort(s jobcontract.UserFileStorePort) {
	if r != nil {
		r.userFiles = s
	}
}

func (r *Repository) SetLearningEvidenceReader(l jobcontract.LearningEvidenceReader) {
	if r != nil {
		r.learning = l
	}
}

func (r *Repository) ResumeSourceLimit(ctx context.Context, _ string) (int, error) {
	return sourceLimitFromContext(ctx), nil
}

func (r *Repository) ListResumes(ctx context.Context, ownerID string) ([]ResumeSummary, error) {
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListResumeSummaries(ctx, uid)
	if err != nil {
		return nil, err
	}
	out := make([]ResumeSummary, len(rows))
	for i, row := range rows {
		out[i] = ResumeSummary{
			ID:               row.ID,
			Title:            row.Title,
			OriginalFilename: row.OriginalFilename,
			IsPublic:         row.IsPublic,
			FileSizeBytes:    int(row.FileSizeBytes),
			ParseStatus:      row.ParseStatus,
			ParseMode:        row.ParseMode,
			ParseError:       row.ParseError,
			ParseConfidence:  row.ParseConfidence,
			HasParseProposal: row.HasParseProposal,
			MappingVersion:   int(row.MappingVersion),
			ChunkCount:       int(row.ChunkCount),
			SemanticReady:    row.SemanticReady,
			UpdatedAt:        database.PgTimestamptzTime(row.UpdatedAt),
		}
	}
	return out, nil
}

// LatestResumeIDForOwner satisfies jobs.ResumeSource: returns the most
// recently created resume id for a profile, used by the autopilot worker
// which has no per-request "active resume" selection to work from.
func (r *Repository) LatestResumeIDForOwner(ctx context.Context, ownerID string) (string, bool, error) {
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return "", false, err
	}
	id, err := r.db.Q.LatestResumeIDForOwner(ctx, uid)
	if database.IsNoRows(err) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return id, true, nil
}

func (r *Repository) ListResumeDirectory(ctx context.Context) ([]ResumeDirectoryEntry, error) {
	rows, err := r.db.Q.ListPublicResumeDirectory(ctx)
	if err != nil {
		return nil, err
	}
	var profiles map[string]jobcontract.ProfileSummary
	if r.profileLookup != nil && len(rows) > 0 {
		ids := make([]string, len(rows))
		for i, row := range rows {
			ids[i] = row.OwnerProfileID
		}
		profiles, err = r.profileLookup.ProfileSummariesByIDs(ctx, ids)
		if err != nil {
			return nil, err
		}
	}
	out := make([]ResumeDirectoryEntry, len(rows))
	for i, row := range rows {
		p := profiles[row.OwnerProfileID]
		out[i] = ResumeDirectoryEntry{
			ID:               row.ID,
			Title:            row.Title,
			OriginalFilename: row.OriginalFilename,
			UpdatedAt:        database.PgTimestamptzTime(row.UpdatedAt),
			OwnerProfileID:   row.OwnerProfileID,
			OwnerDisplayName: p.DisplayName,
			OwnerAvatarSeed:  p.AvatarSeed,
		}
	}
	return out, nil
}

func (r *Repository) CreateResume(
	ctx context.Context,
	ownerID, title, filename, contentType string,
	fileBytes []byte,
	rawText string,
	mapping json.RawMessage,
	isPublic bool,
) (*Resume, error) {
	return r.CreateResumeUpload(
		ctx,
		ownerID,
		title,
		filename,
		contentType,
		fileBytes,
		rawText,
		mapping,
		isPublic,
		"ready",
		"basic",
		"",
		basicParseDiagnostics(mapping, nil),
		BuildResumeChunks(mapping, rawText),
	)
}

// CreateResumeUpload atomically stores the immutable source, canonical mapping,
// and derived chunks while serializing the source quota for the owner.
func (r *Repository) CreateResumeUpload(
	ctx context.Context,
	ownerID, title, filename, contentType string,
	fileBytes []byte,
	rawText string,
	mapping json.RawMessage,
	isPublic bool,
	parseStatus, parseMode, parseError string,
	diagnostics *ResumeParseDiagnostics,
	chunks []ResumeChunk,
) (*Resume, error) {
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer database.RollbackTx(ctx, tx)

	if _, err := tx.Exec(
		ctx,
		`select pg_advisory_xact_lock(hashtextextended('jobs.resume_quota:' || $1, 0))`,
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
	if int(count) >= limit {
		return nil, ErrResumeLimitReached
	}

	fileHash := sha256.Sum256(fileBytes)
	parsedAt := pgtype.Timestamptz{}
	if parseStatus != "processing" {
		parsedAt = pgtype.Timestamptz{Time: time.Now().UTC(), Valid: true}
	}
	row, err := qtx.CreateResume(ctx, postgres.CreateResumeParams{
		OwnerProfileID:   uid,
		Title:            title,
		OriginalFilename: filename,
		ContentType:      contentType,
		FileBytes:        fileBytes,
		RawText:          rawText,
		Mapping:          []byte(mapping),
		IsPublic:         isPublic,
		FileSizeBytes:    database.Int32Clamp(len(fileBytes)),
		FileSha256:       fmt.Sprintf("%x", fileHash),
		ParseStatus:      parseStatus,
		ParseMode:        parseMode,
		ParseError:       parseError,
		ParseDiagnostics: encodeParseDiagnostics(diagnostics),
		MappingVersion:   1,
		ParsedAt:         parsedAt,
	})
	if err != nil {
		return nil, normalizeResumeCreateError(err)
	}
	resumeID, err := database.ParseUUID(row.ID)
	if err != nil {
		return nil, err
	}
	if err := syncResumeStructureMeta(ctx, tx, resumeID, mapping); err != nil {
		return nil, err
	}
	chunks = EnsureLocalChunkEmbeddings(chunks)
	if err := insertResumeChunks(ctx, tx, resumeID, chunks); err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, normalizeResumeCreateError(err)
	}
	res := resumeFromCreate(row)
	res.ChunkCount = len(chunks)
	res.SemanticReady = chunksSemanticReady(chunks)
	return &res, nil
}

func normalizeResumeCreateError(err error) error {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Message == "resume_retained_limit_reached" {
		return ErrResumeRetainedLimitReached
	}
	if errors.As(err, &pgErr) && pgErr.Message == "resume_storage_limit_reached" {
		return ErrResumeStorageLimitReached
	}
	if errors.As(err, &pgErr) && pgErr.Message == "resume_limit_reached" {
		return ErrResumeLimitReached
	}
	return err
}

func (r *Repository) GetResume(ctx context.Context, id string) (*Resume, error) {
	resumeID, ok := database.ResourceUUID(id)
	if !ok {
		return nil, nil
	}
	row, err := r.db.Q.GetResumeByID(ctx, resumeID)
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	res := resumeFromGet(row)
	return &res, nil
}

func (r *Repository) GetResumeForOwner(ctx context.Context, id, ownerID string) (*Resume, error) {
	resumeID, ok := database.ResourceUUID(id)
	if !ok {
		return nil, nil
	}
	ownerUUID, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, err
	}
	row, err := r.db.Q.GetResumeByIDForOwner(ctx, postgres.GetResumeByIDForOwnerParams{
		ID:             resumeID,
		OwnerProfileID: ownerUUID,
	})
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	res := resumeFromOwner(row)
	return &res, nil
}

// ResumeMappingForOwner satisfies jobs.ResumeSource without that package
// importing resume types: it returns just the raw mapping JSON, with found
// reporting whether the resume exists and belongs to ownerID.
func (r *Repository) ResumeMappingForOwner(ctx context.Context, id, ownerID string) (json.RawMessage, bool, error) {
	res, err := r.GetResumeForOwner(ctx, id, ownerID)
	if err != nil || res == nil {
		return nil, false, err
	}
	return res.Mapping, true, nil
}

// ListResumeMappingsForOwner loads an owner's live résumé titles, original
// filenames, and structured mappings in one query (up to 200 summaries,
// newest first) so multi-résumé recommendation scoring avoids N+1 reads and
// variant queries.
func (r *Repository) ListResumeMappingsForOwner(
	ctx context.Context,
	ownerID string,
) (ids, titles, filenames []string, mappings []json.RawMessage, err error) {
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, nil, nil, nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select r.id::text, r.title, r.original_filename, r.mapping
from jobs.resumes r
where r.owner_profile_id = $1
  and r.deleted_at is null
order by r.created_at desc
limit 200`, uid)
	if err != nil {
		return nil, nil, nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var (
			id           string
			title        string
			origFilename string
			rawMapping   []byte
		)
		if err := rows.Scan(&id, &title, &origFilename, &rawMapping); err != nil {
			return nil, nil, nil, nil, err
		}
		ids = append(ids, id)
		titles = append(titles, title)
		filenames = append(filenames, origFilename)
		mappings = append(mappings, json.RawMessage(rawMapping))
	}
	if err := rows.Err(); err != nil {
		return nil, nil, nil, nil, err
	}
	return ids, titles, filenames, mappings, nil
}

// ErrResumeVersionConflict is a save from a copy older than the stored one.
var ErrResumeVersionConflict = errors.New("resume changed since it was read")

func (r *Repository) UpdateResume(
	ctx context.Context,
	id, ownerID string,
	title *string,
	mapping json.RawMessage,
	isPublic *bool,
	expectedVersion *int,
) (*Resume, bool, error) {
	resumeID, ok := database.ResourceUUID(id)
	if !ok {
		return nil, false, nil
	}
	ownerUUID, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, false, err
	}

	var mappingBytes []byte
	if mapping != nil {
		mappingBytes = []byte(mapping)
	}

	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, false, err
	}
	defer database.RollbackTx(ctx, tx)
	qtx := r.db.Q.WithTx(tx)
	if expectedVersion != nil {
		var current int
		err := tx.QueryRow(ctx, `
select mapping_version from jobs.resumes
where id = $1 and owner_profile_id = $2 and deleted_at is null
for update`, resumeID, ownerUUID).Scan(&current)
		if database.IsNoRows(err) {
			return nil, false, nil
		}
		if err != nil {
			return nil, false, err
		}
		if current != *expectedVersion {
			return nil, false, ErrResumeVersionConflict
		}
	}
	rows, err := qtx.UpdateResume(ctx, postgres.UpdateResumeParams{
		Title:          database.OptionalText(title),
		Mapping:        mappingBytes,
		IsPublic:       optionalBool(isPublic),
		ID:             resumeID,
		OwnerProfileID: ownerUUID,
	})
	if err != nil {
		return nil, false, err
	}
	if rows == 0 {
		return nil, false, nil
	}
	row, err := qtx.GetResumeByIDForOwner(ctx, postgres.GetResumeByIDForOwnerParams{
		ID: resumeID, OwnerProfileID: ownerUUID,
	})
	if err != nil {
		return nil, false, err
	}
	if mapping != nil {
		var prevContentHash, prevHeadlineHash string
		if err := tx.QueryRow(ctx, `
			select content_hash, coalesce(section_hashes->>'headline', '')
			from jobs.resumes where id = $1::uuid
		`, resumeID).Scan(&prevContentHash, &prevHeadlineHash); err != nil {
			return nil, false, err
		}
		_, _, newContentHash, newSectionHashes := extractResumeStructure(json.RawMessage(row.Mapping))
		newHeadlineHash := newSectionHashes["headline"]
		if err := syncResumeStructureMeta(ctx, tx, resumeID, json.RawMessage(row.Mapping)); err != nil {
			return nil, false, err
		}
		// Skip chunk rebuild and embedding work when only non-headline contact
		// details, templateId, or presentation changed.
		if prevContentHash == "" || newContentHash == "" || prevContentHash != newContentHash || prevHeadlineHash != newHeadlineHash {
			chunks := BuildResumeChunks(json.RawMessage(row.Mapping), row.RawText)
			chunks, err = preserveResumeChunkEmbeddings(ctx, qtx, resumeID, chunks)
			if err != nil {
				return nil, false, err
			}
			chunks = EnsureLocalChunkEmbeddings(chunks)
			if err := qtx.DeleteResumeChunks(ctx, resumeID); err != nil {
				return nil, false, err
			}
			if err := insertResumeChunks(ctx, tx, resumeID, chunks); err != nil {
				return nil, false, err
			}
		}
		row, err = qtx.GetResumeByIDForOwner(ctx, postgres.GetResumeByIDForOwnerParams{
			ID: resumeID, OwnerProfileID: ownerUUID,
		})
		if err != nil {
			return nil, false, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, false, err
	}
	res := resumeFromOwner(row)
	return &res, true, nil
}

// UpdateResumePresentation updates only templateId and presentation metadata on
// a résumé without touching content_hash, section_hashes, raw_text, or chunks.
func (r *Repository) UpdateResumePresentation(
	ctx context.Context,
	id, ownerID, templateID string,
	presentation json.RawMessage,
) (*Resume, bool, error) {
	resumeID, ok := database.ResourceUUID(id)
	if !ok {
		return nil, false, nil
	}
	ownerUUID, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, false, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, false, err
	}
	defer database.RollbackTx(ctx, tx)
	qtx := r.db.Q.WithTx(tx)
	var existingMapping []byte
	err = tx.QueryRow(ctx, `
		select mapping from jobs.resumes
		where id = $1::uuid and owner_profile_id = $2::uuid and deleted_at is null
		for update
	`, resumeID, ownerUUID).Scan(&existingMapping)
	if database.IsNoRows(err) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	updatedMapping, err := applyPresentationToMapping(json.RawMessage(existingMapping), templateID, presentation)
	if err != nil {
		return nil, false, err
	}
	normTemplate, normPres, _, _ := extractResumeStructure(updatedMapping)
	rows, err := qtx.UpdateResumePresentation(ctx, postgres.UpdateResumePresentationParams{
		TemplateID:     normTemplate,
		Presentation:   []byte(normPres),
		Mapping:        []byte(updatedMapping),
		ID:             resumeID,
		OwnerProfileID: ownerUUID,
	})
	if err != nil {
		return nil, false, err
	}
	if rows == 0 {
		return nil, false, nil
	}
	row, err := qtx.GetResumeByIDForOwner(ctx, postgres.GetResumeByIDForOwnerParams{
		ID: resumeID, OwnerProfileID: ownerUUID,
	})
	if err != nil {
		return nil, false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, false, err
	}
	res := resumeFromOwner(row)
	return &res, true, nil
}

// DeleteResume moves a live résumé to the owner's recently deleted list: it
// leaves every read path at once and is purged after deletedResumeRetention
// unless RestoreResume brings it back. False means no such live résumé.
func (r *Repository) DeleteResume(ctx context.Context, id, ownerID string) (bool, error) {
	resumeID, ok := database.ResourceUUID(id)
	if !ok {
		return false, nil
	}
	ownerUUID, err := database.ParseUUID(ownerID)
	if err != nil {
		return false, err
	}
	n, err := r.db.Q.SoftDeleteResume(ctx, postgres.SoftDeleteResumeParams{
		ID:             resumeID,
		OwnerProfileID: ownerUUID,
	})
	if err != nil {
		return false, err
	}
	return n > 0, nil
}
