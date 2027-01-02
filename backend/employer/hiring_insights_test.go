package employer

import (
	"context"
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
		{ID: "s2", CandidateName: "Alan Turing", JobTitle: "Staff Go Engineer", Stage: "screening", UpdatedAt: now.AddDate(0, 0, -8)},
		{ID: "s3", CandidateName: "Grace Hopper", JobTitle: "Staff Go Engineer", Stage: "offer", AssigneeProfileID: "u1", UpdatedAt: now.AddDate(0, 0, -1)},
		{ID: "s4", CandidateName: "Linus Torvalds", JobTitle: "Staff Go Engineer", Stage: "new", AssigneeProfileID: "u1", UpdatedAt: now},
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
	if report.OpenPostings != 1 || report.TotalApplicants != 4 || report.SLABreachCount != 1 || report.UnassignedCount != 1 {
		t.Fatalf("unexpected hiring insights counts: %+v", report)
	}
	if got := report.StageConversionRates["to_review_pct"]; got != 75 {
		t.Fatalf("to_review_pct = %v, want 75 for screening+interview+offer", got)
	}
	if got := report.StageConversionRates["to_interview_pct"]; got != 50 {
		t.Fatalf("to_interview_pct = %v, want 50", got)
	}
	if len(report.Calibration) != 2 || report.Calibration[0].Consensus != "strong_hire" || report.Calibration[1].Consensus != "split_decision" {
		t.Fatalf("unexpected scorecard calibration: %+v", report.Calibration)
	}
}

type fakeHiringInsightsStore struct {
	postings      []Posting
	applicants    []Applicant
	scorecards    map[string][]InterviewScorecard
	batchCalls    int
	queriedSubIDs []string
}

func (f *fakeHiringInsightsStore) ListPostings(context.Context, string) ([]Posting, error) {
	return f.postings, nil
}

func (f *fakeHiringInsightsStore) ListApplicants(context.Context, string, ApplicantFilter) (ApplicantPage, error) {
	return ApplicantPage{Applicants: f.applicants}, nil
}

func (f *fakeHiringInsightsStore) ListInterviewScorecardsBySubmissions(_ context.Context, _ string, submissionIDs []string) (map[string][]InterviewScorecard, error) {
	f.batchCalls++
	f.queriedSubIDs = append(f.queriedSubIDs, submissionIDs...)
	return f.scorecards, nil
}

func TestLoadHiringInsightsBatchesScorecardsOnce(t *testing.T) {
	t.Parallel()
	now := time.Now().UTC()
	store := &fakeHiringInsightsStore{
		postings: []Posting{{ID: "p1", Title: "Role", Status: "published"}},
		applicants: []Applicant{
			{ID: "sub-new", Stage: "new", UpdatedAt: now},
			{ID: "sub-screen", Stage: "screening", UpdatedAt: now},
			{ID: "sub-int", CandidateName: "Ada", JobTitle: "Role", Stage: "interview", UpdatedAt: now},
			{ID: "sub-offer", CandidateName: "Grace", JobTitle: "Role", Stage: "offer", UpdatedAt: now},
		},
		scorecards: map[string][]InterviewScorecard{
			"sub-int": {{SubmissionID: "sub-int", OverallScore: 4, Recommendation: "yes"}},
		},
	}

	report, err := loadHiringInsightsReport(context.Background(), store, "org-1", now)
	if err != nil {
		t.Fatalf("loadHiringInsightsReport: %v", err)
	}
	if store.batchCalls != 1 {
		t.Fatalf("batchCalls = %d, want 1", store.batchCalls)
	}
	if len(store.queriedSubIDs) != 2 || store.queriedSubIDs[0] != "sub-int" || store.queriedSubIDs[1] != "sub-offer" {
		t.Fatalf("queriedSubIDs = %v, want [sub-int sub-offer]", store.queriedSubIDs)
	}
	if report.StageConversionRates["to_review_pct"] != 75 || len(report.Calibration) != 1 {
		t.Fatalf("unexpected report: %+v", report)
	}
}
