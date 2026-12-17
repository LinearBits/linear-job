package jobs

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/LinearBits/linear-job/eligibility"
)

func TestMCPSearchJobsReportsZeroCrawlRetirement(t *testing.T) {
	h := &Handler{}
	out, err := mcpSearchJobs(t.Context(), h, proProfile(), map[string]any{"query": "go", "limit": 5.0})
	if err != nil {
		t.Fatal(err)
	}
	page := out.(map[string]any)
	if page["total"] != int64(0) || len(page["jobs"].([]map[string]any)) != 0 || page["note"] == "" {
		t.Fatalf("unexpected zero-crawl search response: %+v", page)
	}
}

func TestMCPGetJobEnforcesRequestedAndCanonicalOwner(t *testing.T) {
	store := &idorTestStore{
		fakeFeatureStore: &fakeFeatureStore{},
		visibleIDs:       map[string]bool{testJobID: false},
		jobsByID:         map[string]*JobDetail{testJobID: {JobSummary: JobSummary{ID: testJobID}}},
	}
	h := &Handler{repo: store}
	args := map[string]any{"jobId": testJobID}
	checkHidden := func() {
		t.Helper()
		out, err := mcpGetJob(t.Context(), h, proProfile(), args)
		if out != nil || err != (mcpUserError{"No such job."}) {
			t.Fatalf("expected indistinguishable missing job, got %+v %v", out, err)
		}
	}
	checkHidden()
	store.visibleIDs[testJobID] = true
	store.jobsByID[testJobID].OwnerProfileID = "someone-else"
	checkHidden()
	delete(store.jobsByID, testJobID)
	checkHidden()
}

func TestMCPGetJobBoundsDetail(t *testing.T) {
	now := time.Now()
	store := &fakeFeatureStore{
		jobDetail: &JobDetail{
			JobSummary: JobSummary{
				ID: testJobID, Status: "active", PostedAt: &now, Country: "Canada", RoleCategory: "backend",
				SalaryCurrency: "CAD", ApplyEmail: "private@example.test", ApplyURL: "https://user:private@example.test",
			},
			OwnerProfileID: testProfileID, Description: strings.Repeat("Build software. ", 100) + "private tail",
			LinkOut: true, LinkOutURL: "https://jobs.example/one", ContentHash: "private hash",
			Skills: make([]string, 25), RiskFlags: []string{"user_reported"},
		},
	}
	h := &Handler{repo: store}
	out, err := mcpGetJob(t.Context(), h, proProfile(), map[string]any{"jobId": testJobID})
	if err != nil {
		t.Fatal(err)
	}
	job := out.(map[string]any)
	body, err := json.Marshal(job)
	if err != nil || strings.Contains(string(body), "private") || strings.Contains(string(body), testProfileID) ||
		job["sourceUrl"] != store.jobDetail.LinkOutURL || len(job["skills"].([]string)) != 20 ||
		!job["applicationEligibility"].(eligibility.Result).CanApply {
		t.Fatalf("unexpected detail: %s %v", body, err)
	}
}

type mcpTrackerStore struct {
	Store
	appOwner, statsOwner, queueOwner string
	appStatus, appSearch             string
	appOffset, appLimit              int
	rows                             []followUpCandidateRow
}

func (s *mcpTrackerStore) ListApplications(_ context.Context, owner string, limit, offset int, status, query string) (ApplicationsPage, error) {
	s.appOwner, s.appLimit, s.appOffset, s.appStatus, s.appSearch = owner, limit, offset, status, query
	return ApplicationsPage{
		Applications: []Application{{ID: testAppID, Status: status, Notes: "private note"}},
		Total:        2,
	}, nil
}

func (s *mcpTrackerStore) ApplicationStats(_ context.Context, owner string) (ApplicationCounts, error) {
	s.statsOwner = owner
	return ApplicationCounts{Total: 5, Interviewing: 2}, nil
}

func (s *mcpTrackerStore) ListFollowUpCandidates(_ context.Context, owner string) ([]followUpCandidateRow, error) {
	s.queueOwner = owner
	return s.rows, nil
}

func TestMCPListApplicationsScopedSearchAndFinalPage(t *testing.T) {
	store := &mcpTrackerStore{}
	h := &Handler{repo: store}
	out, err := mcpListApplications(t.Context(), h, proProfile(), map[string]any{
		"status": "accepted", "query": " Designer ", "offset": 1.0, "limit": 1.0,
	})
	if err != nil {
		t.Fatal(err)
	}
	page := out.(map[string]any)
	row := page["applications"].([]map[string]any)[0]
	if store.appOwner != testProfileID || store.appStatus != "accepted" || store.appSearch != "Designer" ||
		store.appOffset != 1 || store.appLimit != 1 || page["nextOffset"] != nil ||
		row["id"] != testAppID || row["notes"] != nil {
		t.Fatalf("unexpected search or page: %+v %+v", store, page)
	}
}

func TestMCPPipelineSummaryReusesCadenceWithoutMailOrNotes(t *testing.T) {
	now := time.Now().UTC()
	due, snoozed := now.Add(-time.Hour), now.Add(time.Hour)
	store := &mcpTrackerStore{rows: []followUpCandidateRow{
		{AppID: "stale", Status: "applied", ActivityAt: now.Add(-9 * 24 * time.Hour)},
		{AppID: "snoozed", Status: "offer", NextFollowUpAt: &due, SnoozedUntil: &snoozed},
		{AppID: testAppID, Status: "applied", NextFollowUpAt: &due, ContactEmail: "private@example.test",
			ContactName: "private contact", ThreadID: "private thread", NextAction: "private note"},
	}}
	h := &Handler{repo: store}
	out, err := mcpGetPipelineSummary(t.Context(), h, proProfile(), map[string]any{"limit": 1.0})
	if err != nil {
		t.Fatal(err)
	}
	summary := out.(map[string]any)
	items := summary["followUps"].([]map[string]any)
	body, err := json.Marshal(summary)
	if err != nil || store.statsOwner != testProfileID || store.queueOwner != testProfileID ||
		summary["counts"].(ApplicationCounts).Total != 5 || len(items) != 1 ||
		items[0]["applicationId"] != testAppID || items[0]["cadenceKind"] != "explicit_reminder" ||
		items[0]["dueAt"] != due.Format(time.RFC3339) || strings.Contains(string(body), "private") {
		t.Fatalf("unexpected pipeline summary: %s %v", body, err)
	}
	out, err = mcpGetPipelineSummary(t.Context(), h, proProfile(), nil)
	if err != nil {
		t.Fatal(err)
	}
	items = out.(map[string]any)["followUps"].([]map[string]any)
	if len(items) != 2 || items[1]["applicationId"] != "stale" {
		t.Fatalf("unexpected order or snoozed follow-up returned: %+v", items)
	}
}

func TestMCPAppBriefIncludesFollowUpTimestamp(t *testing.T) {
	seenAt := time.Date(2026, 12, 16, 8, 30, 0, 0, time.UTC)
	followUpAt := seenAt.Add(48 * time.Hour)
	brief := appBrief(Application{
		ID: testAppID, JobTitle: "Staff Engineer", JobCompany: "LinearBits", Status: "applied",
		CreatedAt: seenAt, NextFollowUpAt: &followUpAt,
	})
	if brief["nextFollowUpAt"] != followUpAt.Format(time.RFC3339) {
		t.Fatalf("nextFollowUpAt = %v, want %s", brief["nextFollowUpAt"], followUpAt.Format(time.RFC3339))
	}
}
