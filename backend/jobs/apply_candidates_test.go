package jobs

import (
	"context"
	"fmt"
	"testing"
)

type applyCandidateStore struct {
	Store
	filters []JobFilter
	vault   *ApplicantProfile
}

func (s *applyCandidateStore) GetApplicantProfile(context.Context, string) (*ApplicantProfile, error) {
	return s.vault, nil
}

func (s *applyCandidateStore) ListJobs(_ context.Context, filter JobFilter) (JobsPage, error) {
	s.filters = append(s.filters, filter)
	if filter.Sort == "match" {
		return JobsPage{Jobs: []JobSummary{{ID: "older-fit", Title: "Software Engineer", Status: "active"}}, Total: 1}, nil
	}
	if filter.Offset == 0 {
		jobs := make([]JobSummary, reviewCandidatePoolSize)
		for i := range jobs {
			jobs[i] = JobSummary{ID: fmt.Sprint(i), Title: "Software Engineer", Status: "active"}
		}
		return JobsPage{Jobs: jobs, Total: reviewCandidatePoolSize + 3}, nil
	}
	return JobsPage{Jobs: []JobSummary{
		{ID: "older-fit", Title: "Software Engineer", Status: "active"},
		{ID: "new-fit", Title: "Software Engineer", Status: "active"},
		{ID: "wrong-role", Title: "Designer", Status: "active"},
	}, Total: reviewCandidatePoolSize + 3}, nil
}

func TestApplyCandidatesCombineResumeMatchesAndUnreviewedRecentJobs(t *testing.T) {
	store := &applyCandidateStore{}
	reviewed := make(map[string]bool)
	for i := 0; i < reviewCandidatePoolSize; i++ {
		reviewed[fmt.Sprint(i)] = true
	}
	h := newTestHandler(store, nil, nil, nil, nil, nil)
	got, skipped, err := h.listApplyCandidates(context.Background(), "resume", "owner", "true", ApplyPreferences{Titles: []string{"Software Engineer"}}, reviewed)
	if err != nil || len(got) != 2 || got[0].ID != "older-fit" || got[1].ID != "new-fit" || len(skipped) != 0 {
		t.Fatalf("candidates = %+v, error = %v", got, err)
	}
	if len(store.filters) != 3 {
		t.Fatalf("queries = %d, want match plus two recent pages", len(store.filters))
	}
	for _, filter := range store.filters {
		if filter.Status != "active" || filter.ResumeID != "resume" || filter.MutedBy != "owner" || filter.Remote != "true" {
			t.Fatalf("candidate query lost its scope: %+v", filter)
		}
	}
}
