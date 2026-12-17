package jobs

import (
	"context"
	"encoding/json"
	"math"
	"strings"
	"unicode/utf8"
)

// scorerLexiconV1 labels deterministic lexicon-based résumé-to-job fit scores.
// Server-side catalog vector embeddings are retired; semantic embeddings run
// client-side or via BYOK on demand.
const scorerLexiconV1 = "lexicon-v1"

// FitScore is one deterministic résumé-versus-job fit result.
type FitScore struct {
	Lexicon       MatchResult
	Vector        int
	ScorerVersion string
}

func scoreFit(matcher *resumeMatcher, job JobMatchData, _ int) FitScore {
	return FitScore{
		Lexicon:       excerptAdjusted(matcher.evaluate(job), job.Description),
		ScorerVersion: scorerLexiconV1,
	}
}

const (
	fitExcerptChars          = 520
	fitExcerptRecommendation = "Scored from a short excerpt of the posting; open the original for its full requirements."
)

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

func (f FitScore) Result() MatchResult {
	m := f.Lexicon
	m.LexiconScore = m.Score
	m.ScorerVersion = f.ScorerVersion
	return m
}

func (h *Handler) scoreFits(_ context.Context, _ string, mapping json.RawMessage, jobs []JobMatchData) map[string]MatchResult {
	matcher := newResumeMatcher(mapping)
	out := make(map[string]MatchResult, len(jobs))
	for _, job := range jobs {
		out[job.ID] = scoreFit(matcher, job, 0).Result()
	}
	return out
}

func (h *Handler) scoreFitOne(_ context.Context, _ string, mapping json.RawMessage, job JobMatchData) MatchResult {
	return scoreFit(newResumeMatcher(mapping), job, 0).Result()
}
