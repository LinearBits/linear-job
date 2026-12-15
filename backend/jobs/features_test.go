package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

type fakeFeatureStore struct {
	Store
	jobFilters      []JobFilter
	jobDetail       *JobDetail
	apps            []Application
	appByID         *Application
	updatedApp      *Application
	jobsPage        JobsPage
	insertedEvents  []ApplicationEventDTO
	bookmarks       []JobBookmarkDTO
	mutes           []JobMuteDTO
	sightings       []JobSourceSightingDTO
	similarJobs     []SimilarJobDTO
	countryFacets   []FeatureCountryFacet
	feedCfg         SavedSearchFeedConfig
	publicFeed      *SavedSearchPublicFeed
	salaryBenchmark CompBenchmarkDTO
	dueReminders    []DueReminderDTO
	staleApps       []StaleApplicationNudgeDTO
	completedRemID  string
	offers          []JobOfferDTO
	prepNotes       []InterviewPrepNoteDTO
	watches         []CompanyWatchDTO
	funnel          SearchFunnelDTO
	sourceHealth    []SourceHealthDTO
	suggestions     []CompanySuggestionDTO
	trends          GlobalTrendsDTO
}

func (f *fakeFeatureStore) ListJobs(_ context.Context, filter JobFilter) (JobsPage, error) {
	f.jobFilters = append(f.jobFilters, filter)
	return f.jobsPage, nil
}
func (f *fakeFeatureStore) GetJob(_ context.Context, _ string) (*JobDetail, error) {
	return f.jobDetail, nil
}
func (f *fakeFeatureStore) ListApplications(_ context.Context, _ string, _, _ int, _, _ string) (ApplicationsPage, error) {
	return ApplicationsPage{Applications: f.apps, Total: len(f.apps)}, nil
}
func (f *fakeFeatureStore) ExportApplications(_ context.Context, _, status string, limit int) ([]Application, error) {
	out := []Application{}
	for _, app := range f.apps {
		if (status == "" || app.Status == status) && len(out) < limit {
			out = append(out, app)
		}
	}
	return out, nil
}
func (f *fakeFeatureStore) GetApplication(_ context.Context, _, _ string) (*Application, error) {
	return f.appByID, nil
}
func (f *fakeFeatureStore) CreateApplication(_ context.Context, _ string, jobID, status, title, company string) (*Application, bool, error) {
	a := &Application{ID: "99999999-9999-9999-9999-999999999999", JobID: jobID, Status: status, JobTitle: title, JobCompany: company}
	return a, true, nil
}
func (f *fakeFeatureStore) UpdateApplication(_ context.Context, _, _ string, upd ApplicationUpdate) (*Application, error) {
	if f.updatedApp != nil {
		return f.updatedApp, nil
	}
	st := "interviewing"
	if upd.Status != nil {
		st = *upd.Status
	}
	return &Application{ID: "99999999-9999-9999-9999-999999999999", Status: st}, nil
}
func (f *fakeFeatureStore) ListJobsForMatch(_ context.Context, ids []string) ([]JobMatchData, error) {
	return []JobMatchData{{ID: ids[0], Title: "Backend Go Engineer", CompanyName: "LinearBits"}}, nil
}

