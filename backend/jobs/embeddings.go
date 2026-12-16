package jobs

import (
	"context"
	"encoding/json"
	"log/slog"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/access"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/LinearBits/linear-job/jobs/ingest"
)

const (
	jobEmbeddingBatch        = 40
	jobEmbeddingCatalogCap   = int32(5000)
	jobEmbeddingWorkerDelay  = 3 * time.Minute
	jobEmbeddingInterval     = 2 * time.Hour
	jobEmbeddingBatches      = 60
	maxEmbedDescriptionRunes = 6000
)

type jobEmbeddingStore interface {
	ListJobsWithEmbeddings(ctx context.Context, ownerProfileID string, limit int32, model string) ([]jobEmbedded, error)
	ListJobsNeedingEmbedding(ctx context.Context, limit int32, model string) ([]jobEmbedSource, error)
	// CountBoardJobsMissingEmbedding counts the jobs in a profile's board
	// window (the same rows ListJobsWithEmbeddings reads) with no vector in
	// model yet.
	CountBoardJobsMissingEmbedding(ctx context.Context, ownerProfileID string, limit int32, model string) (int, error)
	SetJobEmbedding(ctx context.Context, jobID string, embedding []float64, model string) error
}

type jobEmbedded struct {
	JobMatchData
	Embedding []float64
}

type jobEmbedSource struct {
	ID          string
	Title       string
	Description string
}

// Keep ANN queries in one vector space while older jobs are re-embedded. A
// member's private extension clip is a candidate only for its owner ($3).
const jobsWithEmbeddingModelQuery = `
select j.id::text, j.title, j.department, j.description, c.name, j.embedding
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
where j.status = 'active' and not j.hidden and j.is_canonical
  and (j.owner_profile_id is null or j.owner_profile_id = $3::uuid)
  and j.embedding_dimensions > 0 and j.embedding_model = $1
order by j.last_seen_at desc
limit $2`

// boardJobsMissingEmbeddingQuery counts, among the newest jobs a profile's
// board can show, those with no vector in the model, so other members'
// private captures and duplicates never hold back vector retrieval.
const boardJobsMissingEmbeddingQuery = `
select count(*) from (
  select j.embedding_dimensions, j.embedding_model
  from linear_job.jobtrace_jobs j
  where j.status = 'active' and not j.hidden and j.is_canonical
    and (j.owner_profile_id is null or j.owner_profile_id = $3::uuid)
    and (j.title <> '' or j.description <> '')
  order by j.last_seen_at desc
  limit $2
) recent
where coalesce(recent.embedding_dimensions, 0) = 0 or coalesce(recent.embedding_model, '') <> $1`

const jobsNeedingEmbeddingModelQuery = `
select id::text, title, description
from linear_job.jobtrace_jobs
where status = 'active' and not hidden and is_canonical
  and (coalesce(embedding_dimensions, 0) = 0 or coalesce(embedding_model, '') <> $1)
  and (title <> '' or description <> '')
order by last_seen_at desc
limit $2`

func (r *Repository) ListJobsWithEmbeddings(ctx context.Context, ownerProfileID string, limit int32, model string) ([]jobEmbedded, error) {
	if limit <= 0 {
		limit = jobEmbeddingCatalogCap
	}
	owner, err := optionalProfileUUID(ownerProfileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, jobsWithEmbeddingModelQuery, model, limit, owner)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]jobEmbedded, 0)
	for rows.Next() {
		var item jobEmbedded
		var description string
		if err := rows.Scan(&item.ID, &item.Title, &item.Department, &description, &item.CompanyName, &item.Embedding); err != nil {
			return nil, err
		}
		if len(item.Embedding) == 0 {
			continue
		}
		item.Description = ingest.NormalizeDescription(description)
		out = append(out, item)
	}
	return out, rows.Err()
}

func (r *Repository) CountBoardJobsMissingEmbedding(ctx context.Context, ownerProfileID string, limit int32, model string) (int, error) {
	if limit <= 0 {
		limit = jobEmbeddingCatalogCap
	}
	owner, err := optionalProfileUUID(ownerProfileID)
	if err != nil {
		return 0, err
	}
	var missing int
	err = r.db.Pool().QueryRow(ctx, boardJobsMissingEmbeddingQuery, model, limit, owner).Scan(&missing)
	return missing, err
}

