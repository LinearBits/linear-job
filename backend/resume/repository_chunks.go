package resume

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

func chunksSemanticReady(chunks []ResumeChunk) bool {
	if len(chunks) == 0 {
		return false
	}
	for _, chunk := range chunks {
		if len(chunk.Embedding) == 0 || chunk.EmbeddingModel == "" {
			return false
		}
	}
	return true
}

const insertResumeChunkSQL = `
insert into jobs.resume_chunks (
  resume_id, ordinal, section, source_path, content, token_count, content_hash,
  embedding, embedding_model, embedding_dimensions
) values ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10)`

// insertResumeChunks writes the chunks in one batched round trip; every
// mapping save rewrites up to maxResumeChunks of them in its transaction.
func insertResumeChunks(
	ctx context.Context,
	tx pgx.Tx,
	resumeID pgtype.UUID,
	chunks []ResumeChunk,
) error {
	if len(chunks) == 0 {
		return nil
	}
	batch := &pgx.Batch{}
	for i, chunk := range chunks {
		batch.Queue(insertResumeChunkSQL,
			resumeID, database.Int32Clamp(i), chunk.Section, chunk.SourcePath, chunk.Content,
			database.Int32Clamp(chunk.TokenCount), chunk.ContentHash, normalizedChunkEmbedding(chunk.Embedding),
			chunk.EmbeddingModel, database.Int32Clamp(chunk.EmbeddingDimensions()))
	}
	// The results must be closed before the caller commits: pgx keeps the
	// connection busy until Close returns.
	results := tx.SendBatch(ctx, batch)
	for range chunks {
		if _, err := results.Exec(); err != nil {
			_ = results.Close()
			return err
		}
	}
	return results.Close()
}

func normalizedChunkEmbedding(embedding []float64) []float64 {
	return append([]float64{}, embedding...)
}

func preserveResumeChunkEmbeddings(
	ctx context.Context,
	queries *postgres.Queries,
	resumeID pgtype.UUID,
	chunks []ResumeChunk,
) ([]ResumeChunk, error) {
	rows, err := queries.ListResumeChunks(ctx, resumeID)
	if err != nil {
		return nil, err
	}
	return mergeResumeChunkEmbeddings(chunks, rows), nil
}

func mergeResumeChunkEmbeddings(
	chunks []ResumeChunk,
	rows []postgres.ListResumeChunksRow,
) []ResumeChunk {
	type storedEmbedding struct {
		values []float64
		model  string
	}
	byHash := make(map[string]storedEmbedding, len(rows))
	for _, row := range rows {
		if len(row.Embedding) > 0 && row.EmbeddingModel != "" {
			byHash[row.ContentHash] = storedEmbedding{values: row.Embedding, model: row.EmbeddingModel}
		}
	}
	for i := range chunks {
		if len(chunks[i].Embedding) > 0 && chunks[i].EmbeddingModel != LocalSemanticEmbeddingModel {
			continue
		}
		stored, ok := byHash[chunks[i].ContentHash]
		if !ok {
			continue
		}
		if len(chunks[i].Embedding) > 0 && stored.model == LocalSemanticEmbeddingModel {
			continue
		}
		chunks[i].Embedding = append([]float64(nil), stored.values...)
		chunks[i].EmbeddingModel = stored.model
	}
	return chunks
}

