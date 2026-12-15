package resume

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/LinearBits/linear-job/internal/resumefocus"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

// A background parse never replaces the résumé the owner sees. Its result is
// stored as a proposal (resumes.parse_proposal) with the lines that are not in
// the uploaded file flagged, and the owner accepts or dismisses it.

type resumeProposalStore interface {
	// AcceptResumeParseProposal applies the reviewed reading. proposalCreatedAt
	// names the reading the owner reviewed ("" skips that check); the previous
	// mapping is saved to history in the same transaction.
	AcceptResumeParseProposal(
		ctx context.Context,
		id, ownerID string,
		expectedVersion int,
		proposalCreatedAt string,
		mapping json.RawMessage,
		parseMode string,
		diagnostics *ResumeParseDiagnostics,
	) (*Resume, bool, error)
	DismissResumeParseProposal(ctx context.Context, id, ownerID, proposalCreatedAt string) (*Resume, bool, error)
}

var _ resumeProposalStore = (*Repository)(nil)

func decodeParseProposal(raw []byte) *ResumeParseProposal {
	if len(raw) == 0 || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return nil
	}
	var proposal ResumeParseProposal
	if json.Unmarshal(raw, &proposal) != nil || len(proposal.Mapping) == 0 {
		return nil
	}
	return &proposal
}

// sameResumeContent reports whether two mappings say the same thing on the
// page. Inferred tags and weights, the template and the look are left out: an
// AI re-read tags skills a little differently every run, and a reading that
// changes only those has nothing for the owner to review.
func sameResumeContent(a, b json.RawMessage) bool {
	left, okLeft := visibleResumeContent(a)
	right, okRight := visibleResumeContent(b)
	return okLeft && okRight && bytes.Equal(left, right)
}

func visibleResumeContent(raw json.RawMessage) ([]byte, bool) {
	var m Mapping
	if json.Unmarshal(raw, &m) != nil {
		return nil, false
	}
	m.TemplateID = ""
	m.Presentation = nil
	for i := range m.Skills {
		m.Skills[i].Tags = nil
		m.Skills[i].Weight = 0
	}
	for i := range m.Experience {
		stripBulletTags(m.Experience[i].Bullets)
	}
	for i := range m.Projects {
		stripBulletTags(m.Projects[i].Bullets)
	}
	out, err := json.Marshal(m)
	return out, err == nil
}

func stripBulletTags(bullets []Bullet) {
	for i := range bullets {
		bullets[i].Tags = nil
	}
}

