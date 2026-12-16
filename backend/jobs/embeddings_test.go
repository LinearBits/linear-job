package jobs

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

type modelSpaceEmbedder struct{ model string }

func (e modelSpaceEmbedder) Enabled() bool          { return true }
func (e modelSpaceEmbedder) EmbeddingModel() string { return e.model }
func (e modelSpaceEmbedder) Embed(_ context.Context, input []string) ([][]float64, error) {
	out := make([][]float64, len(input))
	for i := range out {
		out[i] = []float64{1, 0}
	}
	return out, nil
}

type countingEmbedder struct{ calls int }

func (*countingEmbedder) Enabled() bool          { return true }
func (*countingEmbedder) EmbeddingModel() string { return "test" }
func (e *countingEmbedder) Embed(context.Context, []string) ([][]float64, error) {
	e.calls++
	return [][]float64{{1, 0}}, nil
}

type modelSpaceStore struct {
	sources        []jobEmbedSource
	vectors        map[string][]float64
	models         map[string]string
	pendingModel   string
	candidateModel string
}

func (s *modelSpaceStore) ListJobsNeedingEmbedding(_ context.Context, limit int32, model string) ([]jobEmbedSource, error) {
	s.pendingModel = model
	var pending []jobEmbedSource
	for _, source := range s.sources {
		if (source.Title != "" || source.Description != "") && (s.models[source.ID] != model || len(s.vectors[source.ID]) == 0) {
			pending = append(pending, source)
			if len(pending) == int(limit) {
				break
			}
		}
	}
	return pending, nil
}

func (s *modelSpaceStore) CountBoardJobsMissingEmbedding(ctx context.Context, _ string, limit int32, model string) (int, error) {
	pending, err := s.ListJobsNeedingEmbedding(ctx, limit, model)
	return len(pending), err
}

func (s *modelSpaceStore) SetJobEmbedding(_ context.Context, jobID string, vector []float64, model string) error {
	s.vectors[jobID] = vector
	s.models[jobID] = model
	return nil
}

func (s *modelSpaceStore) ListJobsWithEmbeddings(_ context.Context, _ string, limit int32, model string) ([]jobEmbedded, error) {
	s.candidateModel = model
	var jobs []jobEmbedded
	for _, source := range s.sources {
		if s.models[source.ID] == model && len(s.vectors[source.ID]) > 0 {
			jobs = append(jobs, jobEmbedded{JobMatchData: JobMatchData{ID: source.ID, Title: source.Title}, Embedding: s.vectors[source.ID]})
			if len(jobs) == int(limit) {
				break
			}
		}
	}
	return jobs, nil
}

func TestJobEmbeddingsBackfillOldModelAndSearchOnlyActiveSpace(t *testing.T) {
	const localModel = "padml:sentence-transformers:sentence-transformers/all-MiniLM-L6-v2"
	store := &modelSpaceStore{
		sources: []jobEmbedSource{
			{ID: "old", Title: "Go Engineer", Description: "Build APIs"},
			{ID: "missing", Title: "Go Developer", Description: "Build services"},
			{ID: "title-only", Title: "Technical Writer", Description: ""},
			{ID: "foreign", Title: "", Description: ""},
		},
		vectors: map[string][]float64{"old": {0, 1, 0}, "foreign": {0, 1, 0}},
		models:  map[string]string{"old": "text-embedding-3-small", "foreign": "text-embedding-3-small"},
	}
	embedder := modelSpaceEmbedder{model: localModel}
	n, err := EmbedPendingJobs(context.Background(), store, embedder, 10)
	if err != nil || n != 3 {
		t.Fatalf("backfill: n=%d err=%v", n, err)
	}
	if store.pendingModel != localModel || store.models["old"] != localModel || store.models["missing"] != localModel || store.models["title-only"] != localModel {
		t.Fatalf("model switch did not backfill old and missing vectors: %#v", store.models)
	}
	mapping, _ := json.Marshal(map[string]any{"summary": "Go backend engineer"})
	neighbors, err := annRetrieveJobs(context.Background(), store, embedder, "", mapping, 10)
	if err != nil || len(neighbors) != 3 || store.candidateModel != localModel {
		t.Fatalf("model search mixed spaces: neighbors=%v model=%q err=%v", neighbors, store.candidateModel, err)
	}
}

func TestJobSearchUsesFullBoardUntilModelBackfillCompletes(t *testing.T) {
	const model = "padml:sentence-transformers:mini"
	store := &modelSpaceStore{
		sources: []jobEmbedSource{
			{ID: "ready", Title: "Go Engineer", Description: "Go services"},
			{ID: "old", Title: "Backend Engineer", Description: "Backend services"},
		},
		vectors: map[string][]float64{"ready": {1, 0}, "old": {0, 1, 0}},
		models:  map[string]string{"ready": model, "old": "text-embedding-3-small"},
	}
	mapping, _ := json.Marshal(map[string]any{"summary": "Go backend engineer"})
	neighbors, err := annRetrieveJobs(context.Background(), store, modelSpaceEmbedder{model: model}, "", mapping, 10)
	if err != nil || len(neighbors) != 0 || store.candidateModel != "" {
		t.Fatalf("partial local shortlist should not replace the full board: neighbors=%v err=%v", neighbors, err)
	}
}

func TestANNRetrievalSkipsEmbeddingWhenCatalogHasNoVectors(t *testing.T) {
	ai := &countingEmbedder{}
	mapping := []byte(`{"summary":"Experienced Go engineer"}`)
	result, err := annRetrieveJobs(context.Background(), &modelSpaceStore{}, ai, "", mapping, 5)
	if err != nil || len(result) != 0 || ai.calls != 0 {
		t.Fatalf("empty catalog: results=%v calls=%d err=%v", result, ai.calls, err)
	}
	store := &modelSpaceStore{
		sources: []jobEmbedSource{{ID: "job-1", Title: "Go Engineer"}},
		vectors: map[string][]float64{"job-1": {1, 0}},
		models:  map[string]string{"job-1": "test"},
	}
	result, err = annRetrieveJobs(context.Background(), store, ai, "", mapping, 5)
	if err != nil || len(result) != 1 || ai.calls != 1 {
		t.Fatalf("populated catalog: results=%v calls=%d err=%v", result, ai.calls, err)
	}
}

func TestJobEmbedTextTruncates(t *testing.T) {
	long := make([]rune, maxEmbedDescriptionRunes+50)
	for i := range long {
		long[i] = 'a'
	}
	got := jobEmbedText("Title", string(long))
	if !containsPrefix(got, "Title\n\n") {
		t.Fatalf("missing title prefix: %q", got[:20])
	}
	body := []rune(got[len("Title\n\n"):])
	if len(body) != maxEmbedDescriptionRunes {
		t.Fatalf("body runes = %d, want %d", len(body), maxEmbedDescriptionRunes)
	}
}

func containsPrefix(s, prefix string) bool {
	return len(s) >= len(prefix) && s[:len(prefix)] == prefix
}

func TestJobsNeedingEmbeddingModelQueryFiltersCanonical(t *testing.T) {
	if !strings.Contains(jobsNeedingEmbeddingModelQuery, "is_canonical") {
		t.Fatalf("expected jobsNeedingEmbeddingModelQuery to filter is_canonical: %s", jobsNeedingEmbeddingModelQuery)
	}
}
