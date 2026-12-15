package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

type fakeFitVectorStore struct {
	Store
	vectors map[string]int
	err     error
	calls   int
}

func (f *fakeFitVectorStore) MatchVectorScores(_ context.Context, _ string, jobIDs []string) (map[string]int, error) {
	f.calls++
	if f.err != nil {
		return nil, f.err
	}
	out := map[string]int{}
	for _, id := range jobIDs {
		if v, ok := f.vectors[id]; ok {
			out[id] = v
		}
	}
	return out, nil
}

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

func TestScoreFitBlendsVector(t *testing.T) {
	matcher := newResumeMatcher(fitTestMapping(t))
	lexicon := matcher.evaluate(fitTestJob).Score
	got := scoreFit(matcher, fitTestJob, 90).Result()
	if got.ScorerVersion != scorerHybridV1 || got.VectorScore != 90 || got.LexiconScore != lexicon {
		t.Fatalf("result = %+v", got)
	}
	if want := blendMatchScore(lexicon, 90); got.Score != want {
		t.Fatalf("score = %d, want %d", got.Score, want)
	}
}

func TestScoreFitsReusesStoredVector(t *testing.T) {
	other := fitTestJob
	other.ID = "44444444-4444-4444-4444-444444444444"
	store := &fakeFitVectorStore{vectors: map[string]int{fitTestJob.ID: 80}}
	h := newTestHandler(store, nil, nil, nil, nil, nil)
	got := h.scoreFits(context.Background(), testResumeID, fitTestMapping(t), []JobMatchData{fitTestJob, other})
	if got[fitTestJob.ID].ScorerVersion != scorerHybridV1 || got[fitTestJob.ID].VectorScore != 80 {
		t.Fatalf("blended job = %+v", got[fitTestJob.ID])
	}
	if got[other.ID].ScorerVersion != scorerLexiconV1 || got[other.ID].VectorScore != 0 {
		t.Fatalf("unblended job = %+v", got[other.ID])
	}
}

func TestScoreFitsFallsBackToLexiconWhenVectorsFail(t *testing.T) {
	store := &fakeFitVectorStore{err: errors.New("down")}
	h := newTestHandler(store, nil, nil, nil, nil, nil)
	got := h.scoreFits(context.Background(), testResumeID, fitTestMapping(t), []JobMatchData{fitTestJob})
	if got[fitTestJob.ID].ScorerVersion != scorerLexiconV1 {
		t.Fatalf("result = %+v", got[fitTestJob.ID])
	}
}

func TestScoreFitOneSkipsVectorLookupForPageJobs(t *testing.T) {
	store := &fakeFitVectorStore{vectors: map[string]int{"": 70}}
	h := newTestHandler(store, nil, nil, nil, nil, nil)
	page := fitTestJob
	page.ID = ""
	got := h.scoreFitOne(context.Background(), testResumeID, fitTestMapping(t), page)
	if store.calls != 0 || got.ScorerVersion != scorerLexiconV1 {
		t.Fatalf("calls = %d, result = %+v", store.calls, got)
	}
}

func TestStoredScorerVersion(t *testing.T) {
	cases := []struct {
		in   MatchResult
		want string
	}{
		{MatchResult{}, scorerLexiconV1},
		{MatchResult{VectorScore: 40}, scorerHybridV1},
		{MatchResult{ScorerVersion: scorerHybridV1, VectorScore: 40}, scorerHybridV1},
		{MatchResult{ScorerVersion: scorerLexiconSemanticV1}, scorerLexiconV1},
	}
	for _, c := range cases {
		if got := storedScorerVersion(c.in); got != c.want {
			t.Fatalf("storedScorerVersion(%+v) = %q, want %q", c.in, got, c.want)
		}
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
