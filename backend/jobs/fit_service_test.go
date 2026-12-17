package jobs

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func fitTestMapping(t *testing.T) json.RawMessage {
	t.Helper()
	mapping, err := json.Marshal(map[string]any{
		"summary": "Go developer with Kubernetes experience",
		"skills":  []map[string]string{{"name": "Go"}, {"name": "Kubernetes"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	return mapping
}

var fitTestJob = JobMatchData{
	ID:          "11111111-1111-1111-1111-111111111111",
	Title:       "Go Engineer",
	Description: "Build services in Go and Kubernetes.",
	CompanyName: "Acme",
}

func TestScoreFitLexiconOnlyWithoutVector(t *testing.T) {
	matcher := newResumeMatcher(fitTestMapping(t))
	fit := scoreFit(matcher, fitTestJob, 0)
	if fit.ScorerVersion != scorerLexiconV1 || fit.Vector != 0 {
		t.Fatalf("fit = %+v", fit)
	}
	got := fit.Result()
	want := matcher.evaluate(fitTestJob)
	if got.Score != want.Score || got.LexiconScore != want.Score || got.VectorScore != 0 || got.ScorerVersion != scorerLexiconV1 {
		t.Fatalf("result = %+v, lexicon = %d", got, want.Score)
	}
}

func TestScoreFitsUsesDeterministicLexicon(t *testing.T) {
	h := newTestHandler(nil, nil, nil, nil, nil, nil)
	got := h.scoreFits(context.Background(), testResumeID, fitTestMapping(t), []JobMatchData{fitTestJob})
	if got[fitTestJob.ID].ScorerVersion != scorerLexiconV1 || got[fitTestJob.ID].VectorScore != 0 {
		t.Fatalf("result = %+v", got[fitTestJob.ID])
	}
}

func TestExcerptScoresWithLowConfidenceNotAPoorFit(t *testing.T) {
	m := MatchResult{Score: 0, Confidence: "medium", RequirementCount: 2, Verdict: verdictForScore(0)}
	got := excerptAdjusted(m, "We build data platforms with Terraform and Kubernetes.")
	if got.Confidence != "low" || got.Score != 30 || got.Verdict != verdictForScore(30) {
		t.Fatalf("excerpt result = %+v", got)
	}
	if got.Recommendations[len(got.Recommendations)-1] != fitExcerptRecommendation {
		t.Fatalf("recommendations = %v", got.Recommendations)
	}
	high := excerptAdjusted(MatchResult{Score: 80, Confidence: "high", RequirementCount: 6}, "Go and Kubernetes.")
	if high.Score != 80 || high.Confidence != "low" {
		t.Fatalf("high excerpt score = %+v", high)
	}
	full := strings.Repeat("Build services in Go and Kubernetes. ", 20)
	if kept := excerptAdjusted(m, full); kept.Score != 0 || kept.Confidence != "medium" {
		t.Fatalf("full posting changed: %+v", kept)
	}
	if kept := excerptAdjusted(MatchResult{Verdict: "Needs review"}, "Short."); kept.Verdict != "Needs review" {
		t.Fatalf("no-requirement posting changed: %+v", kept)
	}
}