func (r *Repository) ListJobsNeedingEmbedding(ctx context.Context, limit int32, model string) ([]jobEmbedSource, error) {
	if limit <= 0 {
		limit = int32(jobEmbeddingBatch)
	}
	rows, err := r.db.Pool().Query(ctx, jobsNeedingEmbeddingModelQuery, model, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]jobEmbedSource, 0)
	for rows.Next() {
		var item jobEmbedSource
		if err := rows.Scan(&item.ID, &item.Title, &item.Description); err != nil {
			return nil, err
		}
		item.Description = ingest.NormalizeDescription(item.Description)
		out = append(out, item)
	}
	return out, rows.Err()
}

func (r *Repository) SetJobEmbedding(ctx context.Context, jobID string, embedding []float64, model string) error {
	uid, err := database.ParseUUID(jobID)
	if err != nil {
		return err
	}
	if model == "" || len(embedding) == 0 {
		return nil
	}
	return r.db.Q.SetJobtraceJobEmbedding(ctx, postgres.SetJobtraceJobEmbeddingParams{
		Column1:             uid,
		Column2:             embedding,
		EmbeddingModel:      model,
		EmbeddingDimensions: int32(len(embedding)),
	})
}

var _ jobEmbeddingStore = (*Repository)(nil)

type Embedder interface {
	Enabled() bool
	Embed(ctx context.Context, input []string) ([][]float64, error)
	EmbeddingModel() string
}

// StartEmbeddingWorker periodically embeds active jobs missing the current model,
// skipping passes while enabled is off.
func StartEmbeddingWorker(ctx context.Context, store jobEmbeddingStore, ai Embedder, enabled access.Switch) {
	if store == nil || ai == nil || !ai.Enabled() {
		slog.Info("jobs: embedding worker disabled (no AI embeddings)")
		return
	}
	run := func() {
		if !enabled.On(ctx) {
			return
		}
		total := 0
		for range jobEmbeddingBatches {
			n, err := EmbedPendingJobs(ctx, store, ai, jobEmbeddingBatch)
			total += n
			if err != nil {
				slog.Warn("jobs: embedding pass failed", "error", err)
				return
			}
			if n == 0 {
				break
			}
		}
		if total > 0 {
			slog.Info("jobs: embedding pass", "embedded", total)
		}
	}
	if !sleepOrDoneJobs(ctx, jobEmbeddingWorkerDelay) {
		return
	}
	run()
	ticker := time.NewTicker(jobEmbeddingInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			run()
		}
	}
}

func sleepOrDoneJobs(ctx context.Context, d time.Duration) bool {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}

// EmbedPendingJobs embeds up to limit jobs missing vectors for the current model.
func EmbedPendingJobs(ctx context.Context, store jobEmbeddingStore, ai Embedder, limit int) (int, error) {
	if store == nil || ai == nil || !ai.Enabled() {
		return 0, nil
	}
	if limit <= 0 {
		limit = jobEmbeddingBatch
	}
	pending, err := store.ListJobsNeedingEmbedding(ctx, int32(limit), ai.EmbeddingModel())
	if err != nil {
		return 0, err
	}
	if len(pending) == 0 {
		return 0, nil
	}
	inputs := make([]string, len(pending))
	for i, j := range pending {
		inputs[i] = jobEmbedText(j.Title, j.Description)
	}
	vecs, err := ai.Embed(ctx, inputs)
	if err != nil {
		return 0, err
	}
	model := ai.EmbeddingModel()
	updated := 0
	for i, j := range pending {
		if i >= len(vecs) || len(vecs[i]) == 0 {
			continue
		}
		if err := store.SetJobEmbedding(ctx, j.ID, vecs[i], model); err != nil {
			slog.Warn("jobs: set embedding failed", "job", j.ID, "error", err)
			continue
		}
		updated++
	}
	return updated, nil
}

func jobEmbedText(title, description string) string {
	desc := strings.TrimSpace(description)
	if runes := []rune(desc); len(runes) > maxEmbedDescriptionRunes {
		desc = string(runes[:maxEmbedDescriptionRunes])
	}
	return strings.TrimSpace(title) + "\n\n" + desc
}

type scoredJob struct {
	job   JobMatchData
	score float64
}

// annCandidate is one ANN neighbor with cosine retained for hybrid board scoring.
type annCandidate struct {
	Job    JobMatchData
	Cosine float64
}

const (
	lexiconBlendWeight         = 0.55
	vectorBlendWeight          = 0.45
	maxResumeQuerySummaryRunes = 400
)

