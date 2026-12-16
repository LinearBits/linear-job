package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"runtime/debug"
	"sync"
	"time"

	entitlement "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/LinearBits/linear-job/jobs/ingest"
	"github.com/jackc/pgx/v5/pgtype"
)

// boardScoreJobCap bounds one board-wide scoring pass so a large catalog cannot
// monopolise the process. The newest canonical jobs are preferred (SQL order);
// score-on-ingest (fit_ingest.go) reaches the rest.
const boardScoreJobCap = int32(2500)

const boardScorePersistTimeout = 3 * time.Minute

// boardScoreStore is the DB surface board-wide scoring needs beyond scoreStore.
type boardScoreStore interface {
	scoreStore
	InvalidateMatchScoresForResume(ctx context.Context, resumeID string) (int, error)
	ListActiveJobsForMatch(ctx context.Context, ownerProfileID, unscoredFor string, limit int32) ([]JobMatchData, error)
}

// ListActiveJobsForMatch returns up to limit active, visible canonical jobs
// for scoring, newest first seen first: the shared catalog plus
// ownerProfileID's own extension clips. Another member's clip is never a
// candidate. With unscoredFor set, jobs that résumé already has a score for
// are skipped.
func (r *Repository) ListActiveJobsForMatch(ctx context.Context, ownerProfileID, unscoredFor string, limit int32) ([]JobMatchData, error) {
	if limit <= 0 {
		limit = boardScoreJobCap
	}
	owner, err := optionalProfileUUID(ownerProfileID)
	if err != nil {
		return nil, err
	}
	var unscored pgtype.UUID
	if unscoredFor != "" {
		if unscored, err = database.ParseUUID(unscoredFor); err != nil {
			return nil, err
		}
	}
	rows, err := r.db.Q.ListActiveJobtraceJobsForMatch(ctx, postgres.ListActiveJobtraceJobsForMatchParams{
		OwnerProfileID: owner,
		UnscoredFor:    unscored,
		RowLimit:       limit,
	})
	if err != nil {
		return nil, err
	}
	out := make([]JobMatchData, len(rows))
	for i, row := range rows {
		out[i] = JobMatchData{
			ID:          row.JID,
			Title:       row.Title,
			Department:  row.Department,
			Description: ingest.NormalizeDescription(row.Description),
			CompanyName: row.CompanyName,
		}
	}
	return out, nil
}

// OnResumeMappingChanged invalidates stored scores for the resume, kicks a
// detached board-wide rescore, and runs a zero-token Parse-Once fan-out pass
// to populate blank ApplicantProfile, Answer Library, and ApplyPreferences
// fields without overwriting user edits.
func (h *Handler) OnResumeMappingChanged(ctx context.Context, resumeID, profileID string, mapping json.RawMessage) {
	if h == nil || resumeID == "" {
		return
	}
	if store, ok := h.repo.(boardScoreStore); ok {
		if _, err := store.InvalidateMatchScoresForResume(ctx, resumeID); err != nil {
			slog.Warn("jobs: invalidate match scores failed", "resume", resumeID, "error", err)
		}
	}
	if len(mapping) == 0 || string(mapping) == "null" {
		return
	}
	h.ScoreBoardForResumeDetached(ctx, resumeID, profileID, mapping)
	if profileID != "" {
		h.EnrichFromResumeMappingDetached(ctx, profileID, resumeID, mapping)
	}
}

type boardScoreRun struct {
	token  uint64
	cancel context.CancelFunc
}

// boardScoreRegistry tracks the in-flight detached rescore per résumé.
type boardScoreRegistry struct {
	mu   sync.Mutex
	next uint64
	runs map[string]boardScoreRun
}

var boardScoreRuns = &boardScoreRegistry{runs: map[string]boardScoreRun{}}

func (r *boardScoreRegistry) start(resumeID string, cancel context.CancelFunc) uint64 {
	r.mu.Lock()
	defer r.mu.Unlock()
	if prev, ok := r.runs[resumeID]; ok {
		prev.cancel()
	}
	r.next++
	r.runs[resumeID] = boardScoreRun{token: r.next, cancel: cancel}
	return r.next
}

// running reports whether a detached rescore for the résumé is in flight.
func (r *boardScoreRegistry) running(resumeID string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	_, ok := r.runs[resumeID]
	return ok
}

func (r *boardScoreRegistry) finish(resumeID string, token uint64) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if cur, ok := r.runs[resumeID]; ok && cur.token == token {
		delete(r.runs, resumeID)
	}
}

// ScoreBoardForResumeDetached scores the active catalog against a resume off the
// request path. Failures are logged; they never surface to the caller.
func (h *Handler) ScoreBoardForResumeDetached(ctx context.Context, resumeID, profileID string, mapping json.RawMessage) {
	if h == nil || resumeID == "" || len(mapping) == 0 {
		return
	}
	if _, ok := h.repo.(boardScoreStore); !ok {
		return
	}
	detached, cancel := context.WithTimeout(context.WithoutCancel(ctx), boardScorePersistTimeout)
	// One pass per résumé: a newer save cancels the older pass so it can't
	// overwrite fresher scores or stack up board-wide rescoring work.
	token := boardScoreRuns.start(resumeID, cancel)
	go func() {
		defer boardScoreRuns.finish(resumeID, token)
		defer cancel()
		// User-traffic-triggered (a résumé save/update), not a scheduled
		// worker — an unrecovered panic here would still crash the whole
		// API process, same as one in a background loop.
		defer func() {
			if r := recover(); r != nil {
				slog.Error("jobs: board score panicked; recovered",
					"resume", resumeID, "panic", r, "stack", string(debug.Stack()))
			}
		}()
		if err := h.ScoreBoardForResume(detached, resumeID, profileID, mapping); err != nil && !errors.Is(err, context.Canceled) {
			slog.Warn("jobs: board score failed", "resume", resumeID, "error", err)
		}
	}()
}

