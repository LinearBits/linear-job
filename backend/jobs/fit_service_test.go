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

func TestApplicationFitsReadOneResumeOnce(t *testing.T) {
	matcher := newResumeMatcher(fitTestMapping(t))
	apps := []Application{
		{ID: "captured", JobTitle: fitTestJob.Title, CapturedDescription: fitTestJob.Description},
		{ID: "live", JobTitle: fitTestJob.Title, jobDescription: fitTestJob.Description},
		{ID: "blank", JobTitle: fitTestJob.Title},
	}
	scoreApplications(matcher, appPointers(apps))
	want := scoreFit(matcher, fitTestJob, 0).Result()
	for _, app := range apps[:2] {
		if app.Fit == nil || app.Fit.Score != want.Score || app.Fit.Verdict != want.Verdict {
			t.Fatalf("%s fit = %+v, want %d %q", app.ID, app.Fit, want.Score, want.Verdict)
		}
	}
	if apps[2].Fit != nil {
		t.Fatalf("a role with no posting was scored: %+v", apps[2].Fit)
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

type savedResumeSource struct{ *fakeResumeSource }

func (savedResumeSource) LatestResumeIDForOwner(context.Context, string) (string, bool, error) {
	return testResumeID, true, nil
}

func TestCaptureScoreMatchesThePipelineScore(t *testing.T) {
	mapping := fitTestMapping(t)
	h := newTestHandler(nil, nil, savedResumeSource{&fakeResumeSource{mapping: mapping}}, nil, nil, nil)
	job := JobMatchData{ID: fitTestJob.ID, Title: "Data Engineer", Description: "You need 5+ years with Terraform, Snowflake and Scala.", CompanyName: "Acme"}
	want := h.scoreFitOne(context.Background(), testResumeID, mapping, job)
	if want.Score == evaluateJobMatch(mapping, job).Score {
		t.Fatal("the example no longer tells the two scores apart")
	}
	score, verdict := h.captureMatchScore(context.Background(), "p1", job.ID, job.Title, job.CompanyName, job.Description)
	if score == nil || *score != want.Score || verdict != want.Verdict {
		t.Fatalf("capture = %v %q, pipeline = %d %q", score, verdict, want.Score, want.Verdict)
	}
}
