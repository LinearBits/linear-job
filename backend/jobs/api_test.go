package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/LinearBits/linear-job/jobs/ingest"
)

const testResumeID = "33333333-3333-3333-3333-333333333333"

type filterCaptureStore struct {
	Store
	filter JobFilter

	matchCount     int
	countResumeID  string
	countMinScore  int
	countCallCount int

	scoreRowCount    int
	topMatches       []ResumeJobMatch
	listMatchesCalls int
	listMatchCountry string

	suggestions      []SearchSuggestion
	suggestQ         string
	suggestLimit     int
	suggestCallCount int
	appStatus        string
	appSearch        string
	appLimit         int
	appOffset        int
	appCalls         int
	byJobIDs         []string
	byJobCalls       int
}

func (s *filterCaptureStore) ListApplicationsByJobIDs(_ context.Context, _ string, jobIDs []string) ([]Application, error) {
	s.byJobIDs = jobIDs
	s.byJobCalls++
	return []Application{{ID: "app-old", JobID: jobIDs[0], Status: "applied"}}, nil
}

func (s *filterCaptureStore) ListJobs(_ context.Context, filter JobFilter) (JobsPage, error) {
	s.filter = filter
	return JobsPage{Jobs: []JobSummary{}, Limit: int(filter.Limit)}, nil
}

func (s *filterCaptureStore) SuggestSearch(_ context.Context, q string, limit int) ([]SearchSuggestion, error) {
	s.suggestQ = q
	s.suggestLimit = limit
	s.suggestCallCount++
	return s.suggestions, nil
}

func (s *filterCaptureStore) CountMatchesAtOrAbove(_ context.Context, resumeID string, minScore int) (int, error) {
	s.countResumeID = resumeID
	s.countMinScore = minScore
	s.countCallCount++
	return s.matchCount, nil
}

func (s *filterCaptureStore) CountMatchScoresForResume(_ context.Context, _ string) (int, error) {
	return s.scoreRowCount, nil
}

func (s *filterCaptureStore) ListApplications(_ context.Context, _ string, limit, offset int, status, search string) (ApplicationsPage, error) {
	s.appLimit = limit
	s.appOffset = offset
	s.appStatus = status
	s.appSearch = search
	s.appCalls++
	return ApplicationsPage{Applications: []Application{}, Total: 2, Limit: limit, Offset: offset}, nil
}

func (s *filterCaptureStore) ApplicationStats(_ context.Context, _ string) (ApplicationCounts, error) {
	return ApplicationCounts{Total: 5, Interviewing: 2}, nil
}

func (s *filterCaptureStore) ListTopMatchesForResume(_ context.Context, _, country string, _, _ int) ([]ResumeJobMatch, error) {
	s.listMatchesCalls++
	s.listMatchCountry = country
	return s.topMatches, nil
}

// ownedResumeSource resolves exactly one résumé as owned by the caller; every
// other id looks like someone else's.
type ownedResumeSource struct {
	ResumeSource
	id string
}

func (s ownedResumeSource) ResumeMappingForOwner(_ context.Context, resumeID, _ string) (json.RawMessage, bool, error) {
	if resumeID != s.id {
		return nil, false, nil
	}
	return json.RawMessage(`{}`), true, nil
}

func listJobsHandler(store Store) *http.ServeMux {
	h := newTestHandler(store, fakeAuth{p: proProfile()}, ownedResumeSource{id: testResumeID}, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	return mux
}

func TestRegister(t *testing.T) {
	mux := http.NewServeMux()
	// This ensures the Handler struct implements the Register method and doesn't panic
	h := &Handler{}
	h.Register(mux)
}

func TestHandleListApplicationsFiltersByStatus(t *testing.T) {
	store := &filterCaptureStore{}
	mux := listJobsHandler(store)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet,
		"/api/jobs/applications?status=interviewing&limit=8&offset=2&q=older%20role", nil))
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d", res.Code, http.StatusOK)
	}
	if store.appStatus != "interviewing" || store.appSearch != "older role" || store.appLimit != 8 || store.appOffset != 2 {
		t.Fatalf("application filter = status %q, search %q, limit %d, offset %d", store.appStatus, store.appSearch, store.appLimit, store.appOffset)
	}
	var body applicationsResponse
	if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.Total != 2 || body.Counts.Total != 5 {
		t.Fatalf("filtered total = %d, pipeline total = %d", body.Total, body.Counts.Total)
	}

	res = httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet,
		"/api/jobs/applications?status=not-a-stage", nil))
	if res.Code != http.StatusBadRequest || store.appCalls != 1 {
		t.Fatalf("invalid filter status = %d, store calls = %d", res.Code, store.appCalls)
	}
}