// ProposeResumeParse ends a processing run with a proposal: the stored mapping,
// its version and its chunks stay exactly as they were. It has no version
// guard — a proposal never touches the mapping, so a save made while the file
// was read must not throw the reading away.
func (r *Repository) ProposeResumeParse(
	ctx context.Context,
	id, ownerID string,
	rawText, parseStatus, parseError string,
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
	defer tx.Rollback(ctx) //nolint:errcheck
	tag, err := tx.Exec(ctx, `
update linear_job.resumes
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
	defer tx.Rollback(ctx) //nolint:errcheck
	var previousTitle string
	var previousMapping []byte
	err = tx.QueryRow(ctx, `
select title, mapping
  from linear_job.resumes
 where id = $1::uuid
   and owner_profile_id = $2::uuid
   and deleted_at is null
   and mapping_version = $3
   and parse_proposal is not null
   and parse_status <> 'processing'
   and ($4 = '' or parse_proposal->>'createdAt' = $4)
   for update`, resumeID, ownerUUID, int32(expectedVersion), proposalCreatedAt).Scan(&previousTitle, &previousMapping)
	if database.IsNoRows(err) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	if _, err := tx.Exec(ctx, `
update linear_job.resumes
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

// acceptSnapshotLabel names the history entry holding the version a reading replaced.
const acceptSnapshotLabel = "Before using the new reading of your file"

// resumeProcessingSettler ends a run whose result could not be written because
// the owner saved while it ran (the mapping version moved on): the status and
// message land, the owner's mapping stays.
type resumeProcessingSettler interface {
	SettleResumeProcessing(ctx context.Context, id, ownerID, parseStatus, parseError string) (bool, error)
}

var _ resumeProcessingSettler = (*Repository)(nil)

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
update linear_job.resumes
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
update linear_job.resumes
   set parse_proposal = null,
       updated_at = now()
 where id = $1::uuid
   and owner_profile_id = $2::uuid
   and deleted_at is null
   and parse_proposal is not null
   and ($3 = '' or parse_proposal->>'createdAt' = $3)`, resumeID, ownerUUID, proposalCreatedAt)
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

// proposeResumeJob stores a finished reading for review. A reading that says
// exactly what the résumé already says needs no review: the run just ends.
func (h *Handler) proposeResumeJob(
	ctx context.Context,
	store resumeIngestionStore,
	job resumeProcessingJob,
	mapping json.RawMessage,
	parseMode string,
	diagnostics *ResumeParseDiagnostics,
	reviewReason string,
	parseStatus, parseError string,
) {
	if diagnostics == nil {
		diagnostics = laneParseDiagnostics(parseMode, mapping, job.extraction)
	}
	diagnostics.Diagnostics.Ungrounded = groundMapping(mapping, job.rawText)

	var proposal *ResumeParseProposal
	if !sameResumeContent(job.mapping, mapping) {
		proposal = &ResumeParseProposal{
			Mapping:        mapping,
			ParseMode:      parseMode,
			Diagnostics:    diagnostics,
			ReviewReason:   reviewReason,
			BasedOnVersion: job.expectedVersion,
			CreatedAt:      time.Now().UTC(),
		}
	}
	_, current, err := store.ProposeResumeParse(
		ctx, job.resumeID, job.ownerID, job.rawText, parseStatus, parseError, proposal,
	)
	if err != nil {
		slog.Error("resume: persist parse proposal", "resume_id", job.resumeID, "err", err)
		h.recoverInterruptedResumeProcessing(store, job)
		return
	}
	if !current {
		slog.Debug("resume: ignored stale parse proposal", "resume_id", job.resumeID, "mapping_version", job.expectedVersion)
	}
}

func (h *Handler) handleAcceptParseProposal(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	if code, msg := h.requireResumesAccess(ctx, p); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	store, ok := h.repo.(resumeProposalStore)
	if !ok {
		httputil.WriteErr(w, http.StatusNotImplemented, "resume review unavailable")
		return
	}
	var body struct {
		Mapping           json.RawMessage `json:"mapping"`
		ExpectedVersion   *int            `json:"expectedVersion"`
		ProposalCreatedAt string          `json:"proposalCreatedAt"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxGoExtractorFileBytes)
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	if body.ExpectedVersion == nil {
		httputil.WriteErr(w, http.StatusBadRequest, "expectedVersion is required")
		return
	}
	safeMapping, ok := storableResumeMapping(body.Mapping)
	if !ok {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid mapping")
		return
	}
	resume, err := h.repo.GetResumeForOwner(ctx, r.PathValue("id"), p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if resume == nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	proposal := resume.ParseProposal
	if proposal == nil || resume.MappingVersion != *body.ExpectedVersion || resume.ParseStatus == "processing" ||
		!sameProposal(proposal, body.ProposalCreatedAt) {
		httputil.WriteErr(w, http.StatusConflict, "resume changed; reload and review again")
		return
	}
	mapping := presentationForAcceptedReading(resume.Mapping, sanitizeMappingSourceStyle(safeMapping))
	diagnostics := proposal.Diagnostics
	if diagnostics == nil {
		diagnostics = laneParseDiagnostics(proposal.ParseMode, mapping, nil)
	}
	accepted := *diagnostics
	accepted.Diagnostics.Ungrounded = groundMapping(mapping, resume.RawText)

	updated, current, err := store.AcceptResumeParseProposal(
		ctx, resume.ID, p.ID, resume.MappingVersion, body.ProposalCreatedAt,
		mapping, acceptedParseMode(proposal.ParseMode), &accepted,
	)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
		return
	}
	if !current || updated == nil {
		httputil.WriteErr(w, http.StatusConflict, "resume changed; reload and review again")
		return
	}
	h.notifyMappingChanged(ctx, updated.ID, p.ID, updated.Mapping)
	if h.aiIndexingEnabled(ctx, p) {
		h.enqueueMappingIndex(updated.ID, p.ID, updated.MappingVersion, updated.Mapping, updated.RawText)
	}
	httputil.WriteJSON(w, http.StatusOK, updated)
}