// featureDiscoveryStore
func (f *fakeFeatureStore) ListCountryFacets(_ context.Context, _ string) ([]FeatureCountryFacet, error) {
	return f.countryFacets, nil
}
func (f *fakeFeatureStore) UpsertJobBookmark(_ context.Context, _, jobID, collection, note string, priority int) (JobBookmarkDTO, error) {
	b := JobBookmarkDTO{ID: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", JobID: jobID, Collection: collection, Note: note, Priority: priority}
	f.bookmarks = append(f.bookmarks, b)
	return b, nil
}
func (f *fakeFeatureStore) DeleteJobBookmark(_ context.Context, _, _ string) (bool, error) {
	return true, nil
}
func (f *fakeFeatureStore) ListJobBookmarks(_ context.Context, _, _ string, _, _ int) ([]JobBookmarkDTO, error) {
	return f.bookmarks, nil
}
func (f *fakeFeatureStore) UpsertJobMute(_ context.Context, _, kind, targetID, targetValue, reason string) (JobMuteDTO, error) {
	m := JobMuteDTO{ID: "cccccccc-cccc-cccc-cccc-cccccccccccc", Kind: kind, TargetID: targetID, TargetValue: targetValue, Reason: reason}
	f.mutes = append(f.mutes, m)
	return m, nil
}
func (f *fakeFeatureStore) DeleteJobMute(_ context.Context, _, _ string) (bool, error) {
	return true, nil
}
func (f *fakeFeatureStore) ListJobMutes(_ context.Context, _ string) ([]JobMuteDTO, error) {
	return f.mutes, nil
}
func (f *fakeFeatureStore) ListJobSourceSightings(_ context.Context, jobID string) (string, []JobSourceSightingDTO, error) {
	return jobID, f.sightings, nil
}
func (f *fakeFeatureStore) ListSimilarJobs(_ context.Context, _ string, _ int) ([]SimilarJobDTO, error) {
	return f.similarJobs, nil
}
func (f *fakeFeatureStore) UpdateSavedSearchFeedSettings(_ context.Context, id, _, token, webhook string, _ bool) (SavedSearchFeedConfig, bool, error) {
	f.feedCfg = SavedSearchFeedConfig{ID: id, FeedToken: token, WebhookURL: webhook}
	return f.feedCfg, true, nil
}
func (f *fakeFeatureStore) GetSavedSearchByFeedToken(_ context.Context, token string) (*SavedSearchPublicFeed, error) {
	if f.publicFeed != nil && token == "validtoken1234567890" {
		return f.publicFeed, nil
	}
	return nil, nil
}
func (f *fakeFeatureStore) GetSavedSearchWebhook(_ context.Context, _ string) (string, error) {
	return f.feedCfg.WebhookURL, nil
}

// featurePipelineStore
func (f *fakeFeatureStore) QuerySalaryBenchmarks(_ context.Context, _, _, _, _ string, _ int) (CompBenchmarkDTO, error) {
	return f.salaryBenchmark, nil
}
func (f *fakeFeatureStore) InsertApplicationEvent(_ context.Context, appID, _, kind, fromStatus, toStatus, note string, dueAt *time.Time) (ApplicationEventDTO, error) {
	ev := ApplicationEventDTO{
		ID:            "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
		ApplicationID: appID,
		Kind:          kind,
		FromStatus:    fromStatus,
		ToStatus:      toStatus,
		Note:          note,
		DueAt:         dueAt,
		CreatedAt:     time.Now().UTC(),
	}
	f.insertedEvents = append(f.insertedEvents, ev)
	return ev, nil
}
func (f *fakeFeatureStore) ListApplicationEvents(_ context.Context, _, _ string) ([]ApplicationEventDTO, error) {
	return f.insertedEvents, nil
}
func (f *fakeFeatureStore) CompleteApplicationReminder(_ context.Context, id, _ string) (bool, error) {
	f.completedRemID = id
	return true, nil
}
func (f *fakeFeatureStore) ListDueApplicationReminders(_ context.Context, _ string) ([]DueReminderDTO, error) {
	return f.dueReminders, nil
}
func (f *fakeFeatureStore) ListStaleApplications(_ context.Context, _ string) ([]StaleApplicationNudgeDTO, error) {
	return f.staleApps, nil
}

// featureOffersPrepStore
func (f *fakeFeatureStore) ListJobOffers(_ context.Context, _ string) ([]JobOfferDTO, error) {
	return f.offers, nil
}
func (f *fakeFeatureStore) CreateJobOffer(_ context.Context, _ string, in JobOfferInput) (JobOfferDTO, error) {
	return JobOfferDTO{
		ID:              "ffffffff-ffff-ffff-ffff-ffffffffffff",
		CompanyName:     *in.CompanyName,
		RoleTitle:       *in.RoleTitle,
		Currency:        *in.Currency,
		BaseSalary:      *in.BaseSalary,
		AnnualBonusPct:  *in.AnnualBonusPct,
		SignOnBonus:     *in.SignOnBonus,
		EquityTotal:     *in.EquityTotal,
		EquityVestYears: *in.EquityVestYears,
		BenefitsAnnual:  *in.BenefitsAnnual,
		PTODays:         *in.PTODays,
		Status:          *in.Status,
	}, nil
}
func (f *fakeFeatureStore) UpdateJobOffer(_ context.Context, id, _ string, in JobOfferInput) (*JobOfferDTO, error) {
	out := JobOfferDTO{ID: id, CompanyName: "Acme", RoleTitle: "Staff", Currency: "USD", BaseSalary: 200000, EquityVestYears: 4}
	if in.Status != nil {
		out.Status = *in.Status
	}
	return &out, nil
}
func (f *fakeFeatureStore) DeleteJobOffer(_ context.Context, _, _ string) (bool, error) {
	return true, nil
}
func (f *fakeFeatureStore) ListInterviewPrepNotes(_ context.Context, _, _ string) ([]InterviewPrepNoteDTO, error) {
	return f.prepNotes, nil
}
func (f *fakeFeatureStore) CreateInterviewPrepNote(_ context.Context, _, appID, roundName, roundType, interviewers, q, notes, outcome string, sched *time.Time, rating *int) (InterviewPrepNoteDTO, error) {
	n := InterviewPrepNoteDTO{
		ID: "12121212-1212-1212-1212-121212121212", ApplicationID: appID, RoundName: roundName,
		RoundType: roundType, Interviewers: interviewers, QuestionsAsked: q, Notes: notes,
		Outcome: outcome, ScheduledAt: sched, Rating: rating,
	}
	f.prepNotes = append(f.prepNotes, n)
	return n, nil
}
func (f *fakeFeatureStore) UpdateInterviewPrepNote(_ context.Context, id, _ string, roundName, _, _, _, _, outcome *string, _ *time.Time, rating *int) (*InterviewPrepNoteDTO, error) {
	n := InterviewPrepNoteDTO{ID: id, RoundName: "Updated", Rating: rating}
	if roundName != nil {
		n.RoundName = *roundName
	}
	if outcome != nil {
		n.Outcome = *outcome
	}
	return &n, nil
}
func (f *fakeFeatureStore) DeleteInterviewPrepNote(_ context.Context, _, _ string) (bool, error) {
	return true, nil
}

// featureIntelOpsStore
func (f *fakeFeatureStore) ListCompanyWatches(_ context.Context, _ string) ([]CompanyWatchDTO, error) {
	return f.watches, nil
}
func (f *fakeFeatureStore) UpsertCompanyWatch(_ context.Context, _, cid string, cats []string, remoteOnly bool, kw string) (CompanyWatchDTO, error) {
	w := CompanyWatchDTO{ID: "34343434-3434-3434-3434-343434343434", CompanyID: cid, RoleCategories: cats, RemoteOnly: remoteOnly, Keyword: kw, Active: true}
	f.watches = append(f.watches, w)
	return w, nil
}
func (f *fakeFeatureStore) DeleteCompanyWatch(_ context.Context, _, _ string) (bool, error) {
	return true, nil
}
func (f *fakeFeatureStore) QuerySearchFunnel(_ context.Context, _ string, _ int) (SearchFunnelDTO, error) {
	return f.funnel, nil
}
func (f *fakeFeatureStore) ListSourceHealthSummary(_ context.Context) ([]SourceHealthDTO, error) {
	return f.sourceHealth, nil
}
func (f *fakeFeatureStore) CreateCompanySuggestion(_ context.Context, _ string, s CompanySuggestionDTO) (CompanySuggestionDTO, error) {
	s.ID = "56565656-5656-5656-5656-565656565656"
	f.suggestions = append(f.suggestions, s)
	return s, nil
}
func (f *fakeFeatureStore) ListCompanySuggestions(_ context.Context, _ string) ([]CompanySuggestionDTO, error) {
	return f.suggestions, nil
}
func (f *fakeFeatureStore) QueryGlobalTrends(_ context.Context, _ int, _ string) (GlobalTrendsDTO, error) {
	return f.trends, nil
}

type richResumeSource struct{ ownedResumeSource }

func (richResumeSource) ResumeMappingForOwner(_ context.Context, resumeID, _ string) (json.RawMessage, bool, error) {
	if resumeID != testResumeID {
		return nil, false, nil
	}
	return json.RawMessage(`{"summary":"Senior Go and PostgreSQL engineer","skills":[{"name":"Go","tags":["PostgreSQL","Docker"]}]}`), true, nil
}
func (richResumeSource) LatestResumeIDForOwner(_ context.Context, _ string) (string, bool, error) {
	return testResumeID, true, nil
}

func featureMux(store *fakeFeatureStore, isAdmin bool) *http.ServeMux {
	prof := proProfile()
	if isAdmin {
		prof = &profile.Profile{
			ID:           prof.ID,
			Email:        "admin@linearbits.test",
			AdminRole:    profile.RoleAdmin,
			AdminModules: map[string]string{profile.ModuleConfig: profile.GrantManage},
		}
	}
	h := newTestHandler(store, fakeAuth{p: prof}, richResumeSource{ownedResumeSource{id: testResumeID}}, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	return mux
}

func doJSONReq(t *testing.T, mux http.Handler, method, target, body string) *httptest.ResponseRecorder {
	t.Helper()
	var req *http.Request
	if body != "" {
		req = httptest.NewRequest(method, target, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
	} else {
		req = httptest.NewRequest(method, target, nil)
	}
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

func TestFeaturesDiscoveryAndDedupeEndpoints(t *testing.T) {
	salMin, salMax := 150000, 200000
	posted := time.Now().UTC().Add(-48 * time.Hour)
	store := &fakeFeatureStore{
		countryFacets: []FeatureCountryFacet{
			{Country: "Germany", Count: 120},
			{Country: "United States", Count: 450},
		},
		jobDetail: &JobDetail{JobSummary: JobSummary{ID: "11111111-1111-1111-1111-111111111111"}},
		sightings: []JobSourceSightingDTO{{ID: 1, Source: "greenhouse", CompanyName: "Acme"}},
		similarJobs: []SimilarJobDTO{{
			ID: "22222222-2222-2222-2222-222222222222", Title: "Staff Go Engineer", CompanyName: "Beta",
		}},
		publicFeed: &SavedSearchPublicFeed{
			SearchID: "44444444-4444-4444-4444-444444444444", Name: "Global Go Roles",
			Filter: json.RawMessage(`{"q":"golang","country":"global"}`),
		},
		jobsPage: JobsPage{
			Jobs: []JobSummary{{
				ID: "11111111-1111-1111-1111-111111111111", Title: "Senior Go Engineer",
				CompanyName: "Acme", Location: "Berlin, Germany", WorkMode: "remote",
				SalaryMin: &salMin, SalaryMax: &salMax, PostedAt: &posted, FirstSeenAt: posted,
			}},
			Total: 1,
		},
	}
	mux := featureMux(store, false)

	// #1 Country facets
	if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/facets/countries", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), "Germany") {
		t.Fatalf("countries facet unexpected: %d %s", rec.Code, rec.Body.String())
	}

	// #2 Bookmarks CRUD
	jobID := "11111111-1111-1111-1111-111111111111"
	if rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/bookmarks", `{"jobId":"`+jobID+`","collection":"Top Targets","priority":5}`); rec.Code != 200 {
		t.Fatalf("upsert bookmark: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/bookmarks", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), "Top Targets") {
		t.Fatalf("list bookmarks: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, mux, http.MethodDelete, "/api/jobs/bookmarks/"+jobID, ""); rec.Code != 200 {
		t.Fatalf("delete bookmark: %d %s", rec.Code, rec.Body.String())
	}

	// #3 Feed config + SSRF protection + RSS/JSON public feed
	searchID := "44444444-4444-4444-4444-444444444444"
	if rec := doJSONReq(t, mux, http.MethodPut, "/api/jobs/saved-searches/"+searchID+"/feed", `{"enableFeed":true,"webhookUrl":"http://127.0.0.1/hook"}`); rec.Code != 400 {
		t.Fatalf("expected 400 for non-HTTPS/private webhookUrl, got %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, mux, http.MethodPut, "/api/jobs/saved-searches/"+searchID+"/feed", `{"enableFeed":true,"webhookUrl":"https://example.com/hook"}`); rec.Code != 200 || !strings.Contains(rec.Body.String(), ".rss") {
		t.Fatalf("update feed config: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/feeds/validtoken1234567890.rss", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), "<rss version=\"2.0\">") || !strings.Contains(rec.Body.String(), "Senior Go Engineer") {
		t.Fatalf("rss feed: %d %s", rec.Code, rec.Body.String())
	}
	if last := store.jobFilters[len(store.jobFilters)-1]; !last.SkipAggregates {
		t.Fatalf("rss feed ran catalog aggregates it never shows: %+v", last)
	}
	if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/feeds/validtoken1234567890.json", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), "Senior Go Engineer") {
		t.Fatalf("json feed: %d %s", rec.Code, rec.Body.String())
	}
	if last := store.jobFilters[len(store.jobFilters)-1]; last.SkipAggregates || !last.CountOnly {
		t.Fatalf("json feed must keep its total and skip facets: %+v", last)
	}

	// #4 Similar roles & #6 Provenance sightings
	if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/jobs/"+jobID+"/similar", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), "Staff Go Engineer") {
		t.Fatalf("similar jobs: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/jobs/"+jobID+"/sources", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), "greenhouse") {
		t.Fatalf("sources: %d %s", rec.Code, rec.Body.String())
	}

	// #5 Mutes CRUD
	if rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/mutes", `{"kind":"keyword","targetValue":"crypto","reason":"not interested"}`); rec.Code != 200 {
		t.Fatalf("upsert mute: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/mutes", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), "crypto") {
		t.Fatalf("list mutes: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, mux, http.MethodDelete, "/api/jobs/mutes/cccccccc-cccc-cccc-cccc-cccccccccccc", ""); rec.Code != 200 {
		t.Fatalf("delete mute: %d %s", rec.Code, rec.Body.String())
	}
}

func TestFeaturesPipelineSignalsCompAndExport(t *testing.T) {
	salMin, salMax := 180000, 220000
	offeredPercentile := 80
	now := time.Now().UTC()
	posted := now.Add(-24 * time.Hour)
	appID := "99999999-9999-9999-9999-999999999999"
	jobID := "11111111-1111-1111-1111-111111111111"

	store := &fakeFeatureStore{
		jobDetail: &JobDetail{
			JobSummary: JobSummary{
				ID: jobID, Title: "Backend Systems Engineer", CompanyName: "Acme",
				Source: "greenhouse", SalaryMin: &salMin, SalaryMax: &salMax,
				Status: "active", GhostScore: 10, SourceCount: 2,
				PostedAt: &posted, FirstSeenAt: posted, LastSeenAt: now.Add(-2 * time.Hour),
			},
			Description: "Looking for Go, PostgreSQL, Kubernetes expertise. H-1B visa sponsorship is available.",
		},
		salaryBenchmark: CompBenchmarkDTO{SampleSize: 5, P50: 160000, OfferedPercentile: &offeredPercentile},
		appByID: &Application{
			ID: appID, JobID: jobID, Status: "applied", JobTitle: "Eng", JobCompany: "Acme",
		},
		apps: []Application{
			{
				ID: appID, JobCompany: "=CMD|' /C calc'!A0", JobTitle: "+SUM(1,2)",
				Status: "applied", ApplyMethod: "ats", Notes: "@evil", UpdatedAt: now,
			},
		},
		dueReminders: []DueReminderDTO{{ID: "rem-1", ApplicationID: appID, Note: "Ping recruiter"}},
		staleApps:    []StaleApplicationNudgeDTO{{ApplicationID: appID, Status: "applied", DaysInStage: 10}},
	}
	mux := featureMux(store, false)

	// #7 Signals
	if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/jobs/"+jobID+"/signals", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"freshnessTier":"hot"`) {
		t.Fatalf("signals: %d %s", rec.Code, rec.Body.String())
	}

	// #8 Comp benchmark percentiles
	if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/comp/benchmark?offered=180000", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"p50":160000`) || !strings.Contains(rec.Body.String(), `"offeredPercentile":80`) {
		t.Fatalf("comp benchmark: %d %s", rec.Code, rec.Body.String())
	}

	// #9 Sponsorship classifier
	if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/jobs/"+jobID+"/sponsorship", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"status":"yes"`) || !strings.Contains(rec.Body.String(), `"h1b"`) {
		t.Fatalf("sponsorship: %d %s", rec.Code, rec.Body.String())
	}

	// #10 Stage timeline auto-event + manual event
	if rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/applications", `{"jobId":"`+jobID+`","status":"applied"}`); rec.Code != 201 {
		t.Fatalf("create app: %d %s", rec.Code, rec.Body.String())
	}
	if len(store.insertedEvents) == 0 || store.insertedEvents[0].Kind != "stage_change" {
		t.Fatalf("expected automatic stage_change event, got %+v", store.insertedEvents)
	}
	if rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/applications/"+appID+"/timeline", `{"kind":"call","note":"Recruiter screen"}`); rec.Code != 201 {
		t.Fatalf("create timeline event: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/applications/"+appID+"/timeline", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), "Recruiter screen") {
		t.Fatalf("list timeline: %d %s", rec.Code, rec.Body.String())
	}

	// #11 Reminders & Nudges
	if rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/applications/"+appID+"/reminders", `{"note":"Decades out","dueAt":"2099-01-01"}`); rec.Code != 400 {
		t.Fatalf("far-future reminder: want 400, got %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/applications/"+appID+"/reminders", `{"note":"Follow up Friday","dueAt":"2026-12-01"}`); rec.Code != 201 {
		t.Fatalf("create reminder: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/reminders/"+appID+"/complete", ""); rec.Code != 200 {
		t.Fatalf("complete reminder: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/pipeline/nudges", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), "Ping recruiter") {
		t.Fatalf("pipeline nudges: %d %s", rec.Code, rec.Body.String())
	}

	// #14 Formula-safe CSV export & JSON export
	csvRec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/applications/export?format=csv", "")
	if csvRec.Code != 200 {
		t.Fatalf("export csv: %d %s", csvRec.Code, csvRec.Body.String())
	}
	csvBody := csvRec.Body.String()
	if !strings.Contains(csvBody, "'=CMD") || !strings.Contains(csvBody, "'+SUM") || !strings.Contains(csvBody, "'@evil") {
		t.Fatalf("CSV formula injection prefixes missing: %s", csvBody)
	}
	if jsonRec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/applications/export?format=json", ""); jsonRec.Code != 200 || !strings.Contains(jsonRec.Body.String(), "applications") {
		t.Fatalf("export json: %d %s", jsonRec.Code, jsonRec.Body.String())
	}
}

