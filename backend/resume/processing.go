package resume

import (
	"context"
	"encoding/json"
	"log/slog"
	"strings"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
	"github.com/LinearBits/linear-bits/shared/safe"
	"github.com/LinearBits/linear-job/internal/resumefocus"
)

const (
	maxConcurrentResumeProcesses = 2
	maxPendingResumeProcesses    = 16
	resumeProcessingTimeout      = 9 * time.Minute
	resumeEmbeddingTimeout       = 5 * time.Second
	resumeProcessingLease        = resumeProcessingTimeout + time.Minute
	resumeRecoverySweepInterval  = time.Minute
	resumeRecoveryPersistTimeout = 10 * time.Second

	// Surfaced on the resume row + Job UI when no LLM provider key is available
	// to build the structured editable version from the uploaded file.
	parseErrAIKeyRequired = "Connect your LLM API key in Settings → AI to generate an editable version from your uploaded file."
	parseErrAIReadFailed  = "We could not parse every section of this file with AI. Review your editable draft or retry."
	parseErrInterrupted   = "Resume processing was interrupted. Retry from the resume editor."
)

type resumeProcessingRecoveryStore interface {
	RecoverStaleResumeProcessing(ctx context.Context, staleBefore time.Time) (int64, error)
}

var _ resumeProcessingRecoveryStore = (*Repository)(nil)

// resumeProcessingLeaseStore restarts a job's lease when its worker starts.
// The lease (updated_at) is taken at enqueue, but a job can wait behind the
// active ones for longer than the recovery cutoff: the sweep then marked it
// interrupted while it was still queued, and the AI reading it paid for was
// thrown away when completion found the row no longer processing.
type resumeProcessingLeaseStore interface {
	RenewResumeProcessingLease(ctx context.Context, id, ownerID string) (bool, error)
}

var _ resumeProcessingLeaseStore = (*Repository)(nil)

type resumeProcessingKind uint8

const (
	resumeProcessSource resumeProcessingKind = iota
)

type resumeProcessingJob struct {
	kind            resumeProcessingKind
	resumeID        string
	ownerID         string
	expectedVersion int
	rawText         string
	mapping       json.RawMessage
	parseMode     string
	useAI         bool
	initialUpload bool
	// extraction records how rawText was produced, so provenance survives into
	// persisted diagnostics across both initial processing and retries.
	extraction *ExtractionInfo
}

// resumeBackgroundProcessor bounds both queued goroutines and active AI calls
// without keeping idle per-handler workers alive in tests or short-lived tools.
type resumeBackgroundProcessor struct {
	pending chan struct{}
	active  chan struct{}
}

func newResumeBackgroundProcessor() *resumeBackgroundProcessor {
	return &resumeBackgroundProcessor{
		pending: make(chan struct{}, maxPendingResumeProcesses),
		active:  make(chan struct{}, maxConcurrentResumeProcesses),
	}
}

func (p *resumeBackgroundProcessor) submit(run func(context.Context)) bool {
	if p == nil {
		return false
	}
	select {
	case p.pending <- struct{}{}:
	default:
		return false
	}

	go func() {
		defer func() {
			<-p.pending
			if recovered := recover(); recovered != nil {
				slog.Error("resume: background processing panic", "panic", recovered)
			}
		}()
		p.active <- struct{}{}
		defer func() { <-p.active }()

		ctx, cancel := context.WithTimeout(context.Background(), resumeProcessingTimeout)
		defer cancel()
		run(ctx)
	}()
	return true
}

func (h *Handler) enqueueResumeProcessing(store resumeIngestionStore, job resumeProcessingJob) bool {
	if h.processor == nil {
		return false
	}
	return h.processor.submit(func(ctx context.Context) {
		defer func() {
			if recovered := recover(); recovered != nil {
				slog.Error("resume: processing panic", "resume_id", job.resumeID, "panic", recovered)
				h.recoverInterruptedResumeProcessing(store, job)
			}
		}()
		h.runResumeProcessing(ctx, store, job)
	})
}

// enqueueMappingIndex upgrades a saved mapping's chunks to provider
// embeddings in the background. The save already stored local chunks, so a
// full queue simply skips the upgrade.
func (h *Handler) enqueueMappingIndex(resumeID, ownerID string, version int, mapping json.RawMessage, rawText string) bool {
	store, ok := h.repo.(resumeChunkIndexStore)
	if !ok || h.processor == nil {
		return false
	}
	mapping = append(json.RawMessage(nil), mapping...)
	return h.processor.submit(func(ctx context.Context) {
		h.indexSavedMapping(ctx, store, resumeID, ownerID, version, mapping, rawText)
	})
}

