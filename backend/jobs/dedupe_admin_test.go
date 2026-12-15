package jobs

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestAdminDedupeAndDiscoveryRoutesAuthAndValidation(t *testing.T) {
	store := &fakeFeatureStore{}
	userMux := featureMux(store, false)
	adminMux := featureMux(store, true)

	nonAdminEndpoints := []struct {
		method string
		path   string
		body   string
	}{
		{http.MethodPost, "/api/jobs/admin/companies/discover", `{"careersUrl":"https://boards.greenhouse.io/stripe"}`},
		{http.MethodGet, "/api/jobs/admin/company-suggestions", ""},
		{http.MethodPost, "/api/jobs/admin/company-suggestions/56565656-5656-5656-5656-565656565656/approve", `{}`},
		{http.MethodPost, "/api/jobs/admin/company-suggestions/56565656-5656-5656-5656-565656565656/reject", `{}`},
		{http.MethodGet, "/api/jobs/admin/duplicates", ""},
		{http.MethodPost, "/api/jobs/admin/duplicates/sweep", `{}`},
		{http.MethodPost, "/api/jobs/admin/duplicates/jobs/merge", `{}`},
		{http.MethodPost, "/api/jobs/admin/duplicates/jobs/split", `{}`},
		{http.MethodPost, "/api/jobs/admin/duplicates/companies/merge", `{}`},
	}
	for _, tc := range nonAdminEndpoints {
		if rec := doJSONReq(t, userMux, tc.method, tc.path, tc.body); rec.Code != http.StatusForbidden {
			t.Errorf("%s %s as non-admin = %d, want 403", tc.method, tc.path, rec.Code)
		}
	}

	if rec := doJSONReq(t, adminMux, http.MethodPost, "/api/jobs/admin/companies/discover", `{"careersUrl":"http://localhost/careers"}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("discover localhost = %d %s, want 400", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, adminMux, http.MethodPost, "/api/jobs/admin/companies/discover", `{}`); rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "careersUrl") {
		t.Fatalf("discover empty = %d %s, want 400", rec.Code, rec.Body.String())
	}
}

func TestListClusterMembersGroupsEveryClusterInOneRead(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	company := uuid.NewString()
	canonA, dupA, canonB := uuid.NewString(), uuid.NewString(), uuid.NewString()
	cleanup := func() {
		bg := context.Background()
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_jobs where company_id = $1::uuid`, company)
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_companies where id = $1::uuid`, company)
	}
	t.Cleanup(cleanup)
	for _, step := range []struct {
		sql  string
		args []any
	}{
		{`insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token)
values ($1::uuid, 'Cluster Co', 'cluster-' || $1, 'manual', '')`, []any{company}},
		{`insert into linear_job.jobtrace_jobs (id, company_id, external_id, title, is_canonical)
values ($1::uuid, $3::uuid, 'a', 'Role A', true), ($2::uuid, $3::uuid, 'b', 'Role B', true)`,
			[]any{canonA, canonB, company}},
		{`insert into linear_job.jobtrace_jobs (id, company_id, external_id, title, is_canonical, canonical_job_id)
values ($1::uuid, $2::uuid, 'a-dup', 'Role A', false, $3::uuid)`, []any{dupA, company, canonA}},
	} {
		if _, err := db.Pool().Exec(ctx, step.sql, step.args...); err != nil {
			t.Fatalf("%v\n%s", err, step.sql)
		}
	}
	members, err := NewRepository(db).listClusterMembers(ctx, []string{canonA, canonB})
	if err != nil {
		t.Fatal(err)
	}
	if got := members[canonA]; len(got) != 2 || got[0].ID != canonA || got[1].ID != dupA || got[0].CompanyName != "Cluster Co" {
		t.Fatalf("cluster A = %+v", got)
	}
	if got := members[canonB]; len(got) != 1 || got[0].ID != canonB {
		t.Fatalf("cluster B = %+v", got)
	}
}