func TestHandleListApplicationsLooksUpByJobIDs(t *testing.T) {
	store := &filterCaptureStore{}
	mux := listJobsHandler(store)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet,
		"/api/jobs/applications?jobIds=job-a,%20job-b,job-a,", nil))
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d", res.Code, http.StatusOK)
	}
	if store.appCalls != 0 || store.byJobCalls != 1 {
		t.Fatalf("paged list calls = %d, by-job calls = %d", store.appCalls, store.byJobCalls)
	}
	if !reflect.DeepEqual(store.byJobIDs, []string{"job-a", "job-b"}) {
		t.Fatalf("job ids = %v, want deduped [job-a job-b]", store.byJobIDs)
	}
	var body applicationsResponse
	if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if len(body.Applications) != 1 || body.Applications[0].ID != "app-old" || body.Total != 1 {
		t.Fatalf("applications = %+v, total = %d", body.Applications, body.Total)
	}
	if body.Counts.Total != 5 {
		t.Fatalf("pipeline total = %d, want 5", body.Counts.Total)
	}

	ids := make([]string, matchJobIDsCap+1)
	for i := range ids {
		ids[i] = "job-" + strconv.Itoa(i)
	}
	res = httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet,
		"/api/jobs/applications?jobIds="+strings.Join(ids, ","), nil))
	if res.Code != http.StatusBadRequest || store.byJobCalls != 1 {
		t.Fatalf("oversized lookup: status = %d, by-job calls = %d", res.Code, store.byJobCalls)
	}
}

func TestHandleListApplicationsSearchUsesCharacterLimit(t *testing.T) {
	store := &filterCaptureStore{}
	mux := listJobsHandler(store)
	search := strings.Repeat("é", 80)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet,
		"/api/jobs/applications?q="+url.QueryEscape(search), nil))
	if res.Code != http.StatusOK || store.appSearch != search || store.appCalls != 1 {
		t.Fatalf("valid accented search: status = %d, search = %q, store calls = %d", res.Code, store.appSearch, store.appCalls)
	}

	res = httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet,
		"/api/jobs/applications?q="+strings.Repeat("a", 121), nil))
	if res.Code != http.StatusBadRequest || store.appCalls != 1 {
		t.Fatalf("overlong search: status = %d, store calls = %d", res.Code, store.appCalls)
	}
}

type historyCaptureStore struct {
	Store
	aiApplyStore
	runs             []AIApplyRun
	active           []AIApplyRun
	beforeAt         *time.Time
	beforeID         string
	limit            int
	calls            int
	activeLimit      int
	activeCalls      int
	search           AIApplyRunSearch
	searchCalls      int
	openApplications []AIApplyOpenApplication
	openProfileID    string

	clock        time.Time
	activeTotal  int
	changes      []AIApplyRun
	changesSince time.Time
	changesLimit int
	changesCalls int
}

func (s *historyCaptureStore) AIApplyActiveCursor(context.Context, string) (time.Time, int, error) {
	return s.clock, s.activeTotal, nil
}

func (s *historyCaptureStore) ListAIApplyActiveChanges(_ context.Context, _ string, since time.Time, limit int) ([]AIApplyRun, error) {
	s.changesSince, s.changesLimit = since, limit
	s.changesCalls++
	return s.changes, nil
}

func (s *historyCaptureStore) ReleaseExpiredAIApplyRuns(context.Context, string) error { return nil }

func (s *historyCaptureStore) ListAIApplyActiveRuns(_ context.Context, _ string, limit int) ([]AIApplyRun, error) {
	s.activeLimit = limit
	s.activeCalls++
	return s.active, nil
}

func (s *historyCaptureStore) ListOpenAIApplyApplications(_ context.Context, profileID string) ([]AIApplyOpenApplication, error) {
	s.openProfileID = profileID
	return s.openApplications, nil
}

