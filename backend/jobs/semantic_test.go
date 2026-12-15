package jobs

import (
	"encoding/json"
	"testing"
)

func TestCosine(t *testing.T) {
	if got := cosine([]float64{1, 0}, []float64{1, 0}); got < 0.999 {
		t.Fatalf("identical vectors cosine = %v, want ~1", got)
	}
	if got := cosine([]float64{1, 0}, []float64{0, 1}); got != 0 {
		t.Fatalf("orthogonal cosine = %v, want 0", got)
	}
	// Mismatched / empty lengths are safe (0, no panic).
	if got := cosine([]float64{1, 2, 3}, []float64{1, 2}); got != 0 {
		t.Fatalf("mismatched cosine = %v, want 0", got)
	}
	if got := cosine(nil, nil); got != 0 {
		t.Fatalf("empty cosine = %v, want 0", got)
	}
}

func TestBlendSemanticMovesCoveredAndBumpsScore(t *testing.T) {
	base := MatchResult{
		Score:            40,
		MissingSkills:    []string{"kubernetes", "docker", "grpc"},
		RequirementCount: 5,
	}
	got := blendSemantic(base, []string{"docker", "grpc"})

	if len(got.MissingSkills) != 1 || got.MissingSkills[0] != "kubernetes" {
		t.Fatalf("missing = %v, want only kubernetes", got.MissingSkills)
	}
	if len(got.SemanticallyCovered) != 2 {
		t.Fatalf("semanticallyCovered = %v, want 2", got.SemanticallyCovered)
	}
	if got.Score <= base.Score {
		t.Fatalf("score not bumped: got %d, base %d", got.Score, base.Score)
	}
	if got.Score > 100 {
		t.Fatalf("score overflow: %d", got.Score)
	}
}

// Regression: Verdict/Summary/SkillScore are derived from the score, so bumping
// the score must re-derive them — otherwise the response reports a high score
// next to a "Stretch" verdict describing the pre-blend gaps.
func TestBlendSemanticReDerivesScoreDependentFields(t *testing.T) {
	base := MatchResult{
		Score:            40,
		SkillScore:       40,
		Verdict:          verdictForScore(40),
		Summary:          summaryForScore(40),
		MissingSkills:    []string{"kubernetes", "docker", "grpc", "kafka"},
		RequirementCount: 5,
	}
	got := blendSemantic(base, []string{"docker", "grpc", "kafka"})

	if got.SkillScore != got.Score {
		t.Errorf("SkillScore = %d, want it to track the blended Score %d", got.SkillScore, got.Score)
	}
	if got.Verdict != verdictForScore(got.Score) {
		t.Errorf("Verdict = %q, want %q for score %d", got.Verdict, verdictForScore(got.Score), got.Score)
	}
	if got.Summary != summaryForScore(got.Score) {
		t.Errorf("Summary not re-derived for score %d", got.Score)
	}
	if got.Verdict == base.Verdict && got.Score != base.Score {
		t.Errorf("score moved %d→%d but verdict stayed %q", base.Score, got.Score, got.Verdict)
	}
}

func TestBlendSemanticNoCoveredIsNoop(t *testing.T) {
	base := MatchResult{Score: 40, MissingSkills: []string{"kubernetes"}, RequirementCount: 5}
	got := blendSemantic(base, nil)
	if got.Score != 40 || len(got.MissingSkills) != 1 || got.SemanticallyCovered != nil {
		t.Fatalf("no-op blend changed result: %+v", got)
	}
}

func TestResumePhrasesForSemantic(t *testing.T) {
	mapping := json.RawMessage(`{
		"skills":[{"name":"Go"},{"name":"Go"}],
		"experience":[{"role":"Engineer","bullets":[{"text":"Built services"}]}],
		"projects":[{"bullets":[{"text":"Shipped a CLI"}]}]
	}`)
	got := resumePhrasesForSemantic(mapping)
	// De-duped (Go once) and includes role + bullets.
	joined := ""
	for _, p := range got {
		joined += p + "|"
	}
	if want := "Go|Engineer|Built services|Shipped a CLI|"; joined != want {
		t.Fatalf("phrases = %q, want %q", joined, want)
	}
}
