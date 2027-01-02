package resume

import (
	"encoding/json"
	"math"
	"sort"
	"strings"

	"github.com/LinearBits/linear-job/internal/resumefocus"
)

const (
	// LocalSemanticEmbeddingModel is the deterministic 256-dim semantic vector
	// model used whenever an external embedding endpoint is unavailable or before
	// background neural indexing completes.
	LocalSemanticEmbeddingModel = resumefocus.LocalSemanticEmbeddingModel
	LocalSemanticEmbeddingDims  = resumefocus.LocalSemanticEmbeddingDims
)

// TokenSavingsStats reports how many tokens were saved by retrieving top-K
// chunks from jobs.resume_chunks, distilling job description boilerplate,
// provider prompt prefix caching, and exact/similarity cache reuse instead of
// sending and echoing the full ResumeMapping JSON.
type TokenSavingsStats struct {
	TotalResumeTokens  int      `json:"totalResumeTokens"`
	SentChunkTokens    int      `json:"sentChunkTokens"`
	SavedTokens        int      `json:"savedTokens"`
	SavedPercent       int      `json:"savedPercent"`
	TotalChunks        int      `json:"totalChunks"`
	SelectedChunks     int      `json:"selectedChunks"`
	EmbeddedChunks     int      `json:"embeddedChunks"`
	EmbeddingModel     string   `json:"embeddingModel"`
	VectorMode         string   `json:"vectorMode"` // "vector_rag" | "section_rag" | "full_context" | "lean_delta"
	Scope              string   `json:"scope"`
	MatchedPaths       []string `json:"matchedPaths"`
	JDOriginalTokens   int      `json:"jdOriginalTokens,omitempty"`
	JDDistilledTokens  int      `json:"jdDistilledTokens,omitempty"`
	JDSavedTokens      int      `json:"jdSavedTokens,omitempty"`
	PromptCachedTokens int      `json:"promptCachedTokens,omitempty"`
	CacheHitKind       string   `json:"cacheHitKind,omitempty"` // "exact" | "similar"
	SourceCacheKey     string   `json:"sourceCacheKey,omitempty"`
	ReusedProvider     string   `json:"reusedProvider,omitempty"`
	ReusedModel        string   `json:"reusedModel,omitempty"`
	SimilarityPercent  int      `json:"similarityPercent,omitempty"`
	MatchedFromLabel   string   `json:"matchedFromLabel,omitempty"`
	TailorDepth        string   `json:"tailorDepth,omitempty"` // "lean" | "full"
}

// ResumeChunkVectorInfo describes one indexed chunk in jobs.resume_chunks.
type ResumeChunkVectorInfo struct {
	Ordinal             int    `json:"ordinal"`
	Section             string `json:"section"`
	SourcePath          string `json:"sourcePath"`
	TokenCount          int    `json:"tokenCount"`
	ContentHash         string `json:"contentHash"`
	EmbeddingModel      string `json:"embeddingModel"`
	EmbeddingDimensions int    `json:"embeddingDimensions"`
	HasVector           bool   `json:"hasVector"`
	Preview             string `json:"preview"`
}

// ResumeVectorStatus reports the live Vector DB state of a résumé.
type ResumeVectorStatus struct {
	ResumeID                string                  `json:"resumeId"`
	ChunkCount              int                     `json:"chunkCount"`
	EmbeddedCount           int                     `json:"embeddedCount"`
	SemanticReady           bool                    `json:"semanticReady"`
	EmbeddingModel          string                  `json:"embeddingModel"`
	EmbeddingDimensions     int                     `json:"embeddingDimensions"`
	TotalTokens             int                     `json:"totalTokens"`
	EstimatedFullCallTokens int                     `json:"estimatedFullCallTokens"`
	EstimatedRagCallTokens  int                     `json:"estimatedRagCallTokens"`
	EstimatedSavingsPercent int                     `json:"estimatedSavingsPercent"`
	Chunks                  []ResumeChunkVectorInfo `json:"chunks"`
}

// ResumeDesignRecommendation holds visual layout + typography upgrades proposed
// by AI Redesign.
type ResumeDesignRecommendation struct {
	TemplateID     string   `json:"templateId,omitempty"`
	AccentColor    string   `json:"accentColor,omitempty"`
	FontFamily     string   `json:"fontFamily,omitempty"`
	LineHeight     string   `json:"lineHeight,omitempty"`
	PageMargin     string   `json:"pageMargin,omitempty"`
	SectionSpacing string   `json:"sectionSpacing,omitempty"`
	HeadingStyle   string   `json:"headingStyle,omitempty"`
	SkillLayout    string   `json:"skillLayout,omitempty"`
	SectionOrder   []string `json:"sectionOrder,omitempty"`
	Rationale      string   `json:"rationale,omitempty"`
}

