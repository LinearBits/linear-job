//go:build integration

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
	"github.com/google/uuid"
)

type sourceHealthAuditTransport func(*http.Request) (*http.Response, error)

func (f sourceHealthAuditTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestSourceHealthAPIRegression(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	admin := &profile.Profile{ID: uuid.NewString(), AdminRole: profile.RoleAdmin, AdminModules: map[string]string{profile.ModuleConfig: profile.GrantManage}}
	if _, err := db.Pool().Exec(ctx, `insert into public.profiles(id,email) values($1,$2)`, admin.ID, admin.ID+"@source-health.example.test"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = db.Pool().Exec(ctx, "delete from public.profiles where id=$1", admin.ID) })
	mux := http.NewServeMux()
	NewHandler(repo, fakeAuth{p: admin}, nil, nil, nil, nil).Register(mux)
	request := func(t *testing.T, method, path, body string, want int) []byte {
		t.Helper()
		rec := httptest.NewRecorder()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		mux.ServeHTTP(rec, r)
		if rec.Code != want {
			t.Fatalf("%s %s returned %d: %s", method, path, rec.Code, rec.Body)
		}
		return rec.Body.Bytes()
	}
	t.Run("limits_save_rolls_back_as_one_change", func(t *testing.T) {
		if _, err := db.Pool().Exec(ctx, `update linear_job.jobtrace_source_config set fetch_cap=90,priority=104 where source='arbeitnow';
          create function linear_job.audit_fail_source_priority() returns trigger language plpgsql as $$
          begin
            if new.source='arbeitnow' then raise exception 'fixture rejects priority update'; end if;
            return new;
          end $$;
          create trigger audit_reject_source_priority before update of priority on linear_job.jobtrace_source_config
          for each row execute function linear_job.audit_fail_source_priority();`); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if _, err := db.Pool().Exec(ctx, `drop trigger audit_reject_source_priority on linear_job.jobtrace_source_config;
              drop function linear_job.audit_fail_source_priority()`); err != nil {
				t.Error(err)
			}
		})
		request(t, http.MethodPatch, "/api/jobs/sources/arbeitnow", `{"fetchCap":150,"priority":105,"pollIntervalMinutes":60}`, 500)
		var cap, priority int
		if err := db.Pool().QueryRow(ctx, `select fetch_cap,priority from linear_job.jobtrace_source_config where source='arbeitnow'`).Scan(&cap, &priority); err != nil {
			t.Fatal(err)
		}
		if cap != 90 || priority != 104 {
			t.Fatalf("expected all settings rolled back, found cap=%d priority=%d", cap, priority)
		}
	})
	t.Run("source_probe_respects_strict_pacing", func(t *testing.T) {
		if _, err := db.Pool().Exec(ctx, `update linear_job.jobtrace_source_config set last_polled_at=now()-interval '10 minutes' where source='remotive'`); err != nil {
			t.Fatal(err)
		}
		previous := http.DefaultTransport
		calls := 0
		http.DefaultTransport = sourceHealthAuditTransport(func(r *http.Request) (*http.Response, error) {
			calls++
			return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(`{"jobs":[]}`)), Request: r}, nil
		})
		t.Cleanup(func() { http.DefaultTransport = previous })
		ingest.UseIntegrationTransport(t, http.DefaultTransport)
		request(t, http.MethodPost, "/api/jobs/sources/remotive/poll", "", 409)
		if calls != 0 {
			t.Fatal("refused manual poll attempted an external request")
		}
		request(t, http.MethodPost, "/api/jobs/admin/sources/remotive/test", "", 409)
		if calls != 0 {
			t.Fatal("refused source probe made an external request")
		}
		if _, err := db.Pool().Exec(ctx, `update linear_job.jobtrace_source_config set last_polled_at=now()-interval '7 hours' where source='remotive'`); err != nil {
			t.Fatal(err)
		}
		raw := request(t, http.MethodPost, "/api/jobs/admin/sources/remotive/test", "", 200)
		var out struct{ OK bool }
		if err := json.Unmarshal(raw, &out); err != nil {
			t.Fatal(err)
		}
		if !out.OK || calls != 1 {
			t.Fatalf("expected one probe after the interval: %t, requests %d", out.OK, calls)
		}
		request(t, http.MethodPost, "/api/jobs/admin/sources/remotive/test", "", 409)
		if calls != 1 {
			t.Fatal("a successful probe did not record the next permitted time")
		}
	})
	t.Run("ats_probe_requires_an_individual_board", func(t *testing.T) {
		raw := request(t, http.MethodPost, "/api/jobs/admin/sources/greenhouse/test", "", 400)
		if !strings.Contains(string(raw), "Boards tab") {
			t.Fatalf("expected guidance to test the configured board: %s", raw)
		}
	})
	t.Run("live_role_counts_exclude_duplicate_sightings", func(t *testing.T) {
		c := uuid.NewString()
		if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_companies(id,name,slug,ats_provider,board_token)
          values($1,'Fixture Source Stats',$2,'greenhouse',$2)`, c, c); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _, _ = db.Pool().Exec(ctx, "delete from linear_job.jobtrace_companies where id=$1", c) })
		var before, after sourceStatsResponse
		raw := request(t, http.MethodGet, "/api/jobs/admin/source-stats", "", 200)
		if err := json.Unmarshal(raw, &before); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Pool().Exec(ctx, `
           with j as (insert into linear_job.jobtrace_jobs(company_id,external_id,title,role_category,is_canonical,status)
              values($1,'health-master','Backend Engineer Source Stats Fixture','backend',true,'active') returning id)
           insert into linear_job.jobtrace_jobs(company_id,external_id,title,role_category,is_canonical,canonical_job_id,status)
              select $1,'health-copy','Backend Engineer Source Stats Fixture','backend',false,id,'active' from j`, c); err != nil {
			t.Fatal(err)
		}
		raw = request(t, http.MethodGet, "/api/jobs/admin/source-stats", "", 200)
		if err := json.Unmarshal(raw, &after); err != nil {
			t.Fatal(err)
		}
		raw = request(t, http.MethodGet, "/api/jobs/jobs?status=active&q=Source+Stats+Fixture", "", 200)
		var items JobsPage
		if err := json.Unmarshal(raw, &items); err != nil {
			t.Fatal(err)
		}
		if len(items.Jobs) != 1 || after.Totals.ActiveJobs-before.Totals.ActiveJobs != 1 {
			t.Fatalf("expected the same unique live role in search and stats, got %d and delta %d", len(items.Jobs), after.Totals.ActiveJobs-before.Totals.ActiveJobs)
		}
	})
}
