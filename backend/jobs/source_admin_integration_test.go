package jobs

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/LinearBits/linear-job/jobs/ingest"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

// TestSourceStatsCountJobsPerSource covers the console's "where jobs come
// from" read against a real database.
func TestSourceStatsCountJobsPerSource(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)

	const (
		board = "d2000000-0000-4000-8000-0000000000a1"
		feed  = "d2000000-0000-4000-8000-0000000000b2"
		found = "d2000000-0000-4000-8000-0000000000c3"
	)
	cleanup := func() {
		for _, id := range []string{board, feed, found} {
			_, _ = db.Pool().Exec(context.Background(), `delete from linear_job.jobtrace_jobs where company_id = $1::uuid`, id)
			_, _ = db.Pool().Exec(context.Background(), `delete from linear_job.jobtrace_companies where id = $1::uuid`, id)
		}
	}
	cleanup()
	defer cleanup()

	before, err := loadSourceStats(ctx, repo)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `
insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token, poll_enabled, auto_created, discovered_from)
values ($1::uuid, 'Stats Board', 'stats-board-test', 'workday', 'stats.wd1/Careers', true, false, ''),
       ($2::uuid, 'Stats Feed', 'jobspresso-stats-feed-test', 'jobspresso', '', false, true, ''),
       ($3::uuid, 'Stats Found', 'stats-found-test', 'workday', 'found.wd1/Careers', true, false, 'jobspresso')`, board, feed, found); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `
insert into linear_job.jobtrace_jobs (company_id, external_id, title, role_category, status, hidden, first_seen_at)
values ($1::uuid, 'a', 'Backend Engineer', 'backend', 'active', false, now()),
       ($1::uuid, 'b', 'Data Engineer', 'data', 'active', false, now() - interval '3 days'),
       ($1::uuid, 'c', 'Old Engineer', 'backend', 'gone', false, now() - interval '60 days'),
       ($2::uuid, 'd', 'Remote Engineer', 'software', 'active', false, now()),
       ($3::uuid, 'e', 'Hidden Engineer', 'software', 'active', true, now())`, board, feed, found); err != nil {
		t.Fatal(err)
	}

	after, err := loadSourceStats(ctx, repo)
	if err != nil {
		t.Fatal(err)
	}
	find := func(stats sourceStatsResponse, source string) sourceYield {
		for _, s := range stats.Sources {
			if s.Source == source {
				return s
			}
		}
		return sourceYield{}
	}
	wb, wa := find(before, "workday"), find(after, "workday")
	if wa.Boards-wb.Boards != 2 || wa.PolledBoards-wb.PolledBoards != 2 || wa.DiscoveredBoards-wb.DiscoveredBoards != 1 {
		t.Fatalf("workday boards before %+v after %+v", wb, wa)
	}
	if wa.ActiveJobs-wb.ActiveJobs != 2 || wa.New24h-wb.New24h != 2 || wa.New7d-wb.New7d != 3 || wa.New30d-wb.New30d != 3 || wa.TotalJobs-wb.TotalJobs != 4 {
		t.Fatalf("workday jobs before %+v after %+v", wb, wa)
	}
	jb, ja := find(before, "jobspresso"), find(after, "jobspresso")
	if ja.ActiveJobs-jb.ActiveJobs != 1 || ja.Boards-jb.Boards != 1 || ja.PolledBoards != jb.PolledBoards {
		t.Fatalf("jobspresso before %+v after %+v", jb, ja)
	}
	if after.DiscoveredBy["jobspresso"]-before.DiscoveredBy["jobspresso"] != 1 {
		t.Fatalf("discoveredBy before %v after %v", before.DiscoveredBy, after.DiscoveredBy)
	}
	if after.Totals.ActiveJobs-before.Totals.ActiveJobs != 3 || after.Totals.LastNewAt == nil {
		t.Fatalf("totals before %+v after %+v", before.Totals, after.Totals)
	}
}