func (s *historyCaptureStore) ListAIApplyHistory(_ context.Context, _ string, beforeAt *time.Time, beforeID string, limit int) ([]AIApplyRun, error) {
	s.beforeAt, s.beforeID, s.limit = beforeAt, beforeID, limit
	s.calls++
	return s.runs, nil
}

func (s *historyCaptureStore) SearchAIApplyRuns(_ context.Context, _ string, search AIApplyRunSearch) ([]AIApplyRun, error) {
	s.search = search
	s.searchCalls++
	return s.runs, nil
}

func TestHandleAIApplyHistoryPagesAndValidatesCursor(t *testing.T) {
	store := &historyCaptureStore{runs: make([]AIApplyRun, 51)}
	mux := listJobsHandler(store)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/ai-apply/history", nil))
	var page struct {
		Runs    []AIApplyRun `json:"runs"`
		HasMore bool         `json:"hasMore"`
	}
	if res.Code != http.StatusOK || json.Unmarshal(res.Body.Bytes(), &page) != nil || len(page.Runs) != 50 || !page.HasMore || store.limit != 51 {
		t.Fatalf("history page: status %d, returned %d, more %t, query limit %d", res.Code, len(page.Runs), page.HasMore, store.limit)
	}
	for _, raw := range []string{"?beforeAt=bad&beforeId=bad", "?beforeId=33333333-3333-3333-3333-333333333333"} {
		res = httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/ai-apply/history"+raw, nil))
		if res.Code != http.StatusBadRequest || store.calls != 1 {
			t.Fatalf("invalid cursor %q: status %d, store calls %d", raw, res.Code, store.calls)
		}
	}
	cursor := "2026-11-11T12:00:00Z"
	id := "33333333-3333-3333-3333-333333333333"
	res = httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet,
		"/api/jobs/ai-apply/history?beforeAt="+url.QueryEscape(cursor)+"&beforeId="+id, nil))
	if res.Code != http.StatusOK || store.calls != 2 || store.beforeAt == nil || store.beforeAt.Format(time.RFC3339Nano) != cursor || store.beforeID != id {
		t.Fatalf("valid cursor: status %d, store calls %d, time %v, id %q", res.Code, store.calls, store.beforeAt, store.beforeID)
	}
}

func TestHandleAIApplySearchPagesAndValidatesFilters(t *testing.T) {
	store := &historyCaptureStore{runs: make([]AIApplyRun, 51)}
	mux := listJobsHandler(store)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet,
		"/api/jobs/ai-apply/search?q=Cloud%20%25&status=submitted&origin=auto", nil))
	var page struct {
		Runs    []AIApplyRun `json:"runs"`
		HasMore bool         `json:"hasMore"`
	}
	if res.Code != http.StatusOK || json.Unmarshal(res.Body.Bytes(), &page) != nil || len(page.Runs) != 50 || !page.HasMore {
		t.Fatalf("search page: status %d, returned %d, more %t", res.Code, len(page.Runs), page.HasMore)
	}
	if store.search.Query != "Cloud %" || store.search.Status != aiRunSubmitted || store.search.Origin != "auto" || store.search.Limit != 51 {
		t.Fatalf("search filter = %+v", store.search)
	}
	for _, raw := range []string{"?status=unknown", "?origin=unknown", "?order=wrong", "?cursorAt=bad&cursorId=bad", "?q=ab", "?q=" + strings.Repeat("x", 121)} {
		res = httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/ai-apply/search"+raw, nil))
		if res.Code != http.StatusBadRequest || store.searchCalls != 1 {
			t.Fatalf("invalid search %q: status %d, store calls %d", raw, res.Code, store.searchCalls)
		}
	}
}

