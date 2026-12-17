package jobs

import (
	"context"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

func TestQueueRejectsOldJobBeforeCreditsOrPreparation(t *testing.T) {
	for _, age := range []int{30, 60, 100} {
		posted := time.Now().Add(-time.Duration(age) * 24 * time.Hour)
		store := &commercialTestStore{fakeFeatureStore: &fakeFeatureStore{
			appByID:   &Application{ID: testAppID, JobID: testJobID, Status: "saved"},
			jobDetail: &JobDetail{JobSummary: JobSummary{ID: testJobID, Status: "active", PostedAt: &posted}},
		}}
		h := &Handler{repo: store}
		_, created, skip, err := h.queueAIApplyForApplicationWithOptions(context.Background(), store, &profile.Profile{ID: testProfileID}, testAppID, "manual", nil, aiApplyQueueOptions{ForceReapply: true})
		if err != nil || created || skip == nil {
			t.Fatalf("age %d: created=%v skip=%v err=%v", age, created, skip, err)
		}
		if len(store.reservedRuns) != 0 {
			t.Fatal("old job reserved a run")
		}
	}
}

func TestPreflightRejectsOldAndOtherOwnersPrivateJobs(t *testing.T) {
	old := time.Now().Add(-31 * 24 * time.Hour)
	for _, job := range []*JobDetail{
		{JobSummary: JobSummary{Status: "active", PostedAt: &old}},
		{JobSummary: JobSummary{Status: "active"}, OwnerProfileID: "someone-else"},
	} {
		h := &Handler{repo: &featureTestStore{job: job}}
		got := h.inspectPreflightTargets(context.Background(), testProfileID, []string{testJobID}, nil)
		if got.UnavailableCount != 1 || got.BrowserCount != 0 || got.EmailCount != 0 {
			t.Fatalf("%+v", got)
		}
	}
}