func (r *Repository) BeginResumeProcessing(
	ctx context.Context,
	id, ownerID string,
	expectedVersion int,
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
	rows, err := qtx.BeginResumeProcessing(ctx, postgres.BeginResumeProcessingParams{
		ID:                     resumeID,
		OwnerProfileID:         ownerUUID,
		ExpectedMappingVersion: database.Int32Clamp(expectedVersion),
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

func (r *Repository) CompleteResumeProcessing(
	ctx context.Context,
	id, ownerID string,
	expectedVersion int,
	rawText string,
	mapping json.RawMessage,
	parseStatus, parseMode, parseError string,
	diagnostics *ResumeParseDiagnostics,
	chunks []ResumeChunk,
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
	rows, err := qtx.CompleteResumeProcessing(ctx, postgres.CompleteResumeProcessingParams{
		RawText:                rawText,
		Mapping:                []byte(mapping),
		ParseStatus:            parseStatus,
		ParseMode:              parseMode,
		ParseError:             parseError,
		ParseDiagnostics:       encodeParseDiagnostics(diagnostics),
		ID:                     resumeID,
		OwnerProfileID:         ownerUUID,
		ExpectedMappingVersion: database.Int32Clamp(expectedVersion),
	})
	if err != nil {
		return nil, false, err
	}
	if rows == 0 {
		return nil, false, nil
	}
	if err := syncResumeStructureMeta(ctx, tx, resumeID, mapping); err != nil {
		return nil, false, err
	}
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

// HydrateResumeChunks rebuilds canonical chunks from mapping/rawText and merges
// stored embeddings from jobs.resume_chunks when available.
func (r *Repository) HydrateResumeChunks(
	ctx context.Context,
	resumeID string,
	mapping json.RawMessage,
	rawText string,
) ([]ResumeChunk, error) {
	chunks := BuildResumeChunks(mapping, rawText)
	if r == nil || r.db == nil {
		return chunks, nil
	}
	rid, ok := database.ResourceUUID(resumeID)
	if !ok {
		return chunks, nil
	}
	rows, err := r.db.Q.ListResumeChunks(ctx, rid)
	if err != nil {
		return nil, err
	}
	return mergeResumeChunkEmbeddings(chunks, rows), nil
}

// SyncResumeChunks persists the latest chunks + embeddings for resumeID into
// jobs.resume_chunks while preserving matching neural embeddings.
func (r *Repository) SyncResumeChunks(
	ctx context.Context,
	resumeID string,
	chunks []ResumeChunk,
) error {
	if r == nil || r.db == nil {
		return nil
	}
	rid, ok := database.ResourceUUID(resumeID)
	if !ok {
		return nil
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return err
	}
	defer database.RollbackTx(ctx, tx)
	qtx := r.db.Q.WithTx(tx)
	chunks, err = preserveResumeChunkEmbeddings(ctx, qtx, rid, chunks)
	if err != nil {
		return err
	}
	chunks = EnsureLocalChunkEmbeddings(chunks)
	if err := qtx.DeleteResumeChunks(ctx, rid); err != nil {
		return err
	}
	if err := insertResumeChunks(ctx, tx, rid, chunks); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// IndexResumeChunks stores provider-embedded chunks for a saved mapping while
// the résumé is still at expectedVersion. False means a newer save landed
// first (its own chunks stay). parse_status is left alone: re-indexing a
// save is not a re-parse.
func (r *Repository) IndexResumeChunks(
	ctx context.Context,
	id, ownerID string,
	expectedVersion int,
	chunks []ResumeChunk,
) (bool, error) {
	if r == nil || r.db == nil {
		return false, nil
	}
	rid, ok := database.ResourceUUID(id)
	if !ok {
		return false, nil
	}
	owner, err := database.ParseUUID(ownerID)
	if err != nil {
		return false, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return false, err
	}
	defer database.RollbackTx(ctx, tx)
	var locked int
	err = tx.QueryRow(ctx, `
		select 1 from jobs.resumes
		where id = $1 and owner_profile_id = $2 and mapping_version = $3
		  and deleted_at is null
		for update`, rid, owner, database.Int32Clamp(expectedVersion)).Scan(&locked)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	qtx := r.db.Q.WithTx(tx)
	chunks, err = preserveResumeChunkEmbeddings(ctx, qtx, rid, chunks)
	if err != nil {
		return false, err
	}
	chunks = EnsureLocalChunkEmbeddings(chunks)
	if err := qtx.DeleteResumeChunks(ctx, rid); err != nil {
		return false, err
	}
	if err := insertResumeChunks(ctx, tx, rid, chunks); err != nil {
		return false, err
	}
	return true, tx.Commit(ctx)
}

// RenewResumeProcessingLease restarts the processing lease of a job whose
// worker is starting, reporting whether the row still awaits that worker.
func (r *Repository) RenewResumeProcessingLease(ctx context.Context, id, ownerID string) (bool, error) {
	if r == nil || r.db == nil {
		return true, nil
	}
	rid, ok := database.ResourceUUID(id)
	if !ok {
		return false, nil
	}
	owner, err := database.ParseUUID(ownerID)
	if err != nil {
		return false, err
	}
	tag, err := r.db.Pool().Exec(ctx, `
		update jobs.resumes set updated_at = now()
		where id = $1 and owner_profile_id = $2
		  and parse_status = 'processing' and deleted_at is null`, rid, owner)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

func (r *Repository) RecoverStaleResumeProcessing(ctx context.Context, staleBefore time.Time) (int64, error) {
	return r.db.Q.RecoverStaleResumeProcessing(ctx, pgtype.Timestamptz{
		Time: staleBefore.UTC(), Valid: true,
	})
}