func TestHandleAIApplyActiveLoadsBeyondLiveWindow(t *testing.T) {
	store := &historyCaptureStore{active: []AIApplyRun{{ID: "run-one"}}}
	mux := listJobsHandler(store)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/ai-apply/active?limit=150", nil))
	var page struct {
		Runs []AIApplyRun `json:"runs"`
	}
	if res.Code != http.StatusOK || json.Unmarshal(res.Body.Bytes(), &page) != nil || len(page.Runs) != 1 || store.activeLimit != 150 {
		t.Fatalf("active page: status %d, returned %d, limit %d", res.Code, len(page.Runs), store.activeLimit)
	}
	for _, raw := range []string{"", "?limit=5001", "?limit=bad"} {
		res = httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/ai-apply/active"+raw, nil))
		if res.Code != http.StatusBadRequest || store.activeCalls != 1 {
			t.Fatalf("invalid active limit %q: status %d, store calls %d", raw, res.Code, store.activeCalls)
		}
	}
}

func TestHandleAIApplyActiveReturnsServerCursorAndIncrementalChanges(t *testing.T) {
	clock := time.Date(2026, 11, 12, 9, 0, 0, 0, time.UTC)
	store := &historyCaptureStore{
		clock:       clock,
		activeTotal: 3,
		active:      []AIApplyRun{{ID: "run-one", Status: "queued"}},
		changes:     []AIApplyRun{{ID: "run-two", Status: "running"}, {ID: "run-one", Status: "submitted"}},
	}
	mux := listJobsHandler(store)
	type activePage struct {
		Runs        []AIApplyRun `json:"runs"`
		Cursor      string       `json:"cursor"`
		ActiveTotal int          `json:"activeTotal"`
		Incremental bool         `json:"incremental"`
	}

	// A full read hands out the database clock as the next cursor.
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/ai-apply/active?limit=150", nil))
	var full activePage
	if res.Code != http.StatusOK || json.Unmarshal(res.Body.Bytes(), &full) != nil {
		t.Fatalf("full read: status %d body %s", res.Code, res.Body.String())
	}
	if full.Cursor != clock.Format(time.RFC3339Nano) || full.Incremental || full.ActiveTotal != 3 ||
		len(full.Runs) != 1 || store.changesCalls != 0 {
		t.Fatalf("full read = %+v, change reads %d", full, store.changesCalls)
	}

	// An incremental read returns only changes, re-covering a minute before the cursor.
	since := clock.Add(-45 * time.Second)
	res = httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet,
		"/api/jobs/ai-apply/active?limit=150&updatedSince="+url.QueryEscape(since.Format(time.RFC3339Nano)), nil))
	var delta activePage
	if res.Code != http.StatusOK || json.Unmarshal(res.Body.Bytes(), &delta) != nil {
		t.Fatalf("incremental read: status %d body %s", res.Code, res.Body.String())
	}
	if !delta.Incremental || len(delta.Runs) != 2 || delta.Cursor != full.Cursor || store.activeCalls != 1 {
		t.Fatalf("incremental read = %+v, full reads %d", delta, store.activeCalls)
	}
	if !store.changesSince.Equal(since.Add(-aiApplyActiveCursorOverlap)) || store.changesLimit != aiApplyActivePageMax+1 {
		t.Fatalf("change window since %v limit %d", store.changesSince, store.changesLimit)
	}

	// Cursors the server did not just issue are refused so the client reloads.
	for name, raw := range map[string]string{
		"malformed": "yesterday",
		"too old":   clock.Add(-2 * time.Hour).Format(time.RFC3339Nano),
		"future":    clock.Add(10 * time.Minute).Format(time.RFC3339Nano),
	} {
		res = httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet,
			"/api/jobs/ai-apply/active?limit=150&updatedSince="+url.QueryEscape(raw), nil))
		if res.Code != http.StatusBadRequest || store.changesCalls != 1 {
			t.Fatalf("%s cursor: status %d, change reads %d", name, res.Code, store.changesCalls)
		}
	}

	// More changes than a full page asks the client to reload instead.
	store.changes = make([]AIApplyRun, aiApplyActivePageMax+1)
	res = httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet,
		"/api/jobs/ai-apply/active?limit=150&updatedSince="+url.QueryEscape(since.Format(time.RFC3339Nano)), nil))
	if res.Code != http.StatusConflict {
		t.Fatalf("oversized change set: status %d", res.Code)
	}
}