// ScoreBoardForResume scores active jobs against the resume mapping and persists
// match scores through scoreFit. When job embeddings exist, ANN shortlists
// candidates first and the lexicon score is blended with cosine; otherwise the
// newest canonical jobs up to the cap are scored lexicon only.
func (h *Handler) ScoreBoardForResume(ctx context.Context, resumeID, profileID string, mapping json.RawMessage) error {
	store, ok := h.repo.(boardScoreStore)
	if !ok {
		return nil
	}
	candidates, vectorByID, err := h.boardScoreCandidates(ctx, profileID, mapping)
	if err != nil {
		slog.Debug("jobs: ANN shortlist unavailable; scoring newest-active", "error", err)
	}
	return scoreBoardAgainstStore(ctx, store, resumeID, profileID, mapping, candidates, vectorByID)
}

// scoreBoardAgainstStore scores jobs (or newest-active when candidates empty) and
// persists via the boardScoreStore. Extracted for unit tests without a full Store.
func scoreBoardAgainstStore(
	ctx context.Context,
	store boardScoreStore,
	resumeID string,
	ownerProfileID string,
	mapping json.RawMessage,
	candidates []JobMatchData,
	vectorByID map[string]int,
) error {
	if store == nil {
		return nil
	}
	if _, err := database.ParseUUID(resumeID); err != nil {
		return err
	}
	catalog, err := store.ListActiveJobsForMatch(ctx, ownerProfileID, "", boardScoreJobCap)
	if err != nil {
		return err
	}
	jobs := mergeMatchCandidates(candidates, catalog)
	scores := make(map[string]MatchResult, len(jobs))
	matcher := newResumeMatcher(mapping)
	for _, job := range jobs {
		scores[job.ID] = scoreFit(matcher, job, vectorByID[job.ID]).Result()
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	failed := writeMatchScores(ctx, store, resumeID, scores)
	if err := ctx.Err(); err != nil {
		return err
	}
	slog.Info("jobs: board score complete", "resume", resumeID, "jobs", len(scores), "failed", failed)
	return nil
}

func mergeMatchCandidates(candidates, catalog []JobMatchData) []JobMatchData {
	if len(candidates) == 0 {
		return catalog
	}
	if len(catalog) == 0 {
		return candidates
	}
	seen := make(map[string]struct{}, len(candidates))
	merged := make([]JobMatchData, 0, len(candidates)+len(catalog))
	for _, job := range candidates {
		seen[job.ID] = struct{}{}
		merged = append(merged, job)
	}
	for _, job := range catalog {
		if _, ok := seen[job.ID]; ok {
			continue
		}
		merged = append(merged, job)
	}
	return merged
}

// boardScoreCandidates returns an ANN shortlist and per-job vector scores when
// embeddings are available; nil/empty candidates means "fall back to full
// newest-active list".
func (h *Handler) boardScoreCandidates(ctx context.Context, profileID string, mapping json.RawMessage) ([]JobMatchData, map[string]int, error) {
	annStore, ok := h.repo.(jobEmbeddingStore)
	if !ok {
		return nil, nil, nil
	}
	ai, err := h.boardScoreEmbedder(ctx, profileID)
	if err != nil || ai == nil {
		return nil, nil, err
	}
	if !ai.Enabled() {
		return nil, nil, nil
	}
	neighbors, err := annRetrieveJobs(ctx, annStore, ai, profileID, mapping, 200)
	if err != nil || len(neighbors) == 0 {
		return nil, nil, err
	}
	jobs := make([]JobMatchData, len(neighbors))
	vectorByID := make(map[string]int, len(neighbors))
	for i, n := range neighbors {
		jobs[i] = n.Job
		vectorByID[n.Job.ID] = cosineToScore(n.Cosine)
	}
	return jobs, vectorByID, nil
}

func (h *Handler) boardScoreEmbedder(ctx context.Context, profileID string) (Embedder, error) {
	if h.embedding != nil && h.embedding.Enabled() {
		if _, remote := h.embedding.(*resumeopenai.Client); !remote {
			return h.embedding, nil
		}
	}
	client, err := h.boardScoreAIClient(ctx, profileID)
	if err != nil || client == nil || !client.SupportsEmbeddings() {
		return nil, err
	}
	return client, nil
}

func (h *Handler) boardScoreAIClient(ctx context.Context, profileID string) (*resumeopenai.Client, error) {
	if profileID == "" {
		return nil, nil
	}
	ai, err := h.resolveAIFeatureClient(ctx, profileID, FeatureResume, ModeBackground)
	if err != nil || ai == nil || ai != h.ai {
		return ai, err
	}
	p, err := h.profileByID(ctx, profileID)
	if err != nil {
		return nil, err
	}
	if !h.hasEntitlement(ctx, p, entitlement.FlagAIResume) {
		return nil, nil
	}
	return ai, nil
}

var _ boardScoreStore = (*Repository)(nil)
