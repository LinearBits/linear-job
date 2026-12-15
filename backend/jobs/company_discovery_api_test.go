package jobs

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

func TestCompanyDiscoveryAdminControls(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	var id, pid string
	if err := db.Pool().QueryRow(ctx, `insert into public.profiles(id) values(gen_random_uuid()) returning id::text`).Scan(&pid); err != nil {
		t.Fatal(err)
	}
	if err := db.Pool().QueryRow(ctx, `insert into linear_job.jobtrace_company_discovery(company_key,company_name) values('api discovery fixture '||$1,'API Discovery Fixture') returning id::text`, pid).Scan(&id); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_company_discovery where id=$1::uuid`, id)
		_, _ = db.Pool().Exec(ctx, `delete from public.profiles where id=$1::uuid`, pid)
	})
	admin := &profile.Profile{ID: pid, AdminRole: profile.RoleAdmin, AdminModules: map[string]string{profile.ModuleConfig: profile.GrantManage}}
	call := func(p *profile.Profile, method, path, body string) *httptest.ResponseRecorder {
		mux := http.NewServeMux()
		NewHandler(NewRepository(db), fakeAuth{p: p}, nil, nil, nil, nil).Register(mux)
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(method, path, strings.NewReader(body)))
		return res
	}
	path := "/api/jobs/admin/company-discovery/" + id
	if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_discovery_observations(discovery_id,source,sample_url) values($1::uuid,'jsearch','https://www.dice.com/job-detail/fixture')`, id); err != nil {
		t.Fatal(err)
	}
	for _, method := range []string{"GET", "PATCH"} {
		route := path
		if method == "GET" {
			route = "/api/jobs/admin/company-discovery"
		}
		if res := call(&profile.Profile{ID: pid}, method, route, `{"action":"retry"}`); res.Code != http.StatusForbidden {
			t.Fatalf("non-admin %s: %d %s", method, res.Code, res.Body.String())
		}
	}
	if res := call(admin, "GET", "/api/jobs/admin/company-discovery?q=API%20Discovery", ""); res.Code != 200 || !strings.Contains(res.Body.String(), id) {
		t.Fatalf("list: %d %s", res.Code, res.Body.String())
	}
	if res := call(admin, "GET", "/api/jobs/admin/company-discovery?q=API%20Discovery", ""); !strings.Contains(res.Body.String(), `"sampleUrl":"https://www.dice.com/job-detail/fixture"`) {
		t.Fatalf("missing publisher evidence: %s", res.Body.String())
	}
	if res := call(admin, "GET", "/api/jobs/admin/company-discovery?q=API%20Discovery&offset=100", ""); res.Code != 200 || strings.Contains(res.Body.String(), id) || !strings.Contains(res.Body.String(), `"total":1`) {
		t.Fatalf("pagination: %d %s", res.Code, res.Body.String())
	}
	for _, offset := range []string{"-1", "invalid", "10000001"} {
		if res := call(admin, "GET", "/api/jobs/admin/company-discovery?offset="+offset, ""); res.Code != 400 {
			t.Fatalf("invalid offset accepted: %s %d", offset, res.Code)
		}
	}
	for _, body := range []string{`{"action":"retry","websiteUrl":"file:///etc/passwd"}`, `{"action":"unknown"}`, `{"action":"retry","websiteUrl":"https://user:password@example.com"}`} {
		if res := call(admin, "PATCH", path, body); res.Code != 400 {
			t.Fatalf("bad input: %d %s", res.Code, res.Body.String())
		}
	}
	if res := call(admin, "PATCH", path, `{"action":"retry","websiteUrl":"https://example.com/careers"}`); res.Code != 200 {
		t.Fatalf("retry: %d %s", res.Code, res.Body.String())
	}
	var website, state string
	if err := db.Pool().QueryRow(ctx, `select website_url,state from linear_job.jobtrace_company_discovery where id=$1::uuid`, id).Scan(&website, &state); err != nil || website != "https://example.com/careers" || state != "queued" {
		t.Fatalf("persisted %s %s %v", website, state, err)
	}
	if _, err := db.Pool().Exec(ctx, `update linear_job.jobtrace_company_discovery set lease_until=now()+interval '1 minute' where id=$1::uuid`, id); err != nil {
		t.Fatal(err)
	}
	if res := call(admin, "PATCH", path, `{"action":"pause"}`); res.Code != 409 {
		t.Fatalf("running task overwritten: %d", res.Code)
	}
}