func (h *Handler) indexSavedMapping(
	ctx context.Context,
	store resumeChunkIndexStore,
	resumeID, ownerID string,
	version int,
	mapping json.RawMessage,
	rawText string,
) {
	aiClient, err := h.resolveAIFeatureClient(ctx, ownerID, profile.FeatureResume, profile.ModeBackground)
	if err != nil {
		slog.Warn("resume: resolve AI provider for indexing", "resume_id", resumeID, "err", err)
		return
	}
	if aiClient == nil || !aiClient.Enabled() {
		return
	}
	chunks := embedResumeChunks(ctx, aiClient, BuildResumeChunks(mapping, rawText), resumeID)
	current, err := store.IndexResumeChunks(ctx, resumeID, ownerID, version, chunks)
	if err != nil {
		slog.Error("resume: persist mapping index", "resume_id", resumeID, "err", err)
		return
	}
	if !current {
		slog.Debug("resume: ignored stale mapping index", "resume_id", resumeID, "mapping_version", version)
		return
	}
	// Board match scores read the embeddings: rescore once they land.
	h.notifyMappingChanged(ctx, resumeID, ownerID, mapping)
}

// StartProcessingRecovery runs the résumé housekeeping loops: stale
// processing leases every minute, and the purge of deleted résumés whose
// restore window has closed every hour.
func (h *Handler) StartProcessingRecovery(ctx context.Context) {
	h.startDeletedResumePurge(ctx)
	h.startOriginalCompaction(ctx)
	store, ok := h.repo.(resumeProcessingRecoveryStore)
	if !ok {
		return
	}
	sweep := func(ctx context.Context, now time.Time) { h.recoverStaleResumeProcessing(ctx, store, now) }
	sweepSafely(ctx, "resume.stale_recovery", time.Now().UTC(), sweep)
	safe.Go(ctx, "resume.stale_recovery", func(ctx context.Context) {
		repeatSweep(ctx, "resume.stale_recovery", resumeRecoverySweepInterval, sweep)
	})
}

// repeatSweep runs sweep every interval until ctx ends. A sweep that panics
// is reported and costs only that pass.
func repeatSweep(ctx context.Context, name string, interval time.Duration, sweep func(context.Context, time.Time)) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			sweepSafely(ctx, name, now.UTC(), sweep)
		}
	}
}

func sweepSafely(ctx context.Context, name string, now time.Time, sweep func(context.Context, time.Time)) {
	defer safe.Recover(ctx, name)
	sweep(ctx, now)
}

func (h *Handler) recoverStaleResumeProcessing(
	ctx context.Context, store resumeProcessingRecoveryStore, now time.Time,
) {
	recoveryCtx, cancel := context.WithTimeout(ctx, resumeRecoveryPersistTimeout)
	defer cancel()
	recovered, err := store.RecoverStaleResumeProcessing(
		recoveryCtx, now.Add(-resumeProcessingLease),
	)
	if err != nil {
		slog.Error("resume: recover stale processing leases", "err", err)
		return
	}
	if recovered > 0 {
		slog.Warn("resume: recovered interrupted processing leases", "count", recovered)
	}
}