// ResumeChunkPatch matches resumeChunkPatchSchema returned by PatchResumeChunks.
type ResumeChunkPatch struct {
	Summary           string   `json:"summary"`
	Skills            []string `json:"skills"`
	ExperiencePatches []struct {
		Index   int      `json:"index"`
		Bullets []string `json:"bullets"`
	} `json:"experiencePatches"`
	ProjectPatches []struct {
		Index   int      `json:"index"`
		Bullets []string `json:"bullets"`
	} `json:"projectPatches"`
	Design ResumeDesignRecommendation `json:"design"`
}

// ComputeLocalSemanticEmbedding produces a deterministic 256-dimensional
// L2-normalized semantic vector from text using signed multi-hash projections
// over word stems, canonical tech synonyms, bigrams, and character n-grams.
func ComputeLocalSemanticEmbedding(text string) []float64 {
	return resumefocus.ComputeLocalSemanticEmbedding(text)
}

// EnsureLocalChunkEmbeddings populates deterministic local semantic vectors on
// any chunk that does not already carry a neural or preserved embedding.
func EnsureLocalChunkEmbeddings(chunks []ResumeChunk) []ResumeChunk {
	if len(chunks) == 0 {
		return chunks
	}
	out := make([]ResumeChunk, len(chunks))
	copy(out, chunks)
	for i := range out {
		if len(out[i].Embedding) == 0 || strings.TrimSpace(out[i].EmbeddingModel) == "" {
			vec := ComputeLocalSemanticEmbedding(out[i].Section + "\n" + out[i].Content)
			out[i].Embedding = vec
			out[i].EmbeddingModel = LocalSemanticEmbeddingModel
		}
	}
	return out
}

func estimateTokens(s string) int {
	n := len([]rune(strings.TrimSpace(s))) / 4
	if f := len(strings.Fields(s)); f > n {
		n = f
	}
	return n
}

// CosineSimilarity computes the cosine similarity between two equal-length vectors.
func CosineSimilarity(a, b []float64) float64 {
	return resumefocus.CosineSimilarity(a, b)
}

// SelectRelevantChunks retrieves the top-K most relevant résumé chunks for an
// AI operation using hybrid Vector Cosine Similarity + BM25/Keyword overlap,
// returning both the selected chunks and token savings telemetry.
func SelectRelevantChunks(
	mapping json.RawMessage,
	chunks []ResumeChunk,
	query string,
	scope string,
	targetSection string,
	topK int,
	includeCoreSections bool,
) ([]ResumeChunk, TokenSavingsStats) {
	return SelectRelevantChunksWithQueryEmbedding(mapping, chunks, query, nil, scope, targetSection, topK, includeCoreSections)
}

