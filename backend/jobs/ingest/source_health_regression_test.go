//go:build integration

package ingest

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestSourceHealthIngestRegression(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	withSettings(t, Settings{Market: MarketGlobal})
	withITOnly(t, true)

	t.Run("partial_fetch_records_the_error_and_duplicate", func(t *testing.T) {
		var root string
		if err := pool.QueryRow(ctx, `
           with c as (insert into linear_job.jobtrace_companies(name,slug,ats_provider,board_token)
             values('Fixture Source Health','fixture-source-health-root','greenhouse','source-health') returning id)
           insert into linear_job.jobtrace_jobs(company_id,external_id,title,canonical_apply_url,source_priority,role_category)
           select id,'root','Backend Engineer','jobs.example.test/source-health',100,'backend' from c returning id::text`).Scan(&root); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			_, _ = pool.Exec(ctx, `delete from linear_job.jobtrace_companies where slug in ('fixture-source-health-root', $1)`,
				companySlug("arbeitnow", "Fixture Source Health"))
		})
		var prior *time.Time
		if err := pool.QueryRow(ctx, `select last_succeeded_at from linear_job.jobtrace_source_config where source='arbeitnow'`).Scan(&prior); err != nil {
			t.Fatal(err)
		}
		before, err := db.Q.ListSourceHealthSummary(ctx)
		if err != nil {
			t.Fatal(err)
		}
		calls := 0
		routeFixtureResponses(t, func(r *http.Request) (int, string, string) {
			calls++
			if r.URL.Query().Get("page") == "2" {
				return 503, "application/json", `{"error":"temporary failure"}`
			}
			if r.URL.Host != "www.arbeitnow.com" {
				t.Fatalf("unexpected fixture host %s", r.URL.Host)
			}
			return 200, "application/json", `{"data":[{"slug":"source-health-donor","company_name":"Fixture Source Health",
               "title":"Backend Engineer","remote":true,"location":"Anywhere","url":"https://jobs.example.test/source-health"}],
               "links":{"next":"https://www.arbeitnow.com/api/job-board-api?page=2"}}`
		})
		pollAggregatorSourceLocked(ctx, db, enabledSource{Source: "arbeitnow", Cap: 10}, true)
		var stamp *time.Time
		var lastError string
		if err := pool.QueryRow(ctx, `select last_succeeded_at,last_error from linear_job.jobtrace_source_config where source='arbeitnow'`).
			Scan(&stamp, &lastError); err != nil {
			t.Fatal(err)
		}
		var kept, fetched, merged, errorRuns int32
		rows, err := db.Q.ListSourceHealthSummary(ctx)
		if err != nil {
			t.Fatal(err)
		}
		for _, r := range rows {
			if r.Source == "arbeitnow" {
				kept, fetched, merged, errorRuns = r.Kept24h, r.Fetched24h, r.Merged24h, r.ErrorRuns24h
			}
		}
		for _, r := range before {
			if r.Source == "arbeitnow" {
				kept -= r.Kept24h
				fetched -= r.Fetched24h
				merged -= r.Merged24h
				errorRuns -= r.ErrorRuns24h
			}
		}
		var canonical string
		if err := pool.QueryRow(ctx, `select canonical_job_id::text from linear_job.jobtrace_jobs where external_id='source-health-donor'`).
			Scan(&canonical); err != nil {
			t.Fatal(err)
		}
		sameStamp := stamp == nil && prior == nil || stamp != nil && prior != nil && stamp.Equal(*prior)
		if calls != 2 || !strings.Contains(lastError, "503") || !sameStamp || fetched != 1 || kept != 1 || merged != 1 || errorRuns != 1 || canonical != root {
			t.Fatalf("unexpected telemetry: requests %d, fetched %d, kept %d, merged %d, errors %d, last error %q", calls, fetched, kept, merged, errorRuns, lastError)
		}
	})

	t.Run("scheduled_strict_feed_waits_for_its_minimum", func(t *testing.T) {
		if _, err := pool.Exec(ctx, `update linear_job.jobtrace_source_config set last_polled_at=now()-interval '5 hours 57 minutes',
          poll_interval_minutes=360 where source='remotive'`); err != nil {
			t.Fatal(err)
		}
		if err := SourcePollRefusal(ctx, db, "remotive"); err == nil {
			t.Fatal("fixture should still be inside the strict interval")
		}
		calls := 0
		routeFixtureResponses(t, func(*http.Request) (int, string, string) {
			calls++
			return 200, "application/json", `{"jobs":[]}`
		})
		pollAggregatorSourceLocked(ctx, db, enabledSource{Source: "remotive", Cap: 20, Interval: 6 * time.Hour}, false)
		if calls != 0 {
			t.Fatalf("strict scheduled feed ran early: %d requests", calls)
		}
	})
}
