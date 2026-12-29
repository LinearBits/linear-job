package employer

import "testing"

func TestValidateScorecardInputAndSummary(t *testing.T) {
	t.Parallel()
	_, errMsg := validateScorecardInput(UpsertScorecardInput{OverallScore: 0, Recommendation: "yes"})
	if errMsg == "" {
		t.Fatal("expected invalid overall score error")
	}
	_, errMsg = validateScorecardInput(UpsertScorecardInput{OverallScore: 4, Recommendation: "maybe"})
	if errMsg == "" {
		t.Fatal("expected invalid recommendation error")
	}
	clean, errMsg := validateScorecardInput(UpsertScorecardInput{
		Stage:          "  system_design ",
		OverallScore:   5,
		Recommendation: "STRONG_YES",
		Rubric:         []ScorecardCriterion{{Label: " Architecture ", Score: 5, Note: " Crisp trade-offs "}},
		Summary:        " Strong hire signal. ",
	})
	if errMsg != "" {
		t.Fatalf("unexpected error: %s", errMsg)
	}
	if clean.Stage != "system_design" || clean.Recommendation != "strong_yes" || clean.Rubric[0].Label != "Architecture" {
		t.Fatalf("unexpected normalized scorecard: %+v", clean)
	}
	summary := summarizeScorecards([]InterviewScorecard{
		{OverallScore: 5, Recommendation: "strong_yes"},
		{OverallScore: 3, Recommendation: "mixed"},
	})
	if summary.Count != 2 || summary.AverageScore != 4 || summary.Recommendations["strong_yes"] != 1 {
		t.Fatalf("unexpected summary: %+v", summary)
	}
}
