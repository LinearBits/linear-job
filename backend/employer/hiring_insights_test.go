package employer

import (
	"testing"
	"time"
)

func TestComputeHiringInsights(t *testing.T) {
	t.Parallel()
	now := time.Now().UTC()
	postings := []Posting{
		{ID: "p1", Title: "Staff Go Engineer", Status: "published"},
		{ID: "p2", Title: "Draft Role", Status: "draft"},
	}
	applicants := []Applicant{
		{ID: "s1", CandidateName: "Ada Lovelace", JobTitle: "Staff Go Engineer", Stage: "interview", AssigneeProfileID: "u1", UpdatedAt: now.AddDate(0, 0, -2)},
		{ID: "s2", CandidateName: "Alan Turing", JobTitle: "Staff Go Engineer", Stage: "reviewing", UpdatedAt: now.AddDate(0, 0, -8)},
		{ID: "s3", CandidateName: "Grace Hopper", JobTitle: "Staff Go Engineer", Stage: "offer", AssigneeProfileID: "u1", UpdatedAt: now.AddDate(0, 0, -1)},
	}
	scorecards := map[string][]InterviewScorecard{
		"s1": {
			{SubmissionID: "s1", OverallScore: 5, Recommendation: "strong_yes"},
			{SubmissionID: "s1", OverallScore: 2, Recommendation: "no"},
		},
		"s3": {
			{SubmissionID: "s3", OverallScore: 5, Recommendation: "strong_yes"},
			{SubmissionID: "s3", OverallScore: 5, Recommendation: "strong_yes"},
		},
	}

	report := computeHiringInsights(postings, applicants, scorecards, now)
	if report.OpenPostings != 1 || report.TotalApplicants != 3 || report.SLABreachCount != 1 || report.UnassignedCount != 1 {
		t.Fatalf("unexpected hiring insights counts: %+v", report)
	}
	if len(report.Calibration) != 2 || report.Calibration[0].Consensus != "strong_hire" || report.Calibration[1].Consensus != "split_decision" {
		t.Fatalf("unexpected scorecard calibration: %+v", report.Calibration)
	}
}