func (h *Handler) runResumeProcessing(ctx context.Context, store resumeIngestionStore, job resumeProcessingJob) {
	if lease, ok := store.(resumeProcessingLeaseStore); ok {
		current, err := lease.RenewResumeProcessingLease(ctx, job.resumeID, job.ownerID)
		if err != nil {
			slog.Warn("resume: renew processing lease", "resume_id", job.resumeID, "err", err)
		} else if !current {
			// Recovered (or deleted) while queued: no completion could land.
			slog.Info("resume: queued processing no longer current", "resume_id", job.resumeID)
			return
		}
	}
	fallbackChunks := BuildResumeChunks(job.mapping, job.rawText)
	fallbackMode := job.parseMode
	if fallbackMode == "" {
		fallbackMode = "basic"
	}

	// Re-read the saved source with the owner's configured LLM or the staff platform key.
	// Only an unedited legacy draft can receive the result directly.
	var aiClient *resumeopenai.Client
	var aiErr error
	if job.useAI {
		aiClient, aiErr = h.resolveAIFeatureClient(ctx, job.ownerID, profile.FeatureResume, profile.ModeBackground)
	}
	if aiErr == nil && aiClient != nil && aiClient.Enabled() {
		parseStart := time.Now()
		parseRes, err := aiClient.ParseResumeWithUsage(ctx, job.rawText)
		h.recordResumeAIUsageTokens(ctx, job.ownerID, aiClient, parseStart, parseRes.PromptTokens, parseRes.CompletionTokens, err)
		aiMapping := parseRes.Raw
		var sections Mapping
		switch {
		case err != nil:
			aiErr = err
			slog.Warn("resume: AI parse failed", "resume_id", job.resumeID, "err", err)
		case json.Unmarshal(aiMapping, &sections) == nil && usableAISections(sections):
			adopted := adoptParsedSectionTitlesOver(job.mapping, adoptSuggestedTemplateOver(job.mapping, aiMapping))
			reading := resumefocus.PreservePresentationMetadata(job.mapping, adopted)
			if job.initialUpload {
				h.completeResumeJob(
					ctx, store, job, reading, "ready", "ai", "",
					nil, BuildResumeChunks(reading, job.rawText),
				)
				return
			}
			h.proposeResumeJob(ctx, store, job, reading, "ai", nil, "", "ready", "")
			return
		default:
			// The provider responded but could not identify the sections.
			slog.Warn("resume: AI parse returned unusable resume sections", "resume_id", job.resumeID)
			h.settleUnreadResumeJob(ctx, store, job, fallbackMode, parseErrAIReadFailed, fallbackChunks)
			return
		}
	}

	if aiErr != nil {
		slog.Warn("resume: AI parsing failed", "resume_id", job.resumeID, "err", aiErr)
		h.settleUnreadResumeJob(ctx, store, job, fallbackMode,
			"The source is safe, but AI parsing failed. Check your AI provider key or retry.", fallbackChunks)
		return
	}
	h.settleUnreadResumeJob(ctx, store, job, fallbackMode, parseErrAIKeyRequired, fallbackChunks)
}

// settleUnreadResumeJob ends a run the user's LLM could not read. Parsing is
// strictly LLM-only, so the existing mapping is preserved with needs_review
// instead of falling back to a heuristic basic-mapping draft.
func (h *Handler) settleUnreadResumeJob(
	ctx context.Context, store resumeIngestionStore, job resumeProcessingJob,
	fallbackMode, message string, fallbackChunks []ResumeChunk,
) {
	h.completeResumeJob(
		ctx, store, job, job.mapping, "needs_review", fallbackMode,
		message, nil, fallbackChunks,
	)
}

// A non-empty array can still contain blank rows. A date range occupying
// the employer or title field is also a broken reading, even when the summary
// was extracted correctly. Do not guess which adjacent role it belongs to.
func usableAISections(m Mapping) bool {
	found := strings.TrimSpace(m.Summary) != ""
	for _, job := range m.Experience {
		for _, value := range []string{job.Company, job.Role} {
			value = strings.TrimSpace(value)
			if value == "" {
				continue
			}
			if span := dateRangeRe.FindStringIndex(value); span != nil && span[0] == 0 && span[1] == len(value) {
				return false
			}
			found = true
		}
	}
	for _, skill := range m.Skills {
		found = found || strings.TrimSpace(skill.Name) != ""
	}
	for _, entry := range m.Education {
		found = found || strings.TrimSpace(entry.School) != "" || strings.TrimSpace(entry.Degree) != ""
	}
	for _, project := range m.Projects {
		found = found || strings.TrimSpace(project.Name) != ""
	}
	return found
}

func materiallyEmptyResumeMapping(raw json.RawMessage) bool {
	var mapping Mapping
	if len(raw) == 0 || json.Unmarshal(raw, &mapping) != nil {
		return true
	}
	return strings.TrimSpace(mapping.Summary) == "" &&
		len(mapping.Skills) == 0 &&
		len(mapping.Experience) == 0 &&
		len(mapping.Projects) == 0 &&
		len(mapping.Education) == 0
}

func embedResumeChunks(ctx context.Context, aiClient interface {
	Embed(context.Context, []string) ([][]float64, error)
	EmbeddingModel() string
}, chunks []ResumeChunk, resumeID string) []ResumeChunk {
	out, _ := embedResumeChunksWithErr(ctx, aiClient, chunks, resumeID)
	return out
}

func embedResumeChunksWithErr(ctx context.Context, aiClient interface {
	Embed(context.Context, []string) ([][]float64, error)
	EmbeddingModel() string
}, chunks []ResumeChunk, resumeID string) ([]ResumeChunk, error) {
	if len(chunks) == 0 {
		return chunks, nil
	}
	inputs := make([]string, len(chunks))
	for i := range chunks {
		inputs[i] = chunks[i].Content
	}
	embedCtx, cancel := context.WithTimeout(ctx, resumeEmbeddingTimeout)
	defer cancel()
	vectors, err := aiClient.Embed(embedCtx, inputs)
	if err != nil {
		slog.Debug("resume: embeddings unavailable; local semantic chunks retained", "resume_id", resumeID, "err", err)
		return EnsureLocalChunkEmbeddings(chunks), err
	}
	return EnsureLocalChunkEmbeddings(ApplyResumeEmbeddings(chunks, vectors, aiClient.EmbeddingModel())), nil
}