func TestPostingDetailWorkAuthorization(t *testing.T) {
	no := false
	cases := []struct {
		name, description, details, status string
		stored                             *bool
		clearance, citizenship, relocation bool
	}{
		{"negated clearance", "An active security clearance is not required. An active clearance is unnecessary.", "clearance_or_citizenship", "unspecified", &no, false, false, false},
		{"mixed restrictions", "We do not require an active security clearance. U.S. citizenship is required.", "", "no", nil, false, true, false},
		{"negated citizenship", "U.S. citizenship is not necessary, but TS/SCI clearance is required.", "", "no", nil, true, false, false},
		{"relocation only", "Relocation assistance is available within New Zealand.", "", "unspecified", nil, false, false, true},
		{"affirmative sponsorship", "Security clearance is optional. Visa sponsorship is available.", "", "yes", nil, false, false, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			analysis := classifySponsorshipDetail(&JobDetail{
				JobSummary:  JobSummary{Sponsorship: tc.stored, SponsorshipDetails: tc.details},
				Description: tc.description,
			})
			flags := make(map[string]bool)
			for _, flag := range analysis.Flags {
				flags[flag.Code] = true
			}
			if analysis.Status != tc.status || analysis.Clearance != tc.clearance || analysis.USCitizen != tc.citizenship ||
				flags["relocation"] != tc.relocation || flags["visa_support"] != (tc.status == "yes") {
				t.Fatalf("unexpected sponsorship evidence: %+v", analysis)
			}
		})
	}
}