func TestHandleAIApplyOpenApplicationsReturnsOnlyIDs(t *testing.T) {
	store := &historyCaptureStore{openApplications: []AIApplyOpenApplication{{
		ApplicationID: "application-one", RunID: "run-one",
	}}}
	mux := listJobsHandler(store)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/ai-apply/active-applications", nil))
	var page struct {
		Applications []AIApplyOpenApplication `json:"applications"`
	}
	if res.Code != http.StatusOK || json.Unmarshal(res.Body.Bytes(), &page) != nil || len(page.Applications) != 1 || store.openProfileID == "" {
		t.Fatalf("active application IDs: status %d, items %d, profile %q", res.Code, len(page.Applications), store.openProfileID)
	}
	if res.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("active application IDs must not be cached")
	}
}

func TestHandleListJobsParsesCatalogFilters(t *testing.T) {
	store := &filterCaptureStore{}
	mux := listJobsHandler(store)

	req := httptest.NewRequest(http.MethodGet,
		"/api/jobs/jobs?q=platform&country=Germany&remote=true&source=ashby&location=Berlin&department=Engineering&changedWithinDays=7&ghostRisk=fresh&sort=ghost&limit=60&offset=120",
		nil,
	)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, req)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d", res.Code, http.StatusOK)
	}

	want := JobFilter{
		Q:                 "platform",
		Country:           "Germany",
		Remote:            "true",
		Source:            "ashby",
		Location:          "Berlin",
		Department:        "Engineering",
		ChangedWithinDays: 7,
		GhostRisk:         "fresh",
		Sort:              "ghost",
		// listJobsHandler's viewer is signed in, so their mutes apply.
		MutedBy: testProfileID,
		Limit:   60,
		Offset:  120,
	}
	if !reflect.DeepEqual(store.filter, want) {
		t.Fatalf("filter = %+v, want %+v", store.filter, want)
	}
}

func TestHandleListJobsParsesEmployerCatalogFilters(t *testing.T) {
	store := &filterCaptureStore{}
	req := httptest.NewRequest(http.MethodGet,
		"/api/jobs/jobs?workMode=hybrid&employmentType=full_time&seniority=senior"+
			"&salaryMin=120000&salaryMax=220000&salaryCurrency=USD&sponsorship=true"+
			"&benefits=Health%20Insurance,401K&industry=Software&companySize=51-200"+
			"&applicationChannel=internal&postedWithinDays=14"+
			"&excludeCompanies=Acme,example-co&excludeSkills=PHP,Ruby",
		nil,
	)
	res := httptest.NewRecorder()
	listJobsHandler(store).ServeHTTP(res, req)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d", res.Code, http.StatusOK)
	}
	got := store.filter
	if got.WorkMode != "hybrid" || got.EmploymentType != "full_time" ||
		got.Seniority != "senior" || got.SalaryMin != 120000 || got.SalaryMax != 220000 ||
		got.SalaryCurrency != "USD" || got.Sponsorship != "true" ||
		got.Industry != "Software" || got.CompanySize != "51-200" ||
		got.ApplicationChannel != "internal" || got.PostedWithinDays != 14 {
		t.Fatalf("filter = %+v", got)
	}
	if !reflect.DeepEqual(got.Benefits, []string{"health insurance", "401k"}) {
		t.Fatalf("benefits = %v", got.Benefits)
	}
	if !reflect.DeepEqual(got.ExcludedCompanies, []string{"acme", "example-co"}) {
		t.Fatalf("excluded companies = %v", got.ExcludedCompanies)
	}
	if !reflect.DeepEqual(got.ExcludedSkills, []string{"php", "ruby"}) {
		t.Fatalf("excluded skills = %v", got.ExcludedSkills)
	}
}

func TestHandleListJobsAcceptsRelevanceAndSalarySorts(t *testing.T) {
	for _, sort := range []string{"relevance", "salary"} {
		t.Run(sort, func(t *testing.T) {
			store := &filterCaptureStore{}
			req := httptest.NewRequest(http.MethodGet, "/api/jobs/jobs?q=engineer&sort="+sort, nil)
			res := httptest.NewRecorder()
			listJobsHandler(store).ServeHTTP(res, req)
			if res.Code != http.StatusOK {
				t.Fatalf("status = %d, want %d", res.Code, http.StatusOK)
			}
			if store.filter.Sort != sort {
				t.Fatalf("sort = %q, want %q", store.filter.Sort, sort)
			}
		})
	}
}

