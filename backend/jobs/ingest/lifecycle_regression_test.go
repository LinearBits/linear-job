//go:build integration

package ingest

import (
	"context"
	"errors"
	"net/http"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestMain(m *testing.M) {
	swapGeocodeHTTPClient(&http.Client{Transport: fixtureRoundTripper(func(*http.Request) (*http.Response, error) {
		return nil, errors.New("integration tests disable external geocoding")
	})})
	os.Exit(m.Run())
}

func TestIngestLifecyclePreservesSourceEvidence(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	settings, extractor := CurrentSettings(), skillsExtractor
	SetSkillsExtractor(func(_, _, _ string, tags []string) []string { return tags })
	SetSettings(Settings{Market: MarketGlobal})
	t.Cleanup(func() { SetSettings(settings); SetSkillsExtractor(extractor) })

	company := func(t *testing.T, provider string, automatic, enabled bool) string {
		t.Helper()
		id := uuid.NewString()
		if _, err := pool.Exec(ctx, `
          insert into linear_job.jobtrace_companies(id,name,slug,ats_provider,board_token,auto_created,poll_enabled,last_polled_at)
          values($1,'Local Fixture '||$2,$2,$3,$2,$4,$5,now()-interval '12 hours')`,
			id, id, provider, automatic, enabled); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if _, err := pool.Exec(ctx, "delete from linear_job.jobtrace_companies where id=$1", id); err != nil {
				t.Error(err)
			}
		})
		return id
	}
	add := func(t *testing.T, employer, key string, days int) string {
		t.Helper()
		var id string
		if err := pool.QueryRow(ctx, `
          insert into linear_job.jobtrace_jobs(company_id,external_id,title,role_category,last_seen_at)
          values($1,$2,'Backend Engineer','backend',now()-$3::int*interval '1 day') returning id::text`,
			employer, key, days).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	status := func(t *testing.T, id string) string {
		t.Helper()
		var s string
		if err := pool.QueryRow(ctx, "select status from linear_job.jobtrace_jobs where id=$1", id).Scan(&s); err != nil {
			t.Fatal(err)
		}
		return s
	}
	expire := func(t *testing.T) {
		t.Helper()
		if _, err := ExpireUnseenJobs(ctx, db, 21); err != nil {
			t.Fatal(err)
		}
	}

	t.Run("malformed_success_payload_preserves_board_jobs", func(t *testing.T) {
		id := company(t, "greenhouse", false, true)
		j1 := add(t, id, "101", 1)
		j2 := add(t, id, "102", 1)
		routeFixtureResponses(t, func(r *http.Request) (int, string, string) {
			if r.URL.Host != "boards-api.greenhouse.io" {
				t.Fatalf("unexpected request host %s", r.URL.Host)
			}
			return 200, "application/json", `{"message":"Posting list is temporarily unavailable"}`
		})
		if err := ProcessCompany(ctx, db, id, "greenhouse", id); err == nil {
			t.Fatal("malformed listing accepted as complete")
		}
		var health string
		var complete *bool
		if err := pool.QueryRow(ctx, "select last_poll_status,last_listing_complete from linear_job.jobtrace_companies where id=$1", id).Scan(&health, &complete); err != nil {
			t.Fatal(err)
		}
		if status(t, j1) != "active" || status(t, j2) != "active" || health != "error" || (complete != nil && *complete) {
			t.Fatalf("unexpected board result: %s, complete=%v", health, complete)
		}
	})

	t.Run("recent_poll_failure_blocks_expiry", func(t *testing.T) {
		board := company(t, "greenhouse", false, true)
		role := add(t, board, "old", 22)
		recordPollHealth(ctx, db, board, errors.New("local fixture returned HTTP 503"))
		expire(t)
		if status(t, role) != "active" {
			t.Fatal("the failed poll closed the role")
		}
	})

	t.Run("paused_board_and_feed_block_expiry", func(t *testing.T) {
		board := company(t, "greenhouse", false, false)
		boardRole := add(t, board, "old", 22)
		feedCompany := company(t, "workingnomads", true, false)
		feedRole := add(t, feedCompany, "old", 22)
		var enabled bool
		var succeeded *time.Time
		var count, cap int
		err := pool.QueryRow(ctx, `select enabled,last_succeeded_at,last_job_count,fetch_cap
          from linear_job.jobtrace_source_config where source='workingnomads'`).Scan(&enabled, &succeeded, &count, &cap)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if _, err := pool.Exec(ctx, `update linear_job.jobtrace_source_config set enabled=$1,
              last_succeeded_at=$2,last_job_count=$3,fetch_cap=$4 where source='workingnomads'`, enabled, succeeded, count, cap); err != nil {
				t.Error(err)
			}
		})
		if _, err := pool.Exec(ctx, `update linear_job.jobtrace_source_config set enabled=false,last_succeeded_at=now(),
          last_job_count=3,fetch_cap=100 where source='workingnomads'`); err != nil {
			t.Fatal(err)
		}
		expire(t)
		if status(t, boardRole) != "active" || status(t, feedRole) != "active" {
			t.Fatal("paused sources closed previously indexed jobs")
		}
	})

	t.Run("paused_feeds_make_no_scheduled_requests", func(t *testing.T) {
		rows, err := db.Q.ListEnabledAggregatorSources(ctx)
		if err != nil {
			t.Fatal(err)
		}
		original := make([]string, 0, len(rows))
		for _, row := range rows {
			original = append(original, row.Source)
		}
		if _, err := pool.Exec(ctx, `update linear_job.jobtrace_source_config set enabled=false where kind='aggregator' and enabled`); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if _, err := pool.Exec(ctx, `update linear_job.jobtrace_source_config set enabled=true where source=any($1::text[])`, original); err != nil {
				t.Error(err)
			}
		})
		got := loadEnabledAggregatorSources(ctx, db)
		if len(got) != 0 {
			t.Fatalf("paused feeds were scheduled: %+v", got)
		}
		attempts := 0
		runCtx, cancel := context.WithCancel(ctx)
		defer cancel()
		routeFixtureResponses(t, func(_ *http.Request) (int, string, string) {
			attempts++
			cancel()
			return 503, "text/plain", "fixture halted after first attempt"
		})
		RunAggregatorPoll(runCtx, db)
		if attempts != 0 {
			t.Fatal("scheduled worker contacted a paused source")
		}
	})

	t.Run("policy_exclusion_preserves_source_status", func(t *testing.T) {
		board := company(t, "greenhouse", false, true)
		raw := RawJob{ExternalID: "berlin", Title: "Backend Engineer", Location: "Berlin, Germany", ApplyURL: "https://jobs.example.test/berlin"}
		doPoll := func() {
			t.Helper()
			if err := ProcessCompanyJobs(ctx, db, board, []RawJob{raw}); err != nil {
				t.Fatal(err)
			}
		}
		SetSettings(Settings{Market: MarketGlobal})
		defer SetSettings(Settings{Market: MarketGlobal})
		doPoll()
		var id string
		if err := pool.QueryRow(ctx, "select id::text from linear_job.jobtrace_jobs where company_id=$1 and external_id='berlin'", board).Scan(&id); err != nil {
			t.Fatal(err)
		}
		SetSettings(Settings{Market: MarketUS})
		doPoll()
		var hidden bool
		if err := pool.QueryRow(ctx, "select hidden from linear_job.jobtrace_jobs where id=$1", id).Scan(&hidden); err != nil {
			t.Fatal(err)
		}
		if status(t, id) != "active" || !hidden {
			t.Fatal("filtered posting should be hidden with its active status preserved")
		}
		SetSettings(Settings{Market: MarketGlobal})
		doPoll()
		var count int
		if err := pool.QueryRow(ctx, `select count(*) from linear_job.jobtrace_events where job_id=$1 and kind in ('disappeared','resurrected')`, id).Scan(&count); err != nil {
			t.Fatal(err)
		}
		if err := pool.QueryRow(ctx, "select hidden from linear_job.jobtrace_jobs where id=$1", id).Scan(&hidden); err != nil {
			t.Fatal(err)
		}
		if status(t, id) != "active" || hidden || count != 0 {
			t.Fatalf("expected visibility restored without status events, got %d", count)
		}
	})

	t.Run("changes_are_recorded_on_reopen", func(t *testing.T) {
		board := company(t, "greenhouse", false, true)
		raw := RawJob{ExternalID: "reopen", Title: "Backend Engineer", ApplyURL: "https://jobs.example.test/reopen", ContentHash: "original"}
		poll := func(rows ...RawJob) {
			t.Helper()
			if err := ProcessCompanyJobs(ctx, db, board, rows); err != nil {
				t.Fatal(err)
			}
		}
		poll(raw)
		var id string
		if err := pool.QueryRow(ctx, "select id::text from linear_job.jobtrace_jobs where company_id=$1 and external_id='reopen'", board).Scan(&id); err != nil {
			t.Fatal(err)
		}
		poll()
		raw.Title = "Senior Backend Engineer"
		raw.ContentHash = "changed"
		poll(raw)
		hashAndEvents := func() (string, int, int) {
			t.Helper()
			var hash string
			var reopened, updated int
			if err := pool.QueryRow(ctx, `select j.content_hash,
              (select count(*) from linear_job.jobtrace_events where job_id=j.id and kind='resurrected'),
              (select count(*) from linear_job.jobtrace_events where job_id=j.id and kind='updated')
              from linear_job.jobtrace_jobs j where id=$1`, id).Scan(&hash, &reopened, &updated); err != nil {
				t.Fatal(err)
			}
			return hash, reopened, updated
		}
		hash, reopened, updated := hashAndEvents()
		if status(t, id) != "active" || hash != "changed" || reopened != 1 || updated != 1 {
			t.Fatalf("reopening state %s %d %d", hash, reopened, updated)
		}
		poll(raw)
		hash, reopened, updated = hashAndEvents()
		if hash != "changed" || reopened != 1 || updated != 1 {
			t.Fatalf("following state %s %d %d", hash, reopened, updated)
		}
	})

	t.Run("expiry_rolls_back_if_replacement_cannot_be_promoted", func(t *testing.T) {
		board := company(t, "greenhouse", false, true)
		otherBoard := company(t, "lever", false, true)
		parent := add(t, board, "audit-expiry-promotion-parent", 22)
		child := add(t, otherBoard, "audit-expiry-promotion-child", 1)
		if _, err := pool.Exec(ctx, `update linear_job.jobtrace_jobs set is_canonical=false, canonical_job_id=$2 where id=$1`, child, parent); err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, `
          create function linear_job.audit_block_replacement() returns trigger language plpgsql as $$
          begin
            if new.external_id='audit-expiry-promotion-child' and new.is_canonical and not old.is_canonical then
              raise exception 'fixture could not promote replacement';
            end if;
            return new;
          end $$;
          create trigger audit_block_replacement before update of is_canonical on linear_job.jobtrace_jobs
          for each row execute function linear_job.audit_block_replacement();`); err != nil {
			t.Fatal(err)
		}
		cleanup := func() {
			if _, err := pool.Exec(ctx, `drop trigger if exists audit_block_replacement on linear_job.jobtrace_jobs;
                drop function if exists linear_job.audit_block_replacement()`); err != nil {
				t.Error(err)
			}
		}
		t.Cleanup(cleanup)
		tally, err := ExpireUnseenJobs(ctx, db, 21)
		if err == nil || tally != 0 || status(t, parent) != "active" || status(t, child) != "active" {
			t.Fatalf("expected expiry to roll back and report its promotion error: count %d, error %v", tally, err)
		}
		visible := func() bool {
			t.Helper()
			var canonical bool
			if err := pool.QueryRow(ctx, `select is_canonical from linear_job.jobtrace_jobs where id=$1`, child).Scan(&canonical); err != nil {
				t.Fatal(err)
			}
			return canonical
		}
		if visible() {
			t.Fatal("the failed catalog promotion unexpectedly committed")
		}
		cleanup()
		expire(t)
		if !visible() || status(t, parent) != "gone" {
			t.Fatal("the next expiry did not close and promote together")
		}
	})

	t.Run("conditional_refresh_updates_provenance", func(t *testing.T) {
		board := company(t, "career_jsonld", false, true)
		id := add(t, board, "cached", 2)
		var prior time.Time
		if err := pool.QueryRow(ctx, "select last_seen_at from linear_job.jobtrace_jobs where id=$1", id).Scan(&prior); err != nil {
			t.Fatal(err)
		}
		const tag = `"etag-fixture"`
		if _, err := pool.Exec(ctx, `
           update linear_job.jobtrace_companies set http_etag=$2 where id=$1`,
			board, storedValidator(ingestFilterFingerprint(), prior, tag)); err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, `
          insert into linear_job.jobtrace_job_sources(canonical_job_id,source_job_id,source,company_name,external_id,first_seen_at,last_seen_at)
          values($1,$1,'career_jsonld','Local Fixture','cached',$2,$2)`, id, prior); err != nil {
			t.Fatal(err)
		}
		calls := 0
		stubPublicDNSAndHTTP(t, func(r *http.Request) (*http.Response, error) {
			if r.URL.Path == "/robots.txt" {
				return makeResponse(200, nil, "User-agent: *\nAllow: /\n"), nil
			}
			if r.URL.Path == "/jobs" && r.Header.Get("If-None-Match") == tag {
				calls++
				return makeResponse(304, http.Header{"Etag": []string{tag}}, ""), nil
			}
			return nil, errors.New("fixture expected a conditional request")
		})
		if err := ProcessCompany(ctx, db, board, "career_jsonld", "https://careers.lifecycle-review.com/jobs"); err != nil {
			t.Fatal(err)
		}
		var jobSeen, sightingSeen time.Time
		if err := pool.QueryRow(ctx, `select j.last_seen_at, s.last_seen_at from linear_job.jobtrace_jobs j
          join linear_job.jobtrace_job_sources s on s.source_job_id=j.id where j.id=$1`, id).Scan(&jobSeen, &sightingSeen); err != nil {
			t.Fatal(err)
		}
		if calls != 1 || !jobSeen.After(prior) || !sightingSeen.Equal(jobSeen) {
			t.Fatalf("unexpected sighting timestamps %s and %s (%d)", jobSeen, sightingSeen, calls)
		}
	})
}
