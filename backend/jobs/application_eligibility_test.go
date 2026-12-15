package jobs

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

func TestJobDetailExposesEligibilityWithoutMutatingCachedJob(t *testing.T) {
	old := time.Now().Add(-61 * 24 * time.Hour)
	job := &JobDetail{JobSummary: JobSummary{ID: testJobID, Status: "active", PostedAt: &old}, Description: "Full job description"}
	h := &Handler{repo: &featureTestStore{job: job}}
	req := httptest.NewRequest("GET", "/api/jobs/jobs/"+testJobID, nil)
	req.SetPathValue("id", testJobID)
	rec := httptest.NewRecorder()
	h.handleGetJob(rec, req)
	var got JobDetail
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if rec.Code != 200 || got.ApplicationEligibility == nil || got.ApplicationEligibility.CanApply || got.ApplicationEligibility.Category != "very_old" || got.Description != job.Description {
		t.Fatalf("status=%d response=%s", rec.Code, rec.Body.String())
	}
	if job.ApplicationEligibility != nil {
		t.Fatal("response mutated stored job")
	}
}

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