// The résumé and floor reaching the store is the whole capability: the params
// they populate are optional struct fields, so omitting them filters nothing
// and still compiles, runs, and returns 200.
func TestHandleListJobsThreadsResumeAndMatchFloor(t *testing.T) {
	store := &filterCaptureStore{}
	req := httptest.NewRequest(http.MethodGet,
		"/api/jobs/jobs?resumeId="+testResumeID+"&matchFloor=70&sort=match", nil)
	res := httptest.NewRecorder()
	listJobsHandler(store).ServeHTTP(res, req)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d", res.Code, http.StatusOK)
	}
	if store.filter.ResumeID != testResumeID {
		t.Errorf("filter.ResumeID = %q, want %q", store.filter.ResumeID, testResumeID)
	}
	if store.filter.MatchFloor != 70 {
		t.Errorf("filter.MatchFloor = %d, want 70", store.filter.MatchFloor)
	}
	if store.filter.Sort != "match" {
		t.Errorf("filter.Sort = %q, want %q", store.filter.Sort, "match")
	}
}

// No résumé means nothing is scored, so a floor would empty the board rather
// than filter it. That must be a clear 400, never a silently blank page.
func TestHandleListJobsRejectsMatchFloorWithoutResume(t *testing.T) {
	store := &filterCaptureStore{}
	req := httptest.NewRequest(http.MethodGet, "/api/jobs/jobs?matchFloor=70", nil)
	res := httptest.NewRecorder()
	listJobsHandler(store).ServeHTTP(res, req)
	if res.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", res.Code, http.StatusBadRequest)
	}
}

// A match score is derived from résumé text, and the browse endpoint is
// otherwise unauthenticated — an unowned résumé must not decorate the board.
func TestHandleListJobsRejectsUnownedResume(t *testing.T) {
	store := &filterCaptureStore{}
	req := httptest.NewRequest(http.MethodGet,
		"/api/jobs/jobs?resumeId=44444444-4444-4444-4444-444444444444", nil)
	res := httptest.NewRecorder()
	listJobsHandler(store).ServeHTTP(res, req)
	if res.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want %d", res.Code, http.StatusNotFound)
	}
	if store.filter.ResumeID != "" {
		t.Errorf("unowned résumé reached the store: %q", store.filter.ResumeID)
	}
}

func TestHandleSuggestSearchReturnsCatalogRows(t *testing.T) {
	store := &filterCaptureStore{suggestions: []SearchSuggestion{
		{Kind: "company", Label: "Stripe", CompanySlug: "stripe"},
		{Kind: "title", Label: "Staff Engineer"},
	}}
	req := httptest.NewRequest(http.MethodGet, "/api/jobs/suggest?q=st%20&limit=5", nil)
	res := httptest.NewRecorder()
	listJobsHandler(store).ServeHTTP(res, req)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d: %s", res.Code, http.StatusOK, res.Body)
	}
	var got SearchSuggestions
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if !reflect.DeepEqual(got.Suggestions, store.suggestions) {
		t.Fatalf("suggestions = %+v, want %+v", got.Suggestions, store.suggestions)
	}
	if store.suggestQ != "st" {
		t.Errorf("q = %q, want %q", store.suggestQ, "st")
	}
	if store.suggestLimit != 5 {
		t.Errorf("limit = %d, want 5", store.suggestLimit)
	}
}

// The client fires on every keystroke, so a query too short to be selective
// must come back as an empty list without touching the catalog.
func TestHandleSuggestSearchSkipsShortQueries(t *testing.T) {
	store := &filterCaptureStore{}
	req := httptest.NewRequest(http.MethodGet, "/api/jobs/suggest?q=s", nil)
	res := httptest.NewRecorder()
	listJobsHandler(store).ServeHTTP(res, req)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d", res.Code, http.StatusOK)
	}
	var got SearchSuggestions
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if len(got.Suggestions) != 0 {
		t.Errorf("suggestions = %+v, want empty", got.Suggestions)
	}
	if store.suggestCallCount != 0 {
		t.Errorf("queried the catalog %d times for a 1-char query", store.suggestCallCount)
	}
}

