package jobs

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-job/eligibility"
)

func TestMCPSearchJobsScopesFiltersAndPages(t *testing.T) {
	job := JobSummary{
		ID: testJobID, Status: "active", FirstSeenAt: time.Now().Add(-31 * 24 * time.Hour),
		ApplyURL: "https://careers.example/role",
	}
	store := &fakeFeatureStore{jobsPage: JobsPage{Jobs: []JobSummary{job}, Total: 25000}}
	h := &Handler{repo: store}
	out, err := mcpSearchJobs(t.Context(), h, proProfile(), map[string]any{
		"query": " Go ", "country": "US", "location": "Chicago", "company": "Example",
		"remote": true, "sort": "relevance", "postedWithinDays": 7.0, "offset": 2.0, "limit": 1.0,
	})
	if err != nil {
		t.Fatal(err)
	}
	f := store.jobFilters[0]
	if f.MutedBy != testProfileID || !f.CountOnly || f.Status != "active" || f.Q != "Go" ||
		f.Country != "United States" || f.Location != "Chicago" || f.Company != "Example" ||
		f.Remote != "true" || f.Sort != "relevance" || f.PostedWithinDays != 7 || f.Offset != 2 || f.Limit != 1 {
		t.Fatalf("wrong catalog filters: %+v", f)
	}
	page := out.(map[string]any)
	row := page["jobs"].([]map[string]any)[0]
	if page["nextOffset"] != 3 || row["applicationEligibility"].(eligibility.Result).CanApply ||
		row["applyUrl"] != job.ApplyURL || row["postedAt"] != nil {
		t.Fatalf("unexpected page or posting dates: %+v", page)
	}
	out, err = mcpSearchJobs(t.Context(), h, proProfile(), map[string]any{
		"offset": float64(maxListOffset), "canApplyOnly": true, "remote": false,
	})
	if err != nil {
		t.Fatal(err)
	}
	f = store.jobFilters[1]
	if f.Remote != "" || f.Sort != "fresh" || f.Limit != 10 || !f.ApplyableOnly ||
		out.(map[string]any)["nextOffset"] != nil {
		t.Fatalf("unexpected defaults or unreachable next page: %+v %+v", f, out)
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

func TestMCPGetJobBoundsDetailAndGatesMarketData(t *testing.T) {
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
		salaryBenchmark: CompBenchmarkDTO{SampleSize: minSalaryInsightSamples, P50: 100000},
	}
	for _, market := range []bool{false, true} {
		h := &Handler{repo: store, mcpFlags: jobcontract.StaticGate{jobcontract.FlagJobsMarket: market}}
		out, err := mcpGetJob(t.Context(), h, proProfile(), map[string]any{"jobId": testJobID})
		if err != nil {
			t.Fatal(err)
		}
		job := out.(map[string]any)
		body, err := json.Marshal(job)
		if err != nil || strings.Contains(string(body), "private") || strings.Contains(string(body), testProfileID) ||
			job["sourceUrl"] != store.jobDetail.LinkOutURL || len(job["skills"].([]string)) != 20 ||
			(job["salaryBenchmark"] != nil) != market || !job["applicationEligibility"].(eligibility.Result).CanApply {
			t.Fatalf("unexpected detail for market=%t: %s %v", market, body, err)
		}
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

func TestMCPApplyableOnlyAliasAndActivityTimestamps(t *testing.T) {
	seenAt := time.Date(2026, 12, 16, 8, 30, 0, 0, time.UTC)
	job := JobSummary{
		ID: testJobID, Status: "active", FirstSeenAt: seenAt.Add(-24 * time.Hour),
		LastSeenAt: seenAt, ApplyURL: "https://careers.example/role",
	}
	store := &fakeFeatureStore{jobsPage: JobsPage{Jobs: []JobSummary{job}, Total: 1}}
	h := &Handler{repo: store}
	out, err := mcpSearchJobs(t.Context(), h, proProfile(), map[string]any{
		"applyableOnly": true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !store.jobFilters[0].ApplyableOnly {
		t.Fatal("expected applyableOnly alias to enable ApplyableOnly filter")
	}
	row := out.(map[string]any)["jobs"].([]map[string]any)[0]
	if row["lastSeenAt"] != seenAt.Format(time.RFC3339) {
		t.Fatalf("lastSeenAt = %v, want %s", row["lastSeenAt"], seenAt.Format(time.RFC3339))
	}

	followUpAt := seenAt.Add(48 * time.Hour)
	brief := appBrief(Application{
		ID: testAppID, JobTitle: "Staff Engineer", JobCompany: "LinearBits", Status: "applied",
		CreatedAt: seenAt, NextFollowUpAt: &followUpAt,
	})
	if brief["nextFollowUpAt"] != followUpAt.Format(time.RFC3339) {
		t.Fatalf("nextFollowUpAt = %v, want %s", brief["nextFollowUpAt"], followUpAt.Format(time.RFC3339))
	}
}