// completeResumeJob persists a finished parse. diagnostics may be nil, in which
// case provenance is synthesized from the mapping for the lane named by
// parseMode — so every stored resume reports which engine produced it, including
// the fallbacks that never reached an ML engine.
func (h *Handler) completeResumeJob(
	ctx context.Context,
	store resumeIngestionStore,
	job resumeProcessingJob,
	mapping json.RawMessage,
	parseStatus, parseMode, parseError string,
	diagnostics *ResumeParseDiagnostics,
	chunks []ResumeChunk,
) {
	chunks = EnsureLocalChunkEmbeddings(chunks)
	if diagnostics == nil {
		diagnostics = laneParseDiagnostics(parseMode, mapping, job.extraction)
	}
	_, current, err := store.CompleteResumeProcessing(
		ctx, job.resumeID, job.ownerID, job.expectedVersion, job.rawText, mapping,
		parseStatus, parseMode, parseError, diagnostics, chunks,
	)
	if err != nil {
		slog.Error("resume: persist background processing", "resume_id", job.resumeID, "err", err)
		h.recoverInterruptedResumeProcessing(store, job)
		return
	}
	if !current {
		// The owner saved while the run went on: their mapping stands, and the
		// run still has to leave "processing" with its message.
		if settler, ok := store.(resumeProcessingSettler); ok {
			if _, err := settler.SettleResumeProcessing(ctx, job.resumeID, job.ownerID, parseStatus, parseError); err != nil {
				slog.Error("resume: settle background processing", "resume_id", job.resumeID, "err", err)
			}
		}
		slog.Debug("resume: kept the edited mapping over a stale background result", "resume_id", job.resumeID, "mapping_version", job.expectedVersion)
		return
	}
	// Board match scores are derived from the mapping — invalidate + rescore
	// whenever a ready (or needs_review draft) mapping lands.
	h.notifyMappingChanged(ctx, job.resumeID, job.ownerID, mapping)
}

func (h *Handler) recoverInterruptedResumeProcessing(
	store resumeIngestionStore, job resumeProcessingJob,
) {
	recoveryCtx, cancel := context.WithTimeout(context.Background(), resumeRecoveryPersistTimeout)
	defer cancel()
	parseMode := strings.TrimSpace(job.parseMode)
	if parseMode == "" {
		parseMode = "basic"
	}
	diagnostics := laneParseDiagnostics(parseMode, job.mapping, job.extraction)
	updated, current, err := store.CompleteResumeProcessing(
		recoveryCtx, job.resumeID, job.ownerID, job.expectedVersion, job.rawText, job.mapping,
		"needs_review", parseMode, parseErrInterrupted, diagnostics,
		BuildResumeChunks(job.mapping, job.rawText),
	)
	if err != nil {
		slog.Error("resume: persist interrupted processing recovery", "resume_id", job.resumeID, "err", err)
		return
	}
	if !current || updated == nil {
		return
	}
	h.notifyMappingChanged(recoveryCtx, job.resumeID, job.ownerID, job.mapping)
}

func (h *Handler) finishUnqueuedResumeProcessing(
	ctx context.Context,
	store resumeIngestionStore,
	job resumeProcessingJob,
	parseStatus, parseError string,
	chunks []ResumeChunk,
) *Resume {
	parseMode := job.parseMode
	if parseMode == "" {
		parseMode = "basic"
	}
	diagnostics := laneParseDiagnostics(parseMode, job.mapping, job.extraction)
	updated, current, err := store.CompleteResumeProcessing(
		ctx, job.resumeID, job.ownerID, job.expectedVersion, job.rawText, job.mapping,
		parseStatus, parseMode, parseError,
		diagnostics, chunks,
	)
	if err != nil {
		slog.Error("resume: recover saturated processing queue", "resume_id", job.resumeID, "err", err)
		return nil
	}
	if !current {
		slog.Debug("resume: ignored stale queue recovery", "resume_id", job.resumeID, "mapping_version", job.expectedVersion)
		return nil
	}
	h.notifyMappingChanged(ctx, job.resumeID, job.ownerID, job.mapping)
	return updated
}
