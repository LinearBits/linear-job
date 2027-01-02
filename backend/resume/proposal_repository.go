package resume

import (
	"context"
	"encoding/json"
	"strings"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

// ProposeResumeParse ends a processing run with a proposal: the stored mapping,
// its version and its chunks stay exactly as they were. It has no version
// guard — a proposal never touches the mapping, so a save made while the file
// was read must not throw the reading away.
func (r *Repository) ProposeResumeParse(
	ctx context.Context,
	id, ownerID, rawText, parseStatus, parseError string,
	proposal *ResumeParseProposal,
) (*Resume, bool, error) {
	resumeID, ok := database.ResourceUUID(id)
	if !ok {
		return nil, false, nil
	}
	ownerUUID, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, false, err
	}
	var proposalJSON []byte
	if proposal != nil {
		if proposalJSON, err = json.Marshal(proposal); err != nil {
			return nil, false, err
		}
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, false, err
	}
	defer database.RollbackTx(ctx, tx)
	tag, err := tx.Exec(ctx, `
update jobs.resumes
   set raw_text = $1,
       parse_status = $2,
       parse_error = $3,
       parse_proposal = $4::jsonb,
       updated_at = now()
 where id = $5::uuid
   and owner_profile_id = $6::uuid
   and deleted_at is null
   and parse_status = 'processing'`,
		rawText, parseStatus, parseError, proposalJSON, resumeID, ownerUUID)
	if err != nil {
		return nil, false, err
	}
	if tag.RowsAffected() == 0 {
		return nil, false, nil
	}
	row, err := r.db.Q.WithTx(tx).GetResumeByIDForOwner(ctx, postgres.GetResumeByIDForOwnerParams{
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

// AcceptResumeParseProposal replaces the mapping with the reviewed reading
// (the proposal, minus any lines the owner removed), takes the proposal's
// provenance, clears it, saves the previous mapping to history and rebuilds
// the chunks — one transaction, so a refused accept leaves no history entry.
func (r *Repository) AcceptResumeParseProposal(
	ctx context.Context,
	id, ownerID string,
	expectedVersion int,
	proposalCreatedAt string,
	mapping json.RawMessage,
	parseMode string,
	diagnostics *ResumeParseDiagnostics,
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
	var previousTitle string
	var previousMapping []byte
	err = tx.QueryRow(ctx, `
select title, mapping
  from jobs.resumes
 where id = $1::uuid
   and owner_profile_id = $2::uuid
   and deleted_at is null
   and mapping_version = $3
   and parse_proposal is not null
   and parse_status <> 'processing'
   and ($4 = '' or (parse_proposal->>'createdAt')::timestamptz = $4::timestamptz)
   for update`, resumeID, ownerUUID, database.Int32Clamp(expectedVersion), strings.TrimSpace(proposalCreatedAt)).Scan(&previousTitle, &previousMapping)
	if database.IsNoRows(err) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	if _, err := tx.Exec(ctx, `
update jobs.resumes
   set mapping = $1::jsonb,
       mapping_version = mapping_version + 1,
       parse_status = 'ready',
       parse_error = '',
       parse_mode = $2,
       parse_diagnostics = $3::jsonb,
       parse_proposal = null,
       parsed_at = now(),
       updated_at = now()
 where id = $4::uuid
   and owner_profile_id = $5::uuid`,
		[]byte(mapping), parseMode, encodeParseDiagnostics(diagnostics), resumeID, ownerUUID); err != nil {
		return nil, false, err
	}
	if err := syncResumeStructureMeta(ctx, tx, resumeID, mapping); err != nil {
		return nil, false, err
	}
	qtx := r.db.Q.WithTx(tx)
	if _, err := qtx.CreateResumeSnapshot(ctx, postgres.CreateResumeSnapshotParams{
		ResumeID:       resumeID,
		OwnerProfileID: ownerUUID,
		Title:          sanitizeResumeTitle(previousTitle),
		Label:          acceptSnapshotLabel,
		Kind:           "save",
		Mapping:        previousMapping,
	}); err != nil {
		return nil, false, err
	}
	if err := qtx.PruneAutoResumeSnapshots(ctx, postgres.PruneAutoResumeSnapshotsParams{
		ResumeID:       resumeID,
		OwnerProfileID: ownerUUID,
		KeepCount:      maxAutoSnapshotsPerResume,
	}); err != nil {
		return nil, false, err
	}
	row, err := qtx.GetResumeByIDForOwner(ctx, postgres.GetResumeByIDForOwnerParams{
		ID: resumeID, OwnerProfileID: ownerUUID,
	})
	if err != nil {
		return nil, false, err
	}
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
	row, err = qtx.GetResumeByIDForOwner(ctx, postgres.GetResumeByIDForOwnerParams{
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

func (r *Repository) SettleResumeProcessing(ctx context.Context, id, ownerID, parseStatus, parseError string) (bool, error) {
	resumeID, ok := database.ResourceUUID(id)
	if !ok {
		return false, nil
	}
	ownerUUID, err := database.ParseUUID(ownerID)
	if err != nil {
		return false, err
	}
	tag, err := r.db.Pool().Exec(ctx, `
update jobs.resumes
   set parse_status = $1,
       parse_error = $2,
       updated_at = now()
 where id = $3::uuid
   and owner_profile_id = $4::uuid
   and parse_status = 'processing'`, parseStatus, parseError, resumeID, ownerUUID)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

// DismissResumeParseProposal drops the waiting reading; the résumé is untouched.
func (r *Repository) DismissResumeParseProposal(ctx context.Context, id, ownerID, proposalCreatedAt string) (*Resume, bool, error) {
	resumeID, ok := database.ResourceUUID(id)
	if !ok {
		return nil, false, nil
	}
	ownerUUID, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, false, err
	}
	tag, err := r.db.Pool().Exec(ctx, `
update jobs.resumes
   set parse_proposal = null,
       updated_at = now()
 where id = $1::uuid
   and owner_profile_id = $2::uuid
   and deleted_at is null
   and parse_proposal is not null
   and ($3 = '' or (parse_proposal->>'createdAt')::timestamptz = $3::timestamptz)`, resumeID, ownerUUID, strings.TrimSpace(proposalCreatedAt))
	if err != nil {
		return nil, false, err
	}
	if tag.RowsAffected() == 0 {
		return nil, false, nil
	}
	res, err := r.GetResumeForOwner(ctx, id, ownerID)
	if err != nil || res == nil {
		return nil, false, err
	}
	return res, true, nil
}
