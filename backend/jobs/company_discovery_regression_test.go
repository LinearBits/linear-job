//go:build integration

package jobs

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"
)

func TestCompanyDiscoveryAPIRegression(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	admin := &profile.Profile{ID: uuid.NewString(), AdminRole: profile.RoleAdmin, AdminModules: map[string]string{profile.ModuleConfig: profile.GrantManage}}
	if _, err := db.Pool().Exec(ctx, `insert into public.profiles(id,email) values($1,$2)`, admin.ID, admin.ID+"@discovery-audit.example.test"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = db.Pool().Exec(ctx, "delete from public.profiles where id=$1", admin.ID) })
	mux := http.NewServeMux()
	NewHandler(NewRepository(db), fakeAuth{p: admin}, nil, nil, nil, nil).Register(mux)
	add := func(t *testing.T, name, website, state string, expired bool, attempts int) string {
		t.Helper()
		var id string
		if err := db.Pool().QueryRow(ctx, `
         insert into linear_job.jobtrace_company_discovery(company_key,company_name,website_url,state,lease_until,attempts,last_error)
         values(lower($1),$1,$2,$3,case when $4 then now()-interval '1 hour' else null end,$5,'last attempt failed')
         returning id::text`, name, website, state, expired, attempts).Scan(&id); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			_, _ = db.Pool().Exec(ctx, "delete from linear_job.jobtrace_company_discovery where id=$1", id)
		})
		return id
	}
	call := func(t *testing.T, method, path, body string) string {
		t.Helper()
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(method, path, strings.NewReader(body)))
		if res.Code != 200 {
			t.Fatalf("%s %s returned %d: %s", method, path, res.Code, res.Body)
		}
		return res.Body.String()
	}
	const path = "/api/jobs/admin/company-discovery"
	t.Run("empty_careers_field_clears_the_stored_URL", func(t *testing.T) {
		const old = "https://wrong-company.example.test/careers"
		id := add(t, "Fixture Clear Website", old, "needs_website", false, 2)
		call(t, http.MethodPatch, path+"/"+id, `{"action":"retry","websiteUrl":""}`)
		var kept, status string
		if err := db.Pool().QueryRow(ctx, `select website_url,state from linear_job.jobtrace_company_discovery where id=$1`, id).Scan(&kept, &status); err != nil {
			t.Fatal(err)
		}
		if kept != "" || status != "queued" {
			t.Fatalf("unexpected state %q %q", kept, status)
		}
	})
	t.Run("expired_claim_can_be_recovered_from_the_queue", func(t *testing.T) {
		id := add(t, "Fixture Expired Claim", "", "running", true, 1)
		list := call(t, http.MethodGet, path+"?q=Fixture+Expired+Claim", "")
		if !strings.Contains(list, `"state":"retry"`) || !strings.Contains(list, `"leaseUntil"`) {
			t.Fatalf("queue did not expose expired check: %s", list)
		}
		call(t, http.MethodPatch, path+"/"+id, `{"action":"pause"}`)
	})
	t.Run("operator_retry_revives_expired_source_leads", func(t *testing.T) {
		id := add(t, "Fixture Operator Retry Old", "", "needs_website", false, 2)
		if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_discovery_observations(discovery_id,source,last_seen_at)
          values($1,'arbeitnow',now()-interval '31 days')`, id); err != nil {
			t.Fatal(err)
		}
		call(t, http.MethodPatch, path+"/"+id, `{"action":"retry","websiteUrl":"https://valid.example.test/careers"}`)
		var readyWithoutEvidence bool
		if err := db.Pool().QueryRow(ctx, `select d.state='queued' and d.manual_requested and d.next_attempt_at<=now()
          and not exists(select 1 from linear_job.jobtrace_application_discovery a where a.discovery_id=d.id)
          and not exists(select 1 from linear_job.jobtrace_discovery_observations o where o.discovery_id=d.id and o.last_seen_at>now()-interval '30 days')
          from linear_job.jobtrace_company_discovery d where id=$1`, id).Scan(&readyWithoutEvidence); err != nil {
			t.Fatal(err)
		}
		if !readyWithoutEvidence {
			t.Fatal("operator action did not make the row eligible for the worker")
		}
	})
}
