package jobs

import (
	"testing"
	"time"
)

func TestAnswerAuditReportsRepeatedQuestions(t *testing.T) {
	now := time.Date(2026, 12, 26, 0, 0, 0, 0, time.UTC)
	report := auditSavedAnswersWithMeta([]Answer{
		{ID: "d1", Question: "How did you hear about us?", Answer: "LinkedIn", UpdatedAt: now},
		{ID: "d2", Question: "How did you hear about us", Answer: "linkedin ", UpdatedAt: now},
		{ID: "c1", Question: "Do you have a driver's license?", Answer: "Yes", UpdatedAt: now},
		{ID: "c2", Question: "Do you have a driver's license?", Answer: "No", UpdatedAt: now},
		{ID: "s1", Question: "Salary expectation", Answer: "100k", UpdatedAt: now},
		{ID: "s2", Question: "Salary expectation", Answer: "150k", UpdatedAt: now},
	}, nil, now)
	got := map[string]string{}
	for _, issue := range report.Issues {
		got[issue.AnswerIDs[0]] = issue.Kind
	}
	if report.IssueCount != 3 || got["d1"] != "duplicate" || got["c1"] != "conflict" || got["s1"] != "conflict" {
		t.Fatalf("issues = %#v", report.Issues)
	}
}

func TestAnswerAuditAcceptsAuthorizedWithoutSponsorship(t *testing.T) {
	now := time.Date(2026, 12, 26, 0, 0, 0, 0, time.UTC)
	report := auditSavedAnswersWithMeta([]Answer{
		{ID: "w1", Question: "Are you authorized to work in the US?", Answer: "Yes", UpdatedAt: now},
		{ID: "w2", Question: "Will you require visa sponsorship?", Answer: "No", UpdatedAt: now},
		{ID: "w3", Question: "Are you authorized to work in Germany?", Answer: "No", UpdatedAt: now},
	}, nil, now)
	if report.IssueCount != 0 || report.HealthScore != 100 {
		t.Fatalf("consistent work authorization answers were flagged: %#v", report.Issues)
	}
}