// presentationForAcceptedReading takes the reviewed words from the reading and
// the look from the résumé as it is now: a template or style picked while the
// reading waited must not be reverted by accepting it. The reading's section
// titles and order only fill sections the owner never named or ordered.
func presentationForAcceptedReading(current, reviewed json.RawMessage) json.RawMessage {
	var m map[string]json.RawMessage
	if json.Unmarshal(reviewed, &m) != nil || m == nil {
		return reviewed
	}
	var reading map[string]json.RawMessage
	_ = json.Unmarshal(m["presentation"], &reading)
	delete(m, "templateId")
	delete(m, "presentation")
	if titles, ok := reading["sectionTitles"]; ok {
		m["sectionTitles"] = titles
	}
	if order, ok := reading["sectionOrder"]; ok {
		m["sectionOrder"] = order
	}
	stripped, err := json.Marshal(m)
	if err != nil {
		return reviewed
	}
	return adoptParsedSectionTitlesOver(current, resumefocus.PreservePresentationMetadata(current, stripped))
}

// sameProposal reports whether the waiting proposal is the one the owner
// reviewed. An empty createdAt (an older client) skips the check.
func sameProposal(proposal *ResumeParseProposal, createdAt string) bool {
	createdAt = strings.TrimSpace(createdAt)
	if createdAt == "" {
		return true
	}
	reviewed, err := time.Parse(time.RFC3339Nano, createdAt)
	return err == nil && reviewed.Equal(proposal.CreatedAt)
}

// acceptedParseMode keeps parse_mode inside its check constraint.
func acceptedParseMode(mode string) string {
	switch mode {
	case "ai", "python", "basic":
		return mode
	default:
		return "basic"
	}
}

func (h *Handler) handleDismissParseProposal(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	if code, msg := h.requireResumesAccess(ctx, p); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	store, ok := h.repo.(resumeProposalStore)
	if !ok {
		httputil.WriteErr(w, http.StatusNotImplemented, "resume review unavailable")
		return
	}
	var body struct {
		ProposalCreatedAt string `json:"proposalCreatedAt"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil && !errors.Is(err, io.EOF) {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	updated, found, err := store.DismissResumeParseProposal(ctx, r.PathValue("id"), p.ID, body.ProposalCreatedAt)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
		return
	}
	if !found {
		current, getErr := h.repo.GetResumeForOwner(ctx, r.PathValue("id"), p.ID)
		if getErr != nil {
			httputil.LogAndWriteErr(w, getErr, http.StatusInternalServerError, "query failed")
			return
		}
		if current == nil {
			httputil.WriteErr(w, http.StatusNotFound, "not found")
			return
		}
		// A different reading arrived after the one the owner reviewed: it must
		// not be dropped unseen.
		if current.ParseProposal != nil {
			httputil.WriteErr(w, http.StatusConflict, "a new reading is waiting; review it first")
			return
		}
		// Already dismissed or accepted elsewhere: a double click or a second tab
		// lands on the same state.
		updated = current
	}
	httputil.WriteJSON(w, http.StatusOK, updated)
}
