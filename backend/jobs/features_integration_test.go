package jobs

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestNewJobsFeaturesDatabaseIntegration(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)

	const (
		userID    = "f4000000-0000-4000-8000-0000000000a1"
		companyID = "f4000000-0000-4000-8000-0000000000b1"
		jobID     = "f4000000-0000-4000-8000-0000000000c1"
		appID     = "f4000000-0000-4000-8000-0000000000d1"
	)
	bg := context.Background()
	cleanup := func() {
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_applications where id = $1::uuid`, appID)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_jobs where id = $1::uuid`, jobID)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_companies where id = $1::uuid`, companyID)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_offers where profile_id = $1::uuid`, userID)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_bookmarks where profile_id = $1::uuid`, userID)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_mutes where profile_id = $1::uuid`, userID)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_company_watches where profile_id = $1::uuid`, userID)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_company_suggestions where profile_id = $1::uuid`, userID)
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), userID)
		_, _ = db.Pool().Exec(bg, `delete from identity.users where id = $1::uuid`, userID)
	}
	cleanup()
	t.Cleanup(cleanup)

	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, userID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `
insert into jobs.jobtrace_companies (id, name, slug, ats_provider, board_token, poll_enabled, auto_created)
values ($1::uuid, 'Linear TestCo', 'linear-feat-testco', 'ashby', 'linear-feat-test', true, false)`, companyID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `
insert into jobs.jobtrace_jobs
  (id, company_id, external_id, title, location, country, remote, department, apply_url, role_category, skills, salary_min, salary_max, salary_currency, description, sponsorship, sponsorship_details, status, is_canonical, first_seen_at, last_seen_at)
values
  ($1::uuid, $2::uuid, 'ext-feat-1', 'Staff Distributed Systems Engineer', 'Toronto, Canada', 'Canada', true, 'Infra', 'https://jobs.ashbyhq.com/linear/1', 'backend', array['Go','PostgreSQL','Kubernetes'], 190000, 235000, 'USD', 'Visa sponsorship available. Build Go and PostgreSQL infrastructure.', true, 'visa_sponsorship_available', 'active', true, now() - interval '2 days', now())`,
		jobID, companyID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `
insert into jobs.jobtrace_job_sources (canonical_job_id, source_job_id, source, company_name, external_id, apply_url)
values ($1::uuid, $1::uuid, 'ashby', 'Linear TestCo', 'ext-feat-1', 'https://jobs.ashbyhq.com/linear/1')`, jobID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `
insert into jobs.jobtrace_applications (id, profile_id, job_id, status, job_title, job_company)
values ($1::uuid, $2::uuid, $3::uuid, 'interviewing', 'Staff Distributed Systems Engineer', 'Linear TestCo')`,
		appID, userID, jobID); err != nil {
		t.Fatal(err)
	}

	user := &profile.Profile{ID: userID}
	mux := http.NewServeMux()
	NewHandler(repo, fakeAuth{p: user}, richResumeSource{}, nil, nil, nil).Register(mux)
	do := func(method, path, body string) *httptest.ResponseRecorder {
		res := httptest.NewRecorder()
		var reader io.Reader
		if body != "" {
			reader = strings.NewReader(body)
		}
		req := httptest.NewRequest(method, path, reader)
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		mux.ServeHTTP(res, req)
		return res
	}

	for _, path := range []string{
		"/api/jobs/facets/countries?status=active", "/api/jobs/market/trends?days=14",
		"/api/jobs/bookmarks", "/api/jobs/mutes", "/api/jobs/company-watches",
		"/api/jobs/jobs/" + jobID + "/sources", "/api/jobs/jobs/" + jobID + "/signals",
		"/api/jobs/jobs/" + jobID + "/sponsorship", "/api/jobs/jobs/" + jobID + "/similar",
		"/api/jobs/comp/benchmark?roleCategory=backend",
	} {
		if res := do(http.MethodGet, path, ""); res.Code != http.StatusNotFound {
			t.Fatalf("retired catalog route %s returned %d", path, res.Code)
		}
	}
	for _, path := range []string{"/api/jobs/bookmarks", "/api/jobs/mutes", "/api/jobs/company-watches", "/api/jobs/jobs/" + jobID + "/skill-gap", "/api/jobs/companies/suggest"} {
		if res := do(http.MethodPost, path, "{}"); res.Code != http.StatusNotFound {
			t.Fatalf("retired catalog write %s returned %d", path, res.Code)
		}
	}
	if res := do(http.MethodPost, "/api/jobs/applications/"+appID+"/timeline", `{"kind":"note","note":"Intro chat done"}`); res.Code != http.StatusCreated {
		t.Fatalf("timeline post failed: %d %s", res.Code, res.Body.String())
	}
	remRes := do(http.MethodPost, "/api/jobs/applications/"+appID+"/reminders", `{"note":"Follow up Friday","dueAt":"2026-11-20T15:00:00Z"}`)
	if remRes.Code != http.StatusCreated {
		t.Fatalf("reminder post failed: %d %s", remRes.Code, remRes.Body.String())
	}
	var remEnv struct {
		Reminder struct {
			ID string `json:"id"`
		} `json:"reminder"`
	}
	if err := json.Unmarshal(remRes.Body.Bytes(), &remEnv); err != nil || remEnv.Reminder.ID == "" {
		t.Fatalf("reminder decode: %v body=%s", err, remRes.Body.String())
	}
	if res := do(http.MethodPost, "/api/jobs/reminders/"+remEnv.Reminder.ID+"/complete", ""); res.Code != http.StatusOK {
		t.Fatalf("reminder complete failed: %d %s", res.Code, res.Body.String())
	}
	if res := do(http.MethodGet, "/api/jobs/pipeline/nudges", ""); res.Code != http.StatusOK {
		t.Fatalf("pipeline nudges failed: %d %s", res.Code, res.Body.String())
	}
	if res := do(http.MethodPost, "/api/jobs/offers", `{"companyName":"Linear TestCo","roleTitle":"Staff Eng","currency":"USD","baseSalary":220000,"annualBonusPct":15,"equityTotal":200000,"equityVestYears":4}`); res.Code != http.StatusCreated || !strings.Contains(res.Body.String(), `"year1TotalComp"`) {
		t.Fatalf("offer create failed: %d %s", res.Code, res.Body.String())
	}
	if res := do(http.MethodPost, "/api/jobs/applications/"+appID+"/prep", `{"roundName":"System Design","roundType":"system_design","questionsAsked":"Design sharded queue","notes":"Clean","rating":5,"outcome":"passed"}`); res.Code != http.StatusCreated {
		t.Fatalf("prep create failed: %d %s", res.Code, res.Body.String())
	}
	if res := do(http.MethodGet, "/api/jobs/analytics/funnel?days=60", ""); res.Code != http.StatusOK || !strings.Contains(res.Body.String(), `"totalTracked"`) {
		t.Fatalf("funnel analytics failed: %d %s", res.Code, res.Body.String())
	}
	if res := do(http.MethodGet, "/api/jobs/applications/export?format=csv", ""); res.Code != http.StatusOK || !strings.Contains(res.Body.String(), "Linear TestCo") {
		t.Fatalf("csv export failed: %d %s", res.Code, res.Body.String())
	}
}