// SelectRelevantChunksWithQueryEmbedding uses a supplied neural query embedding
// when its dimensions match the stored chunk embeddings, falling back to the
// deterministic local 256-dim embedding only for chunks without matching dims.
func SelectRelevantChunksWithQueryEmbedding(
	mapping json.RawMessage,
	chunks []ResumeChunk,
	query string,
	queryEmbedding []float64,
	scope string,
	targetSection string,
	topK int,
	includeCoreSections bool,
) ([]ResumeChunk, TokenSavingsStats) {
	chunks = EnsureLocalChunkEmbeddings(chunks)
	scope = strings.ToLower(strings.TrimSpace(scope))
	if scope == "" {
		scope = "auto"
	}
	targetSection = strings.ToLower(strings.TrimSpace(targetSection))
	if topK <= 0 {
		topK = 4
	}

	fullMappingTokens := estimateTokens(string(mapping))
	totalChunkTokens := 0
	embeddedCount := 0
	embeddingModel := LocalSemanticEmbeddingModel
	for _, ch := range chunks {
		totalChunkTokens += ch.TokenCount
		if len(ch.Embedding) > 0 {
			embeddedCount++
			if ch.EmbeddingModel != "" {
				embeddingModel = ch.EmbeddingModel
			}
		}
	}
	if fullMappingTokens < totalChunkTokens {
		fullMappingTokens = totalChunkTokens + 80
	}
	// A full-context LLM call sends the full Mapping JSON and echoes back the full Mapping JSON.
	totalFullCallTokens := fullMappingTokens * 2

	if len(chunks) == 0 {
		return nil, TokenSavingsStats{
			TotalResumeTokens: totalFullCallTokens,
			SentChunkTokens:   totalFullCallTokens,
			EmbeddingModel:    embeddingModel,
			VectorMode:        "full_context",
			Scope:             scope,
		}
	}

	if scope == "full" {
		paths := make([]string, 0, len(chunks))
		for _, ch := range chunks {
			paths = append(paths, ch.SourcePath)
		}
		return chunks, TokenSavingsStats{
			TotalResumeTokens: totalFullCallTokens,
			SentChunkTokens:   totalFullCallTokens,
			SavedTokens:       0,
			SavedPercent:      0,
			TotalChunks:       len(chunks),
			SelectedChunks:    len(chunks),
			EmbeddedChunks:    embeddedCount,
			EmbeddingModel:    embeddingModel,
			VectorMode:        "full_context",
			Scope:             "full",
			MatchedPaths:      paths,
		}
	}

	if scope == "section" && targetSection != "" {
		var selected []ResumeChunk
		for _, ch := range chunks {
			basePath, _, _ := strings.Cut(ch.SourcePath, "#")
			if strings.EqualFold(ch.Section, targetSection) ||
				strings.EqualFold(ch.SourcePath, targetSection) ||
				strings.EqualFold(basePath, targetSection) ||
				strings.HasPrefix(strings.ToLower(basePath), targetSection+"[") {
				selected = append(selected, ch)
			}
		}
		if len(selected) > 0 {
			return finalizeChunkSelection(selected, chunks, totalFullCallTokens, embeddedCount, embeddingModel, "section_rag", scope)
		}
	}

	localQueryVec := ComputeLocalSemanticEmbedding(query)
	queryTerms := resumefocus.TokenizeSemanticTerms(query)
	queryLower := strings.ToLower(query)

	type scoredChunk struct {
		chunk ResumeChunk
		score float64
	}
	scored := make([]scoredChunk, 0, len(chunks))
	for _, ch := range chunks {
		var cos float64
		if len(queryEmbedding) > 0 && len(ch.Embedding) == len(queryEmbedding) {
			cos = CosineSimilarity(queryEmbedding, ch.Embedding)
		} else {
			chunkVec := ch.Embedding
			if len(chunkVec) != len(localQueryVec) {
				chunkVec = ComputeLocalSemanticEmbedding(ch.Section + "\n" + ch.Content)
			}
			cos = CosineSimilarity(localQueryVec, chunkVec)
		}
		lex := resumefocus.LexicalOverlapScore(queryTerms, resumefocus.TokenizeSemanticTerms(ch.Section+" "+ch.Content))
		boost := 0.0
		if strings.Contains(queryLower, strings.ToLower(ch.Section)) {
			boost += 0.28
		}
		if ch.Section == "experience" || ch.Section == "projects" {
			boost += 0.08
		}
		if includeCoreSections && (ch.Section == "summary" || ch.Section == "skills") {
			boost += 0.35
		}
		scored = append(scored, scoredChunk{
			chunk: ch,
			score: 0.65*cos + 0.35*lex + boost,
		})
	}

	sort.SliceStable(scored, func(i, j int) bool {
		if math.Abs(scored[i].score-scored[j].score) < 1e-6 {
			return scored[i].chunk.Ordinal < scored[j].chunk.Ordinal
		}
		return scored[i].score > scored[j].score
	})

	limit := topK
	if includeCoreSections && limit < 4 {
		limit = 4
	}
	if limit > len(scored) {
		limit = len(scored)
	}
	selected := make([]ResumeChunk, 0, limit)
	for i := 0; i < limit; i++ {
		selected = append(selected, scored[i].chunk)
	}
	sort.Slice(selected, func(i, j int) bool {
		return selected[i].Ordinal < selected[j].Ordinal
	})

	return finalizeChunkSelection(selected, chunks, totalFullCallTokens, embeddedCount, embeddingModel, "vector_rag", scope)
}

func finalizeChunkSelection(
	selected []ResumeChunk,
	all []ResumeChunk,
	totalFullCallTokens int,
	embeddedCount int,
	embeddingModel string,
	vectorMode string,
	scope string,
) ([]ResumeChunk, TokenSavingsStats) {
	sentTokens := 0
	paths := make([]string, 0, len(selected))
	for _, ch := range selected {
		sentTokens += ch.TokenCount
		paths = append(paths, ch.SourcePath)
	}
	// Patch response only returns modified fields (~65% of sent chunk tokens),
	// whereas full mode sends and echoes the entire ResumeMapping JSON.
	// Never clamp down to fabricate savings when most or all chunks were sent.
	ragCallTokens := sentTokens + int(math.Ceil(float64(sentTokens)*0.65))
	saved := totalFullCallTokens - ragCallTokens
	if saved < 0 {
		saved = 0
	}
	savedPct := 0
	if totalFullCallTokens > 0 {
		savedPct = int(math.Round(float64(saved) * 100.0 / float64(totalFullCallTokens)))
	}
	return selected, TokenSavingsStats{
		TotalResumeTokens: totalFullCallTokens,
		SentChunkTokens:   ragCallTokens,
		SavedTokens:       saved,
		SavedPercent:      savedPct,
		TotalChunks:       len(all),
		SelectedChunks:    len(selected),
		EmbeddedChunks:    embeddedCount,
		EmbeddingModel:    embeddingModel,
		VectorMode:        vectorMode,
		Scope:             scope,
		MatchedPaths:      paths,
	}
}
