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

	"github.com/LinearBits/linear-bits/shared/httputil"

	"github.com/LinearBits/linear-job/internal/resumefocus"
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
// page. Inferred tags and weights, the glossary, the template and the look are left out: an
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
	m.Glossary = nil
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

// acceptSnapshotLabel names the history entry holding the version a reading replaced.
const acceptSnapshotLabel = "Before using the new reading of your file"

// resumeProcessingSettler ends a run whose result could not be written because
// the owner saved while it ran (the mapping version moved on): the status and
// message land, the owner's mapping stays.
type resumeProcessingSettler interface {
	SettleResumeProcessing(ctx context.Context, id, ownerID, parseStatus, parseError string) (bool, error)
}

var _ resumeProcessingSettler = (*Repository)(nil)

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
		slog.ErrorContext(ctx, "resume: persist parse proposal", "resume_id", job.resumeID, "err", err)
		h.recoverInterruptedResumeProcessing(store, job)
		return
	}
	if !current {
		slog.DebugContext(ctx, "resume: ignored stale parse proposal", "resume_id", job.resumeID, "mapping_version", job.expectedVersion)
	}
}

func (h *Handler) handleAcceptParseProposal(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	if code, msg := h.requireResumesAccess(ctx, p); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	store, ok := h.repo.(resumeProposalStore)
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusNotImplemented, "", "resume review unavailable")
		return
	}
	var body struct {
		Mapping           json.RawMessage `json:"mapping"`
		ExpectedVersion   *int            `json:"expectedVersion"`
		ProposalCreatedAt string          `json:"proposalCreatedAt"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxGoExtractorFileBytes)
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSONBodyErr(w, r, err, "invalid json")
		return
	}
	if body.ExpectedVersion == nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "expectedVersion is required")
		return
	}
	safeMapping, ok := storableResumeMapping(body.Mapping)
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid mapping")
		return
	}
	resume, err := h.repo.GetResumeForOwner(ctx, r.PathValue("id"), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if resume == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	proposal := resume.ParseProposal
	if proposal == nil || resume.MappingVersion != *body.ExpectedVersion || resume.ParseStatus == "processing" ||
		!sameProposal(proposal, body.ProposalCreatedAt) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "resume changed; reload and review again")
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
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	if !current || updated == nil {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "resume changed; reload and review again")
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
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	if code, msg := h.requireResumesAccess(ctx, p); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	store, ok := h.repo.(resumeProposalStore)
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusNotImplemented, "", "resume review unavailable")
		return
	}
	var body struct {
		ProposalCreatedAt string `json:"proposalCreatedAt"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil && !errors.Is(err, io.EOF) {
		writeJSONBodyErr(w, r, err, "invalid json")
		return
	}
	updated, found, err := store.DismissResumeParseProposal(ctx, r.PathValue("id"), p.ID, body.ProposalCreatedAt)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	if !found {
		current, getErr := h.repo.GetResumeForOwner(ctx, r.PathValue("id"), p.ID)
		if getErr != nil {
			httputil.LogAndWriteErrForRequest(w, r, getErr, http.StatusInternalServerError, "query failed")
			return
		}
		if current == nil {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
			return
		}
		// A different reading arrived after the one the owner reviewed: it must
		// not be dropped unseen.
		if current.ParseProposal != nil {
			httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "a new reading is waiting; review it first")
			return
		}
		// Already dismissed or accepted elsewhere: a double click or a second tab
		// lands on the same state.
		updated = current
	}
	httputil.WriteJSON(w, http.StatusOK, updated)
}