// cosineToScore maps cosine similarity into a 0-100 vector_score.
func cosineToScore(c float64) int {
	if math.IsNaN(c) || math.IsInf(c, 0) {
		return 0
	}
	if c < 0 {
		c = 0
	}
	if c > 1 {
		c = 1
	}
	return int(math.Round(c * 100))
}

// blendMatchScore combines lexicon and vector scores when ANN contributed.
func blendMatchScore(lexiconScore, vectorScore int) int {
	if vectorScore <= 0 {
		return lexiconScore
	}
	blended := lexiconBlendWeight*float64(lexiconScore) + vectorBlendWeight*float64(vectorScore)
	return int(clampScore(int(math.Round(blended))))
}

// applyVectorBlend sets VectorScore and rewrites Score/verdict/summary when ANN
// scored the pair. "Needs review" (no detectable requirements) is preserved.
func applyVectorBlend(m MatchResult, vectorScore int) MatchResult {
	if vectorScore <= 0 {
		return m
	}
	m.VectorScore = vectorScore
	lexicon := m.Score
	m.Score = blendMatchScore(lexicon, vectorScore)
	if m.Verdict != "Needs review" {
		m.Verdict = verdictForScore(m.Score)
		m.Summary = summaryForScore(m.Score)
	}
	return m
}

// annRetrieveJobs embeds a skills-first résumé query and returns the top-K
// cosine neighbors among jobs that already have embeddings.
func annRetrieveJobs(ctx context.Context, store jobEmbeddingStore, ai Embedder, ownerProfileID string, mapping json.RawMessage, topK int) ([]annCandidate, error) {
	if store == nil || ai == nil || !ai.Enabled() || topK <= 0 {
		return nil, nil
	}
	query := resumeQueryText(mapping)
	if query == "" {
		return nil, nil
	}
	model := ai.EmbeddingModel()
	// A shortlist from part of the board would replace the whole board, so
	// it waits until every job this profile's board can show has a vector.
	missing, err := store.CountBoardJobsMissingEmbedding(ctx, ownerProfileID, jobEmbeddingCatalogCap, model)
	if err != nil || missing > 0 {
		return nil, err
	}
	candidates, err := store.ListJobsWithEmbeddings(ctx, ownerProfileID, jobEmbeddingCatalogCap, model)
	if err != nil || len(candidates) == 0 {
		return nil, err
	}
	vecs, err := ai.Embed(ctx, []string{query})
	if err != nil || len(vecs) == 0 || len(vecs[0]) == 0 {
		return nil, err
	}
	queryVec := vecs[0]
	scored := make([]scoredJob, 0, len(candidates))
	for _, c := range candidates {
		if len(c.Embedding) != len(queryVec) {
			continue
		}
		scored = append(scored, scoredJob{job: c.JobMatchData, score: cosine(queryVec, c.Embedding)})
	}
	sort.Slice(scored, func(i, j int) bool { return scored[i].score > scored[j].score })
	if len(scored) > topK {
		scored = scored[:topK]
	}
	out := make([]annCandidate, len(scored))
	for i, s := range scored {
		out[i] = annCandidate{Job: s.job, Cosine: s.score}
	}
	return out, nil
}

// resumeQueryText builds an embeddable query with skill names/tags first, then
// a short summary. Falls back to semantic phrases when skills are empty.
func resumeQueryText(mapping json.RawMessage) string {
	var m struct {
		Summary string `json:"summary"`
		Skills  []struct {
			Name string   `json:"name"`
			Tags []string `json:"tags"`
		} `json:"skills"`
	}
	if err := json.Unmarshal(mapping, &m); err != nil {
		return ""
	}
	seen := map[string]bool{}
	parts := make([]string, 0, len(m.Skills)*2+1)
	add := func(s string) {
		s = strings.TrimSpace(s)
		if s == "" {
			return
		}
		key := strings.ToLower(s)
		if seen[key] {
			return
		}
		seen[key] = true
		parts = append(parts, s)
	}
	for _, sk := range m.Skills {
		add(sk.Name)
		for _, tag := range sk.Tags {
			add(tag)
		}
	}
	if len(parts) == 0 {
		phrases := resumePhrasesForSemantic(mapping)
		if len(phrases) == 0 {
			return strings.TrimSpace(m.Summary)
		}
		return strings.Join(phrases, "\n")
	}
	if s := strings.TrimSpace(m.Summary); s != "" {
		runes := []rune(s)
		if len(runes) > maxResumeQuerySummaryRunes {
			s = string(runes[:maxResumeQuerySummaryRunes])
		}
		add(s)
	}
	return strings.Join(parts, "\n")
}
