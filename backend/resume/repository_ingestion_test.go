package resume

import (
	"testing"

	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

func TestChunksSemanticReadyRequiresCompleteCoverage(t *testing.T) {
	fullyEmbedded := []ResumeChunk{
		{Embedding: []float64{0.1, 0.2}, EmbeddingModel: "embedding-model"},
		{Embedding: []float64{0.3, 0.4}, EmbeddingModel: "embedding-model"},
	}
	if !chunksSemanticReady(fullyEmbedded) {
		t.Fatal("fully embedded chunks should be ready")
	}

	for name, chunks := range map[string][]ResumeChunk{
		"empty":          nil,
		"missing vector": {fullyEmbedded[0], {EmbeddingModel: "embedding-model"}},
		"missing model":  {fullyEmbedded[0], {Embedding: []float64{0.3, 0.4}}},
	} {
		t.Run(name, func(t *testing.T) {
			if chunksSemanticReady(chunks) {
				t.Fatal("partial embedding coverage must not be ready")
			}
		})
	}
}

func TestNormalizedChunkEmbeddingNeverPersistsNull(t *testing.T) {
	normalized := normalizedChunkEmbedding(nil)
	if normalized == nil || len(normalized) != 0 {
		t.Fatalf("nil embedding must become an empty PostgreSQL array: %#v", normalized)
	}

	source := []float64{0.1, 0.2}
	normalized = normalizedChunkEmbedding(source)
	source[0] = 9
	if normalized[0] != 0.1 {
		t.Fatalf("normalized embedding must not alias the source: %#v", normalized)
	}
}

func TestMergeResumeChunkEmbeddingsPreservesOnlyMatchingContent(t *testing.T) {
	chunks := []ResumeChunk{
		{ContentHash: "same", Content: "unchanged"},
		{ContentHash: "new", Content: "edited"},
	}
	rows := []postgres.ListResumeChunksRow{
		{ContentHash: "same", Embedding: []float64{0.1, 0.2}, EmbeddingModel: "embedding-model"},
		{ContentHash: "old", Embedding: []float64{0.3, 0.4}, EmbeddingModel: "embedding-model"},
	}

	merged := mergeResumeChunkEmbeddings(chunks, rows)
	if len(merged[0].Embedding) != 2 || merged[0].EmbeddingModel != "embedding-model" {
		t.Fatalf("matching embedding was not preserved: %+v", merged[0])
	}
	if len(merged[1].Embedding) != 0 || merged[1].EmbeddingModel != "" {
		t.Fatalf("edited chunk inherited a stale embedding: %+v", merged[1])
	}
}
