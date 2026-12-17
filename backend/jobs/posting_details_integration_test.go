//go:build integration

package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestPostingDetailEvidenceIntegration(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	company := uuid.NewString()
	mux := http.NewServeMux()
	NewHandler(NewRepository(db), fakeAuth{}, nil, nil, nil, nil).Register(mux)

	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	read := func(path string, target any) {
		t.Helper()
		rec := doJSONReq(t, mux, http.MethodGet, path, "")
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: HTTP %d, %s", path, rec.Code, rec.Body)
		}
		if err := json.Unmarshal(rec.Body.Bytes(), target); err != nil {
			t.Fatal(err)
		}
	}
	exec(`insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token)
	      values ($1::uuid, 'Posting Detail Fixture', $1::uuid::text, 'greenhouse', $1::uuid::text)`, company)
	t.Cleanup(func() {
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_jobs where company_id = $1`, company)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_companies where id = $1`, company)
	})
	add := func(key, status string, first int, posted any, ghost int) string {
		t.Helper()
		id := uuid.NewString()
		exec(`insert into linear_job.jobtrace_jobs
		        (id, company_id, external_id, title, location, country, role_category, skills, status, ghost_score,
		         first_seen_at, posted_at, last_seen_at)
		      values ($1,$2,$3,'Backend Engineer','Wellington, New Zealand','New Zealand','backend',array['Go','PostgreSQL'],
		        $4,$5,now()-$6::int*interval '1 day',now()-$7::int*interval '1 day',now())`,
			id, company, key, status, ghost, first, posted)
		return id
	}
	const detailPath = "/api/jobs/jobs/"
	old := add("old", "active", 45, 1, 0)
	exec(`update linear_job.jobtrace_jobs set last_seen_at = now() - interval '72 hours' where id = $1`, old)
	unknown := add("unknown", "active", 1, nil, 20)
	fresh := add("fresh", "active", 1, 1, 10)
	closed := add("closed", "gone", 1, 1, 0)

	var detail JobDetail
	read(detailPath+old, &detail)
	if detail.Country != "New Zealand" || detail.ApplicationEligibility == nil || detail.ApplicationEligibility.CanApply {
		t.Fatalf("unexpected market or application eligibility: %+v", detail.JobSummary)
	}
	var signals struct{ Signals JobSignalsDTO }
	read(detailPath+old+"/signals", &signals)
	if signals.Signals.FreshnessTier != "stale" || signals.Signals.AgeDays != 45 ||
		signals.Signals.Recommendation != detail.ApplicationEligibility.Reason {
		t.Fatalf("old posting signals disagree with application eligibility: %+v", signals.Signals)
	}
	read(detailPath+unknown+"/signals", &signals)
	if signals.Signals.FreshnessTier != "unknown" || signals.Signals.Factors[0].Label != "Publication date unknown" {
		t.Fatalf("missing publication date treated as known: %+v", signals.Signals)
	}

	exec(`insert into linear_job.jobtrace_job_sources (canonical_job_id, source_job_id, source, external_id)
	      values ($1,$1,'greenhouse','fresh'),($1,$2,'lever','closed')`, fresh, closed)
	read(detailPath+fresh+"/signals", &signals)
	if signals.Signals.SourceCount != 1 {
		t.Fatalf("closed copy counted as active corroboration: %+v", signals.Signals)
	}
	exec(`update linear_job.jobtrace_jobs set status = 'active' where id = $1`, closed)
	read(detailPath+fresh+"/signals", &signals)
	if signals.Signals.SourceCount != 2 {
		t.Fatalf("distinct active provider missing: %+v", signals.Signals)
	}
	exec(`update linear_job.jobtrace_jobs set hidden = true where id = $1`, closed)
	read(detailPath+fresh+"/signals", &signals)
	if signals.Signals.SourceCount != 1 {
		t.Fatalf("hidden copy counted as active corroboration: %+v", signals.Signals)
	}

	var similar struct{ Jobs []SimilarJobDTO }
	read(detailPath+unknown+"/similar?limit=1", &similar)
	if len(similar.Jobs) != 1 || similar.Jobs[0].ID != fresh {
		t.Fatalf("expected eligible similar role before expired role: %+v", similar.Jobs)
	}

	exec(`update linear_job.jobtrace_jobs set last_seen_at = now() where id = $1`, old)
	detail = JobDetail{}
	read(detailPath+old, &detail)
	if got := detail.ApplicationEligibility; got == nil || !got.CanApply || got.Category != "evergreen" {
		t.Fatalf("reconfirmed role should be eligible: %+v", got)
	}
	read(detailPath+unknown+"/similar?limit=1", &similar)
	if len(similar.Jobs) != 1 || similar.Jobs[0].ID != old {
		t.Fatalf("reconfirmed role with lower ghost score should rank first: %+v", similar.Jobs)
	}

	exec(`insert into linear_job.jobtrace_jobs
	        (company_id, external_id, title, location, country, role_category, status, salary_min, salary_currency)
	      select $1,'benchmark_'||g,'Backend Engineer','Wellington, New Zealand','New Zealand','backend','active',
	        case when g <= 5000 then 50000 else 250000 end,'NZD'
	      from generate_series(1,6000) g`, company)
	exec(`insert into linear_job.jobtrace_jobs
	        (company_id, external_id, title, location, country, role_category, status, salary_min, salary_currency)
	      values ($1,'different_market','Backend Engineer','Sydney, Australia','Australia','backend','active',15000,'NZD')`, company)
	var benchmark struct{ Benchmark CompBenchmarkDTO }
	read("/api/jobs/comp/benchmark?country=New+Zealand&roleCategory=backend&currency=NZD&offered=80000", &benchmark)
	got := benchmark.Benchmark
	if got.SampleSize != 6000 || got.P90 != 250000 || got.OfferedPercentile == nil || *got.OfferedPercentile != 83 {
		t.Fatalf("expected exact percentiles for the full local market: %+v", got)
	}
	read("/api/jobs/comp/benchmark?country=New+Zealand&roleCategory=backend&currency=NZD&offered=250000", &benchmark)
	if got := benchmark.Benchmark; got.OfferedPercentile == nil || *got.OfferedPercentile != 100 {
		t.Fatalf("expected offer rank to reflect a different offer in the same market: %+v", got)
	}
	benchmark.Benchmark = CompBenchmarkDTO{}
	read("/api/jobs/comp/benchmark?country=New+Zealand&currency=EUR&offered=80000", &benchmark)
	if got := benchmark.Benchmark; got.SampleSize != 0 || got.OfferedPercentile != nil || !strings.EqualFold(got.Currency, "EUR") {
		t.Fatalf("expected an empty benchmark for an unmatched currency: %+v", got)
	}
}
