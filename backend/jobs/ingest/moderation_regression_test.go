//go:build integration

package ingest

import (
	"context"
	"errors"
	"net/http"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestModerationOverridesPersistThroughIngest(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	withITOnly(t, true)
	withSettings(t, Settings{Market: MarketGlobal})
	addBoard := func(t *testing.T, provider, name, slug string, automatic bool) string {
		t.Helper()
		if slug == "" {
			slug = uuid.NewString()
		}
		var id string
		if err := pool.QueryRow(ctx, `insert into linear_job.jobtrace_companies(name,slug,ats_provider,board_token,auto_created,poll_enabled)
            values($1,$2,$3,$2,$4,not $4::bool) returning id::text`, name, slug, provider, automatic).Scan(&id); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if _, err := pool.Exec(ctx, `delete from linear_job.jobtrace_companies where id=$1`, id); err != nil {
				t.Error(err)
			}
		})
		return id
	}
	addJob := func(t *testing.T, board, key, title, reason string, hidden bool) string {
		t.Helper()
		var id string
		if err := pool.QueryRow(ctx, `insert into linear_job.jobtrace_jobs
          (company_id,external_id,title,role_category,status,last_seen_at,hidden,moderation_reason)
          values($1,$2,$3,'data','active',now()-interval '22 days',$4,$5) returning id::text`, board, key, title, hidden, reason).
			Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	lastSeen := func(t *testing.T, id string) time.Time {
		t.Helper()
		var seen time.Time
		if err := pool.QueryRow(ctx, `select last_seen_at from linear_job.jobtrace_jobs where id=$1`, id).Scan(&seen); err != nil {
			t.Fatal(err)
		}
		return seen
	}

	t.Run("feed_respects_the_only_operator_kept_job", func(t *testing.T) {
		const name = "Fixture Manual Override Feed"
		board := addBoard(t, "arbeitnow", name, companySlug("arbeitnow", name), true)
		job := addJob(t, board, "kept-nurse", "Registered Nurse", OperatorKeptModerationReason, false)
		routeFixtureResponses(t, func(req *http.Request) (int, string, string) {
			if req.URL.Host != "www.arbeitnow.com" {
				t.Fatalf("unexpected request host %q", req.URL.Host)
			}
			return 200, "application/json", `{"data":[{"slug":"kept-nurse","company_name":"Fixture Manual Override Feed","title":"Registered Nurse","remote":true,"location":"Anywhere","url":"https://jobs.example.test/kept-nurse"}]}`
		})
		original := lastSeen(t, job)
		pollAggregatorSourceLocked(ctx, db, enabledSource{Source: "arbeitnow", Cap: 10}, true)
		var kept, fetched int
		if err := pool.QueryRow(ctx, `select last_kept_count,last_job_count from linear_job.jobtrace_source_config where source='arbeitnow'`).
			Scan(&kept, &fetched); err != nil {
			t.Fatal(err)
		}
		if !lastSeen(t, job).After(original) || kept != 1 || fetched != 1 {
			t.Fatalf("expected the restored role to count in the source, counts %d/%d", kept, fetched)
		}
		if _, err := ExpireUnseenJobs(ctx, db, 21); err != nil {
			t.Fatal(err)
		}
		var status string
		if err := pool.QueryRow(ctx, `select status from linear_job.jobtrace_jobs where id=$1`, job).Scan(&status); err != nil || status != "active" {
			t.Fatalf("restored role expired: %s %v", status, err)
		}
	})

	t.Run("restore_changes_the_conditional_listing_fingerprint", func(t *testing.T) {
		const page = "https://careers.moderation-review.com/jobs"
		const tag = `"unchanged"`
		board := addBoard(t, "career_jsonld", "Fixture Conditional Board", "", false)
		id := addJob(t, board, "cached-non-tech", "Registered Nurse", NotITModerationReason, true)
		body := `<html><script type="application/ld+json">[
           {"@context":"https://schema.org","@type":"JobPosting","title":"Registered Nurse","identifier":{"value":"cached-non-tech"},"url":"https://careers.moderation-review.com/jobs/nurse"},
           {"@context":"https://schema.org","@type":"JobPosting","title":"Backend Engineer","identifier":{"value":"cached-tech"},"url":"https://careers.moderation-review.com/jobs/backend"}
        ]</script></html>`
		full, notChanged := 0, 0
		stubPublicDNSAndHTTP(t, func(r *http.Request) (*http.Response, error) {
			if r.URL.Path == "/robots.txt" {
				return makeResponse(200, nil, "User-agent: *\nAllow: /\n"), nil
			}
			if r.URL.Path != "/jobs" {
				return nil, errors.New("fixture accepts only the careers listing")
			}
			headers := http.Header{"Etag": []string{tag}}
			if r.Header.Get("If-None-Match") == tag {
				notChanged++
				return makeResponse(304, headers, ""), nil
			}
			full++
			return makeResponse(200, headers, body), nil
		})
		if err := ProcessCompany(ctx, db, board, "career_jsonld", page); err != nil {
			t.Fatal(err)
		}
		prior := lastSeen(t, id)
		if _, err := pool.Exec(ctx, `update linear_job.jobtrace_jobs set hidden=false,moderation_reason='operator_kept',
              role_category='it_ops',last_changed_at=now() where id=$1`, id); err != nil {
			t.Fatal(err)
		}
		if err := ProcessCompany(ctx, db, board, "career_jsonld", page); err != nil {
			t.Fatal(err)
		}
		if full != 2 || notChanged != 0 || !lastSeen(t, id).After(prior) {
			t.Fatal("restored role must get a full fetch with its new category")
		}
	})

	t.Run("sweep_keeps_a_concurrent_manual_category", func(t *testing.T) {
		board := addBoard(t, "greenhouse", "Fixture Concurrent Moderation", "", false)
		id := addJob(t, board, "race", "Backend Engineer", OperatorHiddenModerationReason, true)
		bound, cancel := context.WithTimeout(ctx, 6*time.Second)
		defer cancel()
		tx, err := pool.Begin(bound)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(ctx)
		// Keep the ordinary moderation write uncommitted until the sweep's update is blocked on it.
		if _, err := tx.Exec(bound, `update linear_job.jobtrace_jobs set hidden=false,moderation_reason='operator_kept',
          role_category='it_ops',last_changed_at=now() where id=$1`, id); err != nil {
			t.Fatal(err)
		}
		done := make(chan error, 1)
		go func() { _, err := SweepITOnly(bound, db); done <- err }()
		blocked := false
		for !blocked {
			if err := pool.QueryRow(bound, `select exists(select 1 from pg_stat_activity
              where datname=current_database() and wait_event_type='Lock' and query like '%%set role_category = v.category%%')`).Scan(&blocked); err != nil {
				t.Fatal(err)
			}
			if !blocked {
				select {
				case err := <-done:
					t.Fatalf("sweep exited before the update lock: %v", err)
				case <-time.After(10 * time.Millisecond):
				case <-bound.Done():
					t.Fatal(bound.Err())
				}
			}
		}
		if err := tx.Commit(bound); err != nil {
			t.Fatal(err)
		}
		if err := <-done; err != nil {
			t.Fatal(err)
		}
		var reason, category string
		if err := pool.QueryRow(ctx, `select moderation_reason,role_category from linear_job.jobtrace_jobs where id=$1`, id).
			Scan(&reason, &category); err != nil {
			t.Fatal(err)
		}
		if reason != OperatorKeptModerationReason || category != "it_ops" {
			t.Fatalf("concurrent override was lost, got %s/%s", reason, category)
		}
	})
}