// TestSourceAdminRoutes drives the operator's source routes over HTTP: the
// yield and policy reads, policy and source writes, the one-feed poll's
// refusals, and the member 403.
func TestSourceAdminRoutes(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)
	const profileID = "f3000000-0000-4000-8000-0000000000a9"
	bg := context.Background()
	original, err := ingest.LoadSettings(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	var remotiveInterval int
	if err := db.Pool().QueryRow(ctx, `select poll_interval_minutes from linear_job.jobtrace_source_config where source = 'remotive'`).Scan(&remotiveInterval); err != nil {
		t.Fatal(err)
	}
	cleanup := func() {
		_, _ = ingest.SaveSettings(bg, db, original, "")
		_, _ = db.Pool().Exec(bg, `update linear_job.jobtrace_source_config set poll_interval_minutes = $1 where source = 'remotive'`, remotiveInterval)
		_, _ = db.Pool().Exec(bg, `delete from public.profiles where id = $1::uuid`, profileID)
	}
	cleanup()
	defer cleanup()
	if _, err := db.Pool().Exec(ctx, `insert into public.profiles (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"ADZUNA_APP_ID", "ADZUNA_APP_KEY"} {
		t.Setenv(name, "")
	}

	admin := &profile.Profile{ID: profileID, AdminRole: profile.RoleAdmin, AdminModules: map[string]string{profile.ModuleConfig: profile.GrantManage}}
	mux := http.NewServeMux()
	NewHandler(repo, fakeAuth{p: admin}, nil, nil, nil, nil).Register(mux)
	do := func(method, path, body string) *httptest.ResponseRecorder {
		res := httptest.NewRecorder()
		var reader io.Reader
		if body != "" {
			reader = strings.NewReader(body)
		}
		mux.ServeHTTP(res, httptest.NewRequest(method, path, reader))
		return res
	}

	if res := do(http.MethodGet, "/api/jobs/admin/source-stats", ""); res.Code != http.StatusOK || !strings.Contains(res.Body.String(), `"discoveredBy"`) {
		t.Fatalf("source stats = %d %s", res.Code, res.Body.String())
	}
	if res := do(http.MethodGet, "/api/jobs/admin/ingest-settings", ""); res.Code != http.StatusOK || !strings.Contains(res.Body.String(), `"allCategories"`) {
		t.Fatalf("settings = %d %s", res.Code, res.Body.String())
	}
	res := do(http.MethodPut, "/api/jobs/admin/ingest-settings", `{"market":"global","roleCategories":["data","backend","data"],"autoDiscoverBoards":false}`)
	var saved ingestSettingsResponse
	if res.Code != http.StatusOK || json.Unmarshal(res.Body.Bytes(), &saved) != nil ||
		saved.Market != "global" || len(saved.RoleCategories) != 2 || saved.RoleCategories[0] != "backend" || saved.AutoDiscoverBoards {
		t.Fatalf("save settings = %d %s", res.Code, res.Body.String())
	}
	var updatedBy string
	if err := db.Pool().QueryRow(ctx, `select coalesce(updated_by::text, '') from linear_job.jobtrace_ingest_settings`).Scan(&updatedBy); err != nil || updatedBy != profileID {
		t.Fatalf("updated_by = %q err=%v", updatedBy, err)
	}
	for body, want := range map[string]int{
		`{"market":"mars"}`:            http.StatusBadRequest,
		`{"roleCategories":[]}`:        http.StatusBadRequest,
		`{"roleCategories":["sales"]}`: http.StatusBadRequest,
		`{"unknown":true}`:             http.StatusBadRequest,
	} {
		if res := do(http.MethodPut, "/api/jobs/admin/ingest-settings", body); res.Code != want {
			t.Errorf("PUT %s = %d, want %d", body, res.Code, want)
		}
	}

	res = do(http.MethodGet, "/api/jobs/sources", "")
	var listed struct {
		Sources []map[string]any `json:"sources"`
	}
	if res.Code != http.StatusOK || json.Unmarshal(res.Body.Bytes(), &listed) != nil {
		t.Fatalf("sources = %d %s", res.Code, res.Body.String())
	}
	kinds := map[string]int{}
	for _, s := range listed.Sources {
		kinds[s["kind"].(string)]++
		if s["source"] == "adzuna" {
			if missing, _ := s["missingCredentials"].([]any); len(missing) != 2 {
				t.Errorf("adzuna missingCredentials = %v", s["missingCredentials"])
			}
		}
		if _, ok := s["pollIntervalMinutes"]; !ok {
			t.Errorf("source %v has no pollIntervalMinutes", s["source"])
		}
	}
	if kinds["ats"] != len(ingest.ATSProviders) || kinds["aggregator"] < 19 {
		t.Fatalf("listed kinds = %v", kinds)
	}

	if res := do(http.MethodPatch, "/api/jobs/sources/remotive", `{"pollIntervalMinutes":5}`); res.Code != http.StatusOK {
		t.Fatalf("patch interval = %d %s", res.Code, res.Body.String())
	}
	var interval int
	if err := db.Pool().QueryRow(ctx, `select poll_interval_minutes from linear_job.jobtrace_source_config where source = 'remotive'`).Scan(&interval); err != nil || interval != 15 {
		t.Fatalf("remotive interval = %d (want clamped to 15) err=%v", interval, err)
	}
	if res := do(http.MethodPatch, "/api/jobs/sources/arbeitnow", `{"enabled":true}`); res.Code != http.StatusOK {
		t.Fatalf("a non-US feed must be switchable now: %d %s", res.Code, res.Body.String())
	}
	var boardID string
	if err := db.Pool().QueryRow(ctx, `insert into linear_job.jobtrace_companies (name, slug, ats_provider, board_token)
values ('Partial Edit Test', 'partial-edit-test', 'workday', 'acme.wd1/Careers') returning id::text`).Scan(&boardID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_companies where id = $1::uuid`, boardID)
	}()
	if _, err := db.Pool().Exec(ctx, `update linear_job.jobtrace_companies
set last_poll_status = 'error', last_error = 'HTTP 403', consecutive_failures = 2,
    last_polled_at = now(), last_attempted_at = now(), http_etag = 'old-etag',
    http_last_modified = 'old-modified', last_unchanged_at = now(), last_updated_jobs_count = 7
where id = $1::uuid`, boardID); err != nil {
		t.Fatal(err)
	}
	res = do(http.MethodGet, "/api/jobs/companies", "")
	var companyRows []companyResponse
	if res.Code != http.StatusOK || json.Unmarshal(res.Body.Bytes(), &companyRows) != nil {
		t.Fatalf("companies = %d %s", res.Code, res.Body.String())
	}
	var foundFailedBoard bool
	for _, c := range companyRows {
		if c.ID == boardID {
			foundFailedBoard = true
			if c.LastPollStatus != "error" || c.LastError != "HTTP 403" || c.ConsecutiveFailures != 2 {
				t.Fatalf("company poll status = %q, error = %q, failures = %d", c.LastPollStatus, c.LastError, c.ConsecutiveFailures)
			}
		}
	}
	if !foundFailedBoard {
		t.Fatal("failed board missing from company list")
	}
	if res := do(http.MethodPatch, "/api/jobs/companies/"+boardID, `{"name":"Renamed Board"}`); res.Code != http.StatusOK {
		t.Fatalf("rename company = %d %s", res.Code, res.Body.String())
	}
	var preservedStatus string
	if err := db.Pool().QueryRow(ctx, `select coalesce(last_poll_status, '') from linear_job.jobtrace_companies where id = $1::uuid`, boardID).Scan(&preservedStatus); err != nil || preservedStatus != "error" {
		t.Fatalf("rename poll status = %q err=%v", preservedStatus, err)
	}
	for body, want := range map[string]int{
		`{"boardToken":"acme"}`:              http.StatusBadRequest, // not a Workday site
		`{"atsProvider":"greenhouse"}`:       http.StatusBadRequest, // the stored Workday token is not a Greenhouse board
		`{"boardToken":"acme.wd5/External"}`: http.StatusOK,
	} {
		if res := do(http.MethodPatch, "/api/jobs/companies/"+boardID, body); res.Code != want {
			t.Errorf("PATCH company %s = %d, want %d (%s)", body, res.Code, want, res.Body.String())
		}
	}
	var status, lastError, etag, lastModified string
	var failures, updatedJobs int
	var hasPoll, hasAttempt, hasUnchanged bool
	if err := db.Pool().QueryRow(ctx, `select coalesce(last_poll_status, ''), coalesce(last_error, ''), consecutive_failures,
    last_polled_at is not null, last_attempted_at is not null, http_etag, http_last_modified,
    last_unchanged_at is not null, last_updated_jobs_count
from linear_job.jobtrace_companies where id = $1::uuid`, boardID).Scan(
		&status, &lastError, &failures, &hasPoll, &hasAttempt, &etag, &lastModified, &hasUnchanged, &updatedJobs,
	); err != nil {
		t.Fatal(err)
	}
	if status != "" || lastError != "" || failures != 0 || hasPoll || hasAttempt || etag != "" || lastModified != "" || hasUnchanged || updatedJobs != 0 {
		t.Fatalf("repointed board retained poll state: status=%q error=%q failures=%d poll=%t attempt=%t etag=%q modified=%q unchanged=%t updated=%d",
			status, lastError, failures, hasPoll, hasAttempt, etag, lastModified, hasUnchanged, updatedJobs)
	}
	if res := do(http.MethodPost, "/api/jobs/sources/greenhouse/poll", ""); res.Code != http.StatusBadRequest {
		t.Fatalf("polling an ATS provider as a feed = %d, want 400", res.Code)
	}
	if res := do(http.MethodPost, "/api/jobs/sources/adzuna/poll", ""); res.Code != http.StatusConflict || !strings.Contains(res.Body.String(), "ADZUNA_APP_ID") {
		t.Fatalf("polling a keyless adzuna = %d %s", res.Code, res.Body.String())
	}

	member := &profile.Profile{ID: profileID}
	mux = http.NewServeMux()
	NewHandler(repo, fakeAuth{p: member}, nil, nil, nil, nil).Register(mux)
	for _, route := range [][2]string{
		{http.MethodGet, "/api/jobs/companies"},
		{http.MethodGet, "/api/jobs/admin/source-stats"},
		{http.MethodGet, "/api/jobs/admin/ingest-settings"},
		{http.MethodPut, "/api/jobs/admin/ingest-settings"},
		{http.MethodPost, "/api/jobs/sources/remotive/poll"},
	} {
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(route[0], route[1], strings.NewReader(`{}`)))
		if res.Code != http.StatusForbidden {
			t.Errorf("member %s %s = %d, want 403", route[0], route[1], res.Code)
		}
	}
}

func TestCompanyListRetainsPausedBoardCoverage(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	var id string
	if err := db.Pool().QueryRow(ctx, `insert into linear_job.jobtrace_companies(name,slug,ats_provider,board_token,poll_enabled,last_listing_complete,last_poll_status) values('Paused coverage','paused-coverage-fixture','career_jsonld','https://agency.example/',false,false,'ok') returning id::text`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	defer db.Pool().Exec(ctx, `delete from linear_job.jobtrace_companies where id=$1::uuid`, id)
	rows, err := NewRepository(db).ListCompanies(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range rows {
		if row.ID != id {
			continue
		}
		result := toCompanyResponse(row)
		if result.LastListingComplete == nil || *result.LastListingComplete || result.LastPollStatus != "ok" {
			t.Fatalf("paused board coverage lost: %+v", result)
		}
		return
	}
	t.Fatal("paused board missing")
}