func TestLinkOutSponsorshipKeepsWhatIngestReadFromTheFullText(t *testing.T) {
	no := false
	excerpt := "Join our platform team building payment rails for small businesses."
	analysis := classifySponsorshipDetail(&JobDetail{
		JobSummary:       JobSummary{Sponsorship: &no, SponsorshipDetails: "no_sponsorship_clearance"},
		Description:      excerpt,
		LinkOut:          true,
		WorkRestrictions: []string{"citizenship:us", "clearance"},
	})
	if analysis.Status != "no" || !analysis.Clearance || !analysis.USCitizen || analysis.Details != "no_sponsorship_clearance" {
		t.Fatalf("link-out excerpt lost the stored requirements: %+v", analysis)
	}
	firstParty := classifySponsorshipDetail(&JobDetail{
		JobSummary:  JobSummary{Sponsorship: &no, SponsorshipDetails: "no_sponsorship_clearance"},
		Description: excerpt,
	})
	if firstParty.Clearance || firstParty.USCitizen {
		t.Fatalf("full text without requirements still flagged: %+v", firstParty)
	}
}

func TestFeaturesOffersPrepSkillGapAndIntelOps(t *testing.T) {
	appID := "99999999-9999-9999-9999-999999999999"
	jobID := "11111111-1111-1111-1111-111111111111"
	compID := "77777777-7777-7777-7777-777777777777"

	store := &fakeFeatureStore{
		appByID: &Application{ID: appID, JobID: jobID, Status: "interviewing"},
		jobDetail: &JobDetail{
			JobSummary:  JobSummary{ID: jobID, Title: "Go Cloud Engineer", CompanyName: "LinearBits"},
			Description: "Requires Go, PostgreSQL, and Kubernetes experience.",
		},
		offers: []JobOfferDTO{{
			ID: "off-1", CompanyName: "LinearBits", RoleTitle: "Senior Go",
			Currency: "USD", BaseSalary: 200000, AnnualBonusPct: 10, SignOnBonus: 20000,
			EquityTotal: 160000, EquityVestYears: 4, BenefitsAnnual: 5000, PTODays: 20, Status: "pending",
		}},
		watches: []CompanyWatchDTO{{ID: "w-1", CompanyID: compID, CompanyName: "LinearBits", ActiveJobs: 3}},
		funnel: SearchFunnelDTO{
			WindowDays: 60, TotalTracked: 10, AppliedCount: 5, InterviewCount: 3, OfferCount: 1, RejectedCount: 1,
		},
		sourceHealth: []SourceHealthDTO{{Source: "greenhouse", Runs24h: 4, Fetched24h: 100, Kept24h: 95, YieldPct: 95}},
		trends:       GlobalTrendsDTO{WindowDays: 14, TotalRecentJobs: 500, RisingSkills: []RisingSkillDTO{{Skill: "rust", GrowthPct: 45}}},
	}
	userMux := featureMux(store, false)
	adminMux := featureMux(store, true)

	// #12 Offers CRUD & Total Comp calculation (200k + 20k bonus + 40k equity + 5k benefits + 20k sign-on = 285k Y1)
	if rec := doJSONReq(t, userMux, http.MethodGet, "/api/jobs/offers", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"year1TotalComp":285000`) || !strings.Contains(rec.Body.String(), `"recurringTotalComp":265000`) {
		t.Fatalf("list offers: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, userMux, http.MethodPost, "/api/jobs/offers", `{"companyName":"NewCo","roleTitle":"Staff","baseSalary":210000}`); rec.Code != 201 {
		t.Fatalf("create offer: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, userMux, http.MethodPatch, "/api/jobs/offers/"+appID, `{"status":"accepted"}`); rec.Code != 200 {
		t.Fatalf("patch offer: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, userMux, http.MethodDelete, "/api/jobs/offers/"+appID, ""); rec.Code != 200 {
		t.Fatalf("delete offer: %d %s", rec.Code, rec.Body.String())
	}

	// #13 Interview prep notes CRUD
	if rec := doJSONReq(t, userMux, http.MethodPost, "/api/jobs/applications/"+appID+"/prep", `{"roundName":"System Design","roundType":"system_design","rating":5,"outcome":"passed"}`); rec.Code != 201 {
		t.Fatalf("create prep note: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, userMux, http.MethodGet, "/api/jobs/applications/"+appID+"/prep", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), "System Design") {
		t.Fatalf("list prep notes: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, userMux, http.MethodPatch, "/api/jobs/prep/"+appID, `{"outcome":"passed","rating":4}`); rec.Code != 200 {
		t.Fatalf("patch prep note: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, userMux, http.MethodDelete, "/api/jobs/prep/"+appID, ""); rec.Code != 200 {
		t.Fatalf("delete prep note: %d %s", rec.Code, rec.Body.String())
	}

	// #15 Skill gap audit
	if rec := doJSONReq(t, userMux, http.MethodPost, "/api/jobs/jobs/"+jobID+"/skill-gap", `{}`); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"missingSkills"`) || !strings.Contains(rec.Body.String(), `"kubernetes"`) {
		t.Fatalf("skill gap: %d %s", rec.Code, rec.Body.String())
	}

	// #16 Company watchlist
	if rec := doJSONReq(t, userMux, http.MethodPost, "/api/jobs/company-watches", `{"companyId":"`+compID+`","remoteOnly":true}`); rec.Code != 200 {
		t.Fatalf("upsert watch: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, userMux, http.MethodGet, "/api/jobs/company-watches", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), "LinearBits") {
		t.Fatalf("list watches: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, userMux, http.MethodDelete, "/api/jobs/company-watches/"+compID, ""); rec.Code != 200 {
		t.Fatalf("delete watch: %d %s", rec.Code, rec.Body.String())
	}

	// #17 Funnel analytics
	if rec := doJSONReq(t, userMux, http.MethodGet, "/api/jobs/analytics/funnel", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"interviewRate":40`) {
		t.Fatalf("funnel: %d %s", rec.Code, rec.Body.String())
	}

	// #18 Admin ingest health (403 for non-admin, 200 for admin)
	if rec := doJSONReq(t, userMux, http.MethodGet, "/api/jobs/admin/ingest-health", ""); rec.Code != 403 {
		t.Fatalf("expected 403 for non-admin, got %d", rec.Code)
	}
	if rec := doJSONReq(t, adminMux, http.MethodGet, "/api/jobs/admin/ingest-health", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), "greenhouse") {
		t.Fatalf("admin ingest health: %d %s", rec.Code, rec.Body.String())
	}

	// #19 Community board suggestion + SSRF guard + ATS detection
	if rec := doJSONReq(t, userMux, http.MethodPost, "/api/jobs/companies/suggest", `{"companyName":"Bad","careersUrl":"http://localhost/jobs"}`); rec.Code != 400 {
		t.Fatalf("expected 400 for localhost careersUrl, got %d", rec.Code)
	}
	if rec := doJSONReq(t, userMux, http.MethodPost, "/api/jobs/companies/suggest", `{"companyName":"Stripe","careersUrl":"https://boards.greenhouse.io/stripe"}`); rec.Code != 201 || !strings.Contains(rec.Body.String(), `"detectedProvider":"greenhouse"`) {
		t.Fatalf("create suggestion: %d %s", rec.Code, rec.Body.String())
	}

	// #20 Global trends
	if rec := doJSONReq(t, userMux, http.MethodGet, "/api/jobs/market/trends?days=14", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"rust"`) {
		t.Fatalf("market trends: %d %s", rec.Code, rec.Body.String())
	}
}

func TestSSRFSafeHTTPClientRejectsHTTPDowngradeRedirect(t *testing.T) {
	client := newSSRFSafeHTTPClient()
	req, err := http.NewRequest(http.MethodGet, "http://93.184.216.34/feed", nil)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	prev, err := http.NewRequest(http.MethodGet, "https://93.184.216.34/start", nil)
	if err != nil {
		t.Fatalf("prev request: %v", err)
	}
	if err := client.CheckRedirect(req, []*http.Request{prev}); err == nil {
		t.Fatal("expected CheckRedirect to reject HTTP downgrade redirect")
	}
}

// The job card's market benchmark is the comp page's (same role, country,
// seniority and currency), placed against the job's posted pay.
func TestJobDetailBenchmarkMatchesTheCompPage(t *testing.T) {
	const jobID = "12121212-1212-4212-8212-121212121212"
	salaryMin, salaryMax := 170000, 190000
	store := &fakeFeatureStore{
		jobDetail: &JobDetail{JobSummary: JobSummary{
			ID: jobID, Title: "Backend Engineer", RoleCategory: "backend", Country: "US", Seniority: "senior",
			SalaryCurrency: "usd", SalaryMin: &salaryMin, SalaryMax: &salaryMax,
		}},
		salaryBenchmark: CompBenchmarkDTO{SampleSize: 12, P25: 140000, P50: 160000, P75: 200000},
	}
	rec := doJSONReq(t, featureMux(store, false), http.MethodGet, "/api/jobs/jobs/"+jobID, "")
	var got JobDetail
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &got) != nil {
		t.Fatalf("job detail = %d %s", rec.Code, rec.Body.String())
	}
	bm := got.SalaryBenchmark
	if bm == nil || *bm.Median != 160000 || bm.SampleCount != 12 || bm.Currency != "USD" || bm.Verdict != "above_median" {
		t.Fatalf("benchmark = %+v", bm)
	}
	store.salaryBenchmark = CompBenchmarkDTO{SampleSize: 2, P50: 160000}
	rec = doJSONReq(t, featureMux(store, false), http.MethodGet, "/api/jobs/jobs/"+jobID, "")
	if strings.Contains(rec.Body.String(), "salaryBenchmark") {
		t.Fatalf("a two-job sample is not a benchmark: %s", rec.Body.String())
	}
}