func TestHandleSuggestSearchClampsLimit(t *testing.T) {
	for _, tc := range []struct {
		name, raw string
		want      int
	}{
		{"absent", "", defaultSuggestLimit},
		{"over max", "&limit=500", defaultSuggestLimit},
		{"zero", "&limit=0", defaultSuggestLimit},
		{"garbage", "&limit=abc", defaultSuggestLimit},
		{"at max", "&limit=12", maxSuggestLimit},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := &filterCaptureStore{}
			req := httptest.NewRequest(http.MethodGet, "/api/jobs/suggest?q=engineer"+tc.raw, nil)
			res := httptest.NewRecorder()
			listJobsHandler(store).ServeHTTP(res, req)
			if res.Code != http.StatusOK {
				t.Fatalf("status = %d, want %d", res.Code, http.StatusOK)
			}
			if store.suggestLimit != tc.want {
				t.Fatalf("limit = %d, want %d", store.suggestLimit, tc.want)
			}
		})
	}
}

func TestHandleMatchCountServesBoardWideCount(t *testing.T) {
	store := &filterCaptureStore{matchCount: 258}
	req := httptest.NewRequest(http.MethodGet,
		"/api/jobs/match-count?resumeId="+testResumeID+"&minScore=70", nil)
	res := httptest.NewRecorder()
	listJobsHandler(store).ServeHTTP(res, req)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d: %s", res.Code, http.StatusOK, res.Body)
	}
	var got MatchCount
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode: %v", err)
	}
	want := MatchCount{ResumeID: testResumeID, MinScore: 70, Count: 258}
	if got != want {
		t.Fatalf("body = %+v, want %+v", got, want)
	}
	if store.countResumeID != testResumeID || store.countMinScore != 70 {
		t.Errorf("store got (%q, %d), want (%q, 70)", store.countResumeID, store.countMinScore, testResumeID)
	}
}

func TestHandleMatchCountDefaultsFloorAndGuardsOwnership(t *testing.T) {
	t.Run("default floor", func(t *testing.T) {
		store := &filterCaptureStore{}
		req := httptest.NewRequest(http.MethodGet, "/api/jobs/match-count?resumeId="+testResumeID, nil)
		res := httptest.NewRecorder()
		listJobsHandler(store).ServeHTTP(res, req)
		if res.Code != http.StatusOK {
			t.Fatalf("status = %d, want %d", res.Code, http.StatusOK)
		}
		if store.countMinScore != defaultMatchFloor {
			t.Errorf("minScore = %d, want %d", store.countMinScore, defaultMatchFloor)
		}
	})
	t.Run("unowned resume", func(t *testing.T) {
		store := &filterCaptureStore{}
		req := httptest.NewRequest(http.MethodGet,
			"/api/jobs/match-count?resumeId=44444444-4444-4444-4444-444444444444", nil)
		res := httptest.NewRecorder()
		listJobsHandler(store).ServeHTTP(res, req)
		if res.Code != http.StatusNotFound {
			t.Fatalf("status = %d, want %d", res.Code, http.StatusNotFound)
		}
		if store.countCallCount != 0 {
			t.Errorf("counted %d times for an unowned résumé, want 0", store.countCallCount)
		}
	})
}

func TestHandleListMatchesPendingWhenNoScores(t *testing.T) {
	store := &filterCaptureStore{scoreRowCount: 0}
	req := httptest.NewRequest(http.MethodGet, "/api/jobs/matches?resumeId="+testResumeID, nil)
	res := httptest.NewRecorder()
	listJobsHandler(store).ServeHTTP(res, req)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d: %s", res.Code, http.StatusOK, res.Body)
	}
	var got ResumeMatchesPage
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if got.Scoring != "pending" || got.ResumeID != testResumeID || len(got.Matches) != 0 {
		t.Fatalf("body = %+v", got)
	}
	if store.listMatchesCalls != 0 {
		t.Fatalf("listed matches while pending: %d", store.listMatchesCalls)
	}
}

