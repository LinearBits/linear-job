//go:build integration

package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"
)

func TestModerationPreservesCatalogVisibility(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	admin := &profile.Profile{ID: uuid.NewString(), AdminRole: profile.RoleAdmin, AdminModules: map[string]string{profile.ModuleConfig: profile.GrantManage}}
	if _, err := db.Pool().Exec(ctx, `insert into public.profiles(id,email) values($1,$2)`, admin.ID, admin.ID+"@moderation.example.test"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = db.Pool().Exec(ctx, "delete from public.profiles where id=$1", admin.ID) })
	newMux := func(p *profile.Profile) *http.ServeMux {
		mux := http.NewServeMux()
		NewHandler(repo, fakeAuth{p: p}, nil, nil, nil, nil).Register(mux)
		return mux
	}
	operator, public := newMux(admin), newMux(nil)
	company := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_companies(id,name,slug,ats_provider,board_token)
        values($1,'Fixture Moderation API',$2,'greenhouse',$2)`, company, company); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = db.Pool().Exec(ctx, "delete from linear_job.jobtrace_companies where id=$1", company) })
	add := func(t *testing.T, key, status string, hidden bool, max *int) string {
		t.Helper()
		var id string
		if err := db.Pool().QueryRow(ctx, `
           insert into linear_job.jobtrace_jobs(company_id,title,external_id,status,hidden,moderation_reason,role_category,
              apply_url,location,country,salary_currency,salary_max)
           values($1,'Backend Engineer '||$2,$2,$3,$4,case when $4 then 'operator_hidden' else null end,'backend',
              'https://jobs.example.test/'||$2,'Sydney, Australia','Australia','AUD',$5) returning id::text`,
			company, key, status, hidden, max).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	req := func(t *testing.T, mux *http.ServeMux, method, path, body string, want int) []byte {
		t.Helper()
		recorder := httptest.NewRecorder()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		mux.ServeHTTP(recorder, r)
		if recorder.Code != want {
			t.Fatalf("%s %s got %d: %s", method, path, recorder.Code, recorder.Body)
		}
		return recorder.Body.Bytes()
	}
	hide := func(t *testing.T, id string) {
		t.Helper()
		req(t, operator, http.MethodPost, "/api/jobs/admin/moderation/"+id+"/hide", "", 200)
	}
	restore := func(t *testing.T, id string, want int) {
		t.Helper()
		req(t, operator, http.MethodPost, "/api/jobs/admin/moderation/"+id+"/restore", `{"roleCategory":"it_ops"}`, want)
	}
	list := func(t *testing.T, key string) JobsPage {
		t.Helper()
		var result JobsPage
		raw := req(t, public, http.MethodGet, "/api/jobs/jobs?status=active&q="+url.QueryEscape(key), "", 200)
		if err := json.Unmarshal(raw, &result); err != nil {
			t.Fatal(err)
		}
		return result
	}

	t.Run("restore_rejects_closed_or_merged_rows", func(t *testing.T) {
		id := add(t, "auditclosed", "gone", true, nil)
		root := add(t, "auditroot", "active", false, nil)
		child := add(t, "auditchild", "active", true, nil)
		if _, err := db.Pool().Exec(ctx, `update linear_job.jobtrace_jobs set is_canonical=false,canonical_job_id=$2 where id=$1`, child, root); err != nil {
			t.Fatal(err)
		}
		restore(t, id, 409)
		restore(t, child, 409)
		for _, key := range []string{"auditclosed", "auditchild"} {
			if got := list(t, key); len(got.Jobs) != 0 {
				t.Fatalf("restored %s became a separate active result", key)
			}
		}
		var count int
		if err := db.Pool().QueryRow(ctx, `select count(*) from linear_job.jobtrace_jobs where id in ($1,$2)
          and hidden and moderation_reason='operator_hidden' and role_category='backend'`, id, child).Scan(&count); err != nil || count != 2 {
			t.Fatalf("wrong moderation state %d %v", count, err)
		}
	})

	t.Run("hidden_posting_cannot_expose_related_evidence", func(t *testing.T) {
		id := add(t, "auditprovenance", "active", false, nil)
		if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_job_sources
          (canonical_job_id,source_job_id,source,company_name,external_id,apply_url)
          values($1,$1,'greenhouse','Fixture Moderation API','auditprovenance','https://jobs.example.test/auditprovenance')`, id); err != nil {
			t.Fatal(err)
		}
		hide(t, id)
		req(t, public, http.MethodGet, "/api/jobs/jobs/"+id, "", 404)
		for _, suffix := range []string{"/sources", "/similar", "/signals", "/sponsorship"} {
			req(t, public, http.MethodGet, "/api/jobs/jobs/"+id+suffix, "", 404)
		}
		restore(t, id, 200)
		req(t, public, http.MethodGet, "/api/jobs/jobs/"+id+"/sources", "", 200)
	})

	t.Run("hide_invalidates_the_drawer_pay_benchmark", func(t *testing.T) {
		a, b, c := 80000, 100000, 230000
		add(t, "benchmark-a", "active", false, &a)
		add(t, "benchmark-b", "active", false, &b)
		highest := add(t, "benchmark-c", "active", false, &c)
		read := func(mux *http.ServeMux) CompBenchmarkDTO {
			t.Helper()
			raw := req(t, mux, http.MethodGet, "/api/jobs/comp/benchmark?currency=AUD&country=Australia&roleCategory=backend", "", 200)
			var output struct{ Benchmark CompBenchmarkDTO }
			if err := json.Unmarshal(raw, &output); err != nil {
				t.Fatal(err)
			}
			return output.Benchmark
		}
		before := read(operator)
		hide(t, highest)
		after := read(operator)
		fresh := read(newMux(admin))
		if before.SampleSize != 3 || after.SampleSize != 2 || before.Max != c || after.Max != b || fresh.SampleSize != 2 || fresh.Max != b {
			t.Fatalf("both requests should recalculate without the hidden salary: %+v %+v %+v", before, after, fresh)
		}
	})
}
