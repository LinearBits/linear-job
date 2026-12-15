//go:build integration

package ingest

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func TestCompanyDiscoveryWorkerRegression(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	original := CurrentSettings()
	persisted, err := LoadSettings(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = SaveSettings(ctx, db, persisted, ""); SetSettings(original) })
	// Scheduled fixture scans should only claim rows from the current scenario.
	if _, err := pool.Exec(ctx, `update linear_job.jobtrace_company_discovery set next_attempt_at=now()+interval '7 days'`); err != nil {
		t.Fatal(err)
	}
	add := func(t *testing.T, name, site string, attempts, days int) string {
		t.Helper()
		var id string
		if err := pool.QueryRow(ctx, `insert into linear_job.jobtrace_company_discovery(company_key,company_name,website_url,state,attempts,next_attempt_at)
          values(lower($1),$1,$2,'queued',$3,now()) returning id::text`, name, site, attempts).Scan(&id); err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, `insert into linear_job.jobtrace_discovery_observations(discovery_id,source,sample_url,last_seen_at)
         values($1,'arbeitnow','https://feed.example.test/sample',now()-$2::int*interval '1 day')`, id, days); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if _, err := pool.Exec(ctx, `delete from linear_job.jobtrace_company_discovery where id=$1`, id); err != nil {
				t.Error(err)
			}
		})
		return id
	}
	policy := func(t *testing.T, enabled bool) {
		t.Helper()
		if _, err := SaveSettings(ctx, db, Settings{Market: MarketGlobal, AutoDiscoverBoards: enabled}, ""); err != nil {
			t.Fatal(err)
		}
	}
	status := func(t *testing.T, id string) (string, int) {
		t.Helper()
		var state string
		var attempts int
		if err := pool.QueryRow(ctx, `select state,attempts from linear_job.jobtrace_company_discovery where id=$1`, id).Scan(&state, &attempts); err != nil {
			t.Fatal(err)
		}
		return state, attempts
	}
	cleanApplicationBoard := func(t *testing.T, name string) {
		t.Cleanup(func() {
			if _, err := pool.Exec(ctx, `with removed_board as (
  delete from linear_job.jobtrace_companies where name=$1 and discovered_from='application' returning canonical_company_id
)
delete from linear_job.companies c using removed_board b where c.id=b.canonical_company_id and c.normalized_name=$2`,
				name, CompanyNormalizedKey(name)); err != nil {
				t.Error(err)
			}
		})
	}
	const validURL = "https://boards.greenhouse.io/company-discovery-health-fixture"

	t.Run("operator_queued_work_is_eligible_after_source_evidence_ages", func(t *testing.T) {
		id := add(t, "Fixture Aged Evidence", validURL, 0, 31)
		if _, err := claimApplicationDiscovery(ctx, db, true); !errors.Is(err, pgx.ErrNoRows) {
			t.Fatalf("expired evidence was claimed: %v", err)
		}
		if state, n := status(t, id); state != "queued" || n != 0 {
			t.Fatalf("unexpected state %s/%d", state, n)
		}
		if _, err := pool.Exec(ctx, `update linear_job.jobtrace_company_discovery set manual_requested=true where id=$1`, id); err != nil {
			t.Fatal(err)
		}
		d, err := claimApplicationDiscovery(ctx, db, false)
		if err != nil || d.ID != id {
			t.Fatalf("operator request could not claim: %v", err)
		}
	})
	t.Run("explicit_checks_run_with_automatic_discovery_off", func(t *testing.T) {
		suffix := uuid.NewString()[:16]
		name := "Fixture Explicit Queue " + suffix
		id := add(t, name, validURL+"-"+suffix, 0, 1)
		cleanApplicationBoard(t, name)
		calls := 0
		stubPublicDNSAndHTTP(t, func(r *http.Request) (*http.Response, error) {
			calls++
			return makeResponse(503, nil, "maintenance"), nil
		})
		policy(t, false)
		runApplicationDiscovery(ctx, db)
		if state, n := status(t, id); state != "queued" || n != 0 || calls != 0 {
			t.Fatalf("unexpected active behavior: %s/%d calls=%d", state, n, calls)
		}
		if _, err := pool.Exec(ctx, "update linear_job.jobtrace_company_discovery set manual_requested=true where id=$1", id); err != nil {
			t.Fatal(err)
		}
		runApplicationDiscovery(ctx, db)
		if state, n := status(t, id); state != "retry" || n != 1 || calls == 0 {
			t.Fatalf("operator check did not run: %s/%d calls=%d", state, n, calls)
		}
	})
	t.Run("publisher_careers_evidence_is_checked", func(t *testing.T) {
		name := "Fixture Publisher Site " + uuid.NewString()[:16]
		id := add(t, name, "", 0, 0)
		cleanApplicationBoard(t, name)
		host := "publisher-" + id + ".test"
		site := "https://" + host + "/careers"
		if _, err := pool.Exec(ctx, `update linear_job.jobtrace_discovery_observations set sample_url=$2 where discovery_id=$1`, id, site); err != nil {
			t.Fatal(err)
		}
		careersRequests := 0
		stubPublicDNSAndHTTP(t, func(r *http.Request) (*http.Response, error) {
			if r.URL.Host == "www.wikidata.org" {
				return makeResponse(200, nil, `{"search":[]}`), nil
			}
			if r.URL.Host == host {
				if r.URL.Path == "/robots.txt" {
					return makeResponse(200, nil, "User-agent: *\nAllow: /\n"), nil
				}
				if r.URL.Path == "/careers" {
					careersRequests++
					return makeResponse(200, nil, fmt.Sprintf(`<html><head><title>%[1]s | Open roles</title></head><script type="application/ld+json">
                     {"@context":"https://schema.org","@type":"JobPosting","title":"Backend Engineer",
                     "url":"https://%[2]s/jobs/1","jobLocationType":"TELECOMMUTE",
                     "hiringOrganization":{"@type":"Organization","name":"%[1]s"}}
                   </script></html>`, name, host)), nil
				}
			}
			return makeResponse(404, nil, ""), nil
		})
		d := applicationDiscovery{ID: id, Name: name, Token: uuid.NewString()}
		candidates, err := applicationCareerCandidates(ctx, db, d)
		if err != nil || len(candidates) != 1 || candidates[0] != site {
			t.Fatalf("unexpected candidates %v %v", candidates, err)
		}
		board, state, summary, err := discoverApplicationCompany(ctx, db, d)
		if err != nil || state != "watching" || board == "" || careersRequests == 0 {
			t.Fatalf("publisher discovery failed: board=%q state=%q summary=%q careers requests=%d error=%v", board, state, summary, careersRequests, err)
		}
	})
	t.Run("failed_initial_poll_is_retried", func(t *testing.T) {
		suffix := uuid.NewString()[:16]
		name := "Fixture First Poll Failure " + suffix
		site := "https://boards.greenhouse.io/company-discovery-first-failure-fixture-" + suffix
		id := add(t, name, site, 0, 1)
		cleanApplicationBoard(t, name)
		calls := 0
		stubPublicDNSAndHTTP(t, func(r *http.Request) (*http.Response, error) {
			calls++
			return makeResponse(503, nil, "maintenance"), nil
		})
		policy(t, true)
		runApplicationDiscovery(ctx, db)
		var b string
		if err := pool.QueryRow(ctx, `select board_id::text from linear_job.jobtrace_company_discovery where id=$1`, id).Scan(&b); err != nil {
			t.Fatal(err)
		}
		if state, n := status(t, id); state != "retry" || n != 1 || calls == 0 {
			t.Fatalf("first failure did not persist %s/%d calls=%d", state, n, calls)
		}
		before := calls
		// The operator button with unchanged website schedules this same stored board immediately.
		if _, err := pool.Exec(ctx, `update linear_job.jobtrace_company_discovery set next_attempt_at=now(),state='queued',attempts=0 where id=$1`, id); err != nil {
			t.Fatal(err)
		}
		runApplicationDiscovery(ctx, db)
		if state, _ := status(t, id); state != "retry" || calls <= before {
			t.Fatalf("the never-successful board was not retried: %s, before %d now %d", state, before, calls)
		}
		var lastStatus string
		var neverSuccessful bool
		if err := pool.QueryRow(ctx, `select last_poll_status,last_polled_at is null from linear_job.jobtrace_companies where id=$1`, b).
			Scan(&lastStatus, &neverSuccessful); err != nil || lastStatus != "error" || !neverSuccessful {
			t.Fatalf("unexpected board health %q %t %v", lastStatus, neverSuccessful, err)
		}
	})
	t.Run("temporary_website_errors_keep_the_candidate_for_retry", func(t *testing.T) {
		const site = "https://maintenance-company.example.test/careers"
		id := add(t, "Fixture Website Maintenance", site, 5, 1)
		stubPublicDNSAndHTTP(t, func(r *http.Request) (*http.Response, error) {
			return makeResponse(503, nil, "maintenance"), nil
		})
		policy(t, true)
		runApplicationDiscovery(ctx, db)
		var state, website, detail string
		var delayed bool
		if err := pool.QueryRow(ctx, `select state,website_url,last_error,next_attempt_at>now()+interval '8 days'
         from linear_job.jobtrace_company_discovery where id=$1`, id).Scan(&state, &website, &detail, &delayed); err != nil {
			t.Fatal(err)
		}
		if state != "retry" || website != site || delayed || !strings.Contains(detail, "503") {
			t.Fatalf("expected a bounded retry after the temporary error: state %s, delayed %t, detail %q", state, delayed, detail)
		}
	})
}