func TestHandleListMatchesReadyOrdered(t *testing.T) {
	store := &filterCaptureStore{
		scoreRowCount: 2,
		topMatches: []ResumeJobMatch{
			{
				Job:   JobSummary{ID: "11111111-1111-1111-1111-111111111111", Title: "Go Eng"},
				Match: MatchResult{Score: 82, VectorScore: 70, MatchedSkills: []string{"go"}},
			},
		},
	}
	req := httptest.NewRequest(http.MethodGet,
		"/api/jobs/matches?resumeId="+testResumeID+"&limit=20&minScore=0&country=United%20States", nil)
	res := httptest.NewRecorder()
	listJobsHandler(store).ServeHTTP(res, req)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d: %s", res.Code, http.StatusOK, res.Body)
	}
	var got ResumeMatchesPage
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if got.Scoring != "ready" || len(got.Matches) != 1 || got.Matches[0].Match.Score != 82 {
		t.Fatalf("body = %+v", got)
	}
	if store.listMatchesCalls != 1 {
		t.Fatalf("listMatchesCalls = %d", store.listMatchesCalls)
	}
	if store.listMatchCountry != "United States" {
		t.Fatalf("country = %q, want United States", store.listMatchCountry)
	}
}

func TestHandleListMatchesRejectsUnownedResume(t *testing.T) {
	store := &filterCaptureStore{scoreRowCount: 5}
	req := httptest.NewRequest(http.MethodGet,
		"/api/jobs/matches?resumeId=44444444-4444-4444-4444-444444444444", nil)
	res := httptest.NewRecorder()
	listJobsHandler(store).ServeHTTP(res, req)
	if res.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want %d", res.Code, http.StatusNotFound)
	}
	if store.listMatchesCalls != 0 {
		t.Fatalf("unowned résumé reached list: %d", store.listMatchesCalls)
	}
}

// An operator's poll that could not take its slot or lock is a failure to
// report, not "already polling", which only a held board lock means.
func TestLogCompanyPollNamesTheOutcome(t *testing.T) {
	var buf bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&buf, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	for _, tc := range []struct {
		err  error
		want string
	}{
		{ingest.ErrCompanyPollBusy, "level=INFO msg=\"jobs: company repoll skipped; the board is already polling\""},
		{fmt.Errorf("wait for a company poll slot: %w", context.DeadlineExceeded), "level=WARN msg=\"jobs: company repoll failed\""},
		{nil, ""},
	} {
		buf.Reset()
		logCompanyPoll("company repoll", "company-1", tc.err)
		if got := buf.String(); (tc.want == "" && got != "") || !strings.Contains(got, tc.want) {
			t.Fatalf("logCompanyPoll(%v) logged %q, want %q", tc.err, got, tc.want)
		}
	}
}

type changedApplicationsStore struct {
	*filterCaptureStore
	owner string
	ids   []string
}

func (s *changedApplicationsStore) ListApplicationsByIDs(_ context.Context, owner string, ids []string) ([]Application, error) {
	s.owner, s.ids = owner, ids
	return []Application{{ID: ids[0], Status: "applied"}}, nil
}

func TestHandleChangedApplications(t *testing.T) {
	store := &changedApplicationsStore{filterCaptureStore: &filterCaptureStore{}}
	mux := listJobsHandler(store)
	read := func(ids string) *httptest.ResponseRecorder {
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/applications?applicationIds="+ids, nil))
		return res
	}
	const first = "11111111-1111-4111-8111-111111111111"
	const other = "22222222-2222-4222-8222-222222222222"
	res := read(first + "," + first + "," + other)
	if res.Code != 200 || store.owner != proProfile().ID || !reflect.DeepEqual(store.ids, []string{first, other}) {
		t.Fatalf("unexpected request: %d owner=%q ids=%v", res.Code, store.owner, store.ids)
	}
	var body struct {
		ByID map[string]*Application `json:"byId"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil || len(body.ByID) != 2 || body.ByID[first] == nil || body.ByID[first].Status != "applied" || body.ByID[other] != nil {
		t.Fatalf("unexpected response: %s", res.Body)
	}
	ids := make([]string, maxLimit+1)
	for i := range ids {
		ids[i] = fmt.Sprintf("11111111-1111-4111-8111-%012d", i)
	}
	for _, invalid := range []string{"", "bad", strings.Join(ids, ",")} {
		if rec := read(invalid); rec.Code != http.StatusBadRequest {
			t.Fatalf("invalid batch status %d", rec.Code)
		}
	}
}
