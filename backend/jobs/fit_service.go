package jobs

import (
	"context"
	"encoding/json"
	"log/slog"
	"math"
	"strings"
	"unicode/utf8"
)

// Scorer versions name the scorer behind a fit score, in responses
// (scorerVersion, matchScorerVersion) and in jobtrace_match_scores.scorer_version,
// so clients can label a score and a lexicon-only write can tell a blended row.
const (
	scorerLexiconV1 = "lexicon-v1"
	scorerHybridV1  = "hybrid-v1"
	// scorerLexiconSemanticV1 is a lexicon score that the ATS checker's
	// optional embedding pass credited for paraphrased skills. Never stored.
	scorerLexiconSemanticV1 = "lexicon-semantic-v1"
)

// FitScore is one résumé-versus-job fit: the deterministic lexicon result, the
// vector (cosine, 0-100) score when one is known, and the scorer that combines
// them.
type FitScore struct {
	Lexicon       MatchResult
	Vector        int
	ScorerVersion string
}

// scoreFit is the fit scorer behind the board, the job-fit and ATS-score
// routes, alerts and the extension. vector is the résumé-to-job cosine score
// (0 = none); with one the result is the hybrid blend, without it lexicon only.
func scoreFit(matcher *resumeMatcher, job JobMatchData, vector int) FitScore {
	fit := FitScore{Lexicon: excerptAdjusted(matcher.evaluate(job), job.Description), ScorerVersion: scorerLexiconV1}
	if vector > 0 {
		fit.Vector = vector
		fit.ScorerVersion = scorerHybridV1
	}
	return fit
}

// fitExcerptChars is the longest description scored as an excerpt. Link-out
// sources keep at most ~500 characters of a posting, too little for the
// requirements it leaves out to count as the candidate's gaps.
const fitExcerptChars = 520

const fitExcerptRecommendation = "Scored from a short excerpt of the posting; open the original for its full requirements."

// excerptAdjusted scores a posting known only from an excerpt with low
// confidence. A low score is pulled toward the neutral 50 the way
// dampThinEvidence pulls a high one, by how many requirements the excerpt
// names, so a few unmatched keywords do not read as a poor fit.
func excerptAdjusted(m MatchResult, description string) MatchResult {
	n := utf8.RuneCountInString(strings.TrimSpace(description))
	if n == 0 || n > fitExcerptChars || m.RequirementCount == 0 {
		return m
	}
	m.Confidence = "low"
	if m.Score < 50 {
		weight := float64(m.RequirementCount)
		m.Score = int(math.Round(50 - float64(50-m.Score)*weight/(weight+thinEvidencePrior)))
		m.Verdict = verdictForScore(m.Score)
		m.Summary = summaryForScore(m.Score)
	}
	m.Recommendations = append(m.Recommendations, fitExcerptRecommendation)
	return m
}

// Result is the score served and stored: the lexicon result blended with the
// vector score when there is one, labeled with the scorer version.
func (f FitScore) Result() MatchResult {
	m := f.Lexicon
	m.LexiconScore = m.Score
	m = applyVectorBlend(m, f.Vector)
	m.ScorerVersion = f.ScorerVersion
	return m
}

// fitVectorStore reads the vector part of a résumé's stored blended scores.
type fitVectorStore interface {
	MatchVectorScores(ctx context.Context, resumeID string, jobIDs []string) (map[string]int, error)
}

// storedFitVectors returns the stored vector score per catalog job for the
// résumé, or nil when there are none or they cannot be read (lexicon only).
func (h *Handler) storedFitVectors(ctx context.Context, resumeID string, jobs []JobMatchData) map[string]int {
	store, ok := h.repo.(fitVectorStore)
	if !ok || resumeID == "" {
		return nil
	}
	ids := make([]string, 0, len(jobs))
	for _, job := range jobs {
		if job.ID != "" {
			ids = append(ids, job.ID)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	vectors, err := store.MatchVectorScores(ctx, resumeID, ids)
	if err != nil {
		slog.Warn("jobs: stored fit vectors unavailable; scoring lexicon only", "resume", resumeID, "error", err)
		return nil
	}
	return vectors
}

// scoreFits scores jobs against one résumé on a request or alert path. A
// catalog job the board already blended keeps its stored vector score, so the
// same résumé and job score the same on every surface.
func (h *Handler) scoreFits(ctx context.Context, resumeID string, mapping json.RawMessage, jobs []JobMatchData) map[string]MatchResult {
	vectors := h.storedFitVectors(ctx, resumeID, jobs)
	matcher := newResumeMatcher(mapping)
	out := make(map[string]MatchResult, len(jobs))
	for _, job := range jobs {
		out[job.ID] = scoreFit(matcher, job, vectors[job.ID]).Result()
	}
	return out
}

// scoreFitOne is scoreFits for a single job, which may be a page the
// extension read rather than a catalog row (empty ID: lexicon only).
func (h *Handler) scoreFitOne(ctx context.Context, resumeID string, mapping json.RawMessage, job JobMatchData) MatchResult {
	var vectors map[string]int
	if job.ID != "" {
		vectors = h.storedFitVectors(ctx, resumeID, []JobMatchData{job})
	}
	return scoreFit(newResumeMatcher(mapping), job, vectors[job.ID]).Result()
}
