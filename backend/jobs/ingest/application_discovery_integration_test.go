package ingest

import (
	"context"
	"errors"
	"net/http"
	"testing"

	"github.com/jackc/pgx/v5"
)

func TestApplicationDiscoveryQueueAndLifecycle(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	var profile, app1, app2, discovery string
	if err := pool.QueryRow(ctx, `insert into public.profiles(id) values(gen_random_uuid()) returning id::text`).Scan(&profile); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `delete from linear_job.jobtrace_applications where profile_id=$1::uuid`, profile)
		_, _ = pool.Exec(ctx, `delete from public.profiles where id=$1::uuid`, profile)
		_, _ = pool.Exec(ctx, `delete from linear_job.jobtrace_company_discovery where company_key='discovery fixture acme'`)
		_, _ = pool.Exec(ctx, `delete from linear_job.jobtrace_companies where discovered_from='application' and name='Discovery Fixture Acme'`)
	})
	insert := func(dest *string, suffix string) {
		t.Helper()
		if err := pool.QueryRow(ctx, `insert into linear_job.jobtrace_applications
(profile_id,job_title,job_company,status,source_url,canonical_url,capture_payload)
values($1::uuid,'Java Engineer','Discovery Fixture Acme','applied','https://jobs.lever.co/discovery-fixture-acme/'||$2,'https://jobs.lever.co/discovery-fixture-acme/'||$2,'{"companyWebsite":"https://discovery-fixture-acme.example/"}') returning id::text`, profile, suffix).Scan(dest); err != nil {
			t.Fatal(err)
		}
	}
	insert(&app1, "one")
	insert(&app2, "two")
	var count int
	if err := pool.QueryRow(ctx, `select count(distinct discovery_id) from linear_job.jobtrace_application_discovery where application_id in ($1::uuid,$2::uuid)`, app1, app2).Scan(&count); err != nil || count != 1 {
		t.Fatalf("company queue dedupe: %d %v", count, err)
	}
	// Restrict due work to this fixture; this database is disposable.
	if _, err := pool.Exec(ctx, `update linear_job.jobtrace_company_discovery set next_attempt_at=now()+interval '1 day' where company_key<>'discovery fixture acme'`); err != nil {
		t.Fatal(err)
	}
	task, err := claimApplicationDiscovery(ctx, db, true)
	if err != nil {
		t.Fatal(err)
	}
	discovery = task.ID
	if _, err := claimApplicationDiscovery(ctx, db, true); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatalf("leased work reclaimed: %v", err)
	}
	if _, err := pool.Exec(ctx, `update linear_job.jobtrace_company_discovery set lease_until=now()-interval '1 second' where id=$1::uuid`, discovery); err != nil {
		t.Fatal(err)
	}
	recovered, err := claimApplicationDiscovery(ctx, db, true)
	if err != nil || recovered.Token == task.Token {
		t.Fatalf("lease recovery: %+v %v", recovered, err)
	}
	withSettings(t, DefaultSettings())
	withITOnly(t, false)
	body := `[{"id":"one","text":"Java Engineer","hostedUrl":"https://jobs.lever.co/discovery-fixture-acme/one","categories":{"location":"New York, NY"},"descriptionPlain":"Java and Spring development"},{"id":"two","text":"Backend Engineer","hostedUrl":"https://jobs.lever.co/discovery-fixture-acme/two","categories":{"location":"Seattle, WA"},"descriptionPlain":"Distributed systems"}]`
	failed := false
	stubPublicDNSAndHTTP(t, func(r *http.Request) (*http.Response, error) {
		if r.URL.Host == "discovery-fixture-acme.example" {
			if r.URL.Path == "/robots.txt" {
				return makeResponse(200, nil, "User-agent: *\nAllow: /"), nil
			}
			return makeResponse(200, nil, `<title>Discovery Fixture Acme</title><a href="https://jobs.lever.co/discovery-fixture-acme">Careers</a>`), nil
		}
		if r.URL.Host == "api.lever.co" {
			if failed {
				return makeResponse(503, nil, "unavailable"), nil
			}
			return makeResponse(200, nil, body), nil
		}
		return makeResponse(404, nil, "not found"), nil
	})
	board, state, _, err := discoverApplicationCompany(ctx, db, recovered)
	if err != nil || state != "watching" || board == "" {
		t.Fatalf("discover: %s %s %v", board, state, err)
	}
	var careersURL, domain string
	if err := pool.QueryRow(ctx, `select careers_url,domain from linear_job.jobtrace_companies where id=$1::uuid`, board).Scan(&careersURL, &domain); err != nil || careersURL != "https://discovery-fixture-acme.example/" || domain != "discovery-fixture-acme.example" {
		t.Fatalf("employer website was not retained: %s %s %v", careersURL, domain, err)
	}
	if err := pool.QueryRow(ctx, `select count(*) from linear_job.jobtrace_jobs where company_id=$1::uuid`, board).Scan(&count); err != nil || count != 2 {
		t.Fatalf("full board import: %d %v", count, err)
	}
	if _, err := pool.Exec(ctx, `update linear_job.jobtrace_company_discovery set board_id=$2::uuid,state='watching' where id=$1::uuid`, discovery, board); err != nil {
		t.Fatal(err)
	}
	if err := reconcileDiscoveredApplications(ctx, db); err != nil {
		t.Fatal(err)
	}
	var jobID, status string
	if err := pool.QueryRow(ctx, `select job_id::text,status from linear_job.jobtrace_applications where id=$1::uuid`, app1).Scan(&jobID, &status); err != nil || jobID == "" || status != "applied" {
		t.Fatalf("link/stage: %s %s %v", jobID, status, err)
	}
	// An actively tracked board receives hourly checks, but a fresh poll does
	// not add duplicate work to the twenty-minute fast-lane tick.
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `update linear_job.jobtrace_companies set poll_enabled=false where id<>$1::uuid`, board); err != nil {
		t.Fatal(err)
	}
	q := db.Q.WithTx(tx)
	fresh, err := q.ListFastLaneCompanies(ctx)
	if err != nil || len(fresh) != 0 {
		t.Fatalf("fresh board unnecessarily polled: %d %v", len(fresh), err)
	}
	if _, err := tx.Exec(ctx, `update linear_job.jobtrace_companies set last_polled_at=now()-interval '2 hours',last_attempted_at=now()-interval '2 hours' where id=$1::uuid`, board); err != nil {
		t.Fatal(err)
	}
	due, err := q.ListFastLaneCompanies(ctx)
	if err != nil || len(due) != 1 || due[0].ID != board {
		t.Fatalf("tracked board not scheduled: %+v %v", due, err)
	}
	if err := tx.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	// Another capture targeting an already-linked role must not violate the
	// profile/job uniqueness constraint or merge the applicant's history.
	if _, err := pool.Exec(ctx, `update linear_job.jobtrace_applications set job_id=null,
canonical_url='https://www.linkedin.com/jobs/view/fixture-duplicate',source_url='https://www.linkedin.com/jobs/view/fixture-duplicate',
capture_payload=jsonb_build_object('applyUrl','https://jobs.lever.co/discovery-fixture-acme/one') where id=$1::uuid`, app2); err != nil {
		t.Fatal(err)
	}
	if err := reconcileDiscoveredApplications(ctx, db); err != nil {
		t.Fatal(err)
	}
	var unlinked bool
	if err := pool.QueryRow(ctx, `select job_id is null from linear_job.jobtrace_applications where id=$1::uuid`, app2).Scan(&unlinked); err != nil || !unlinked {
		t.Fatalf("duplicate application was silently merged: %v %v", unlinked, err)
	}
	failed = true
	if err := ProcessCompany(ctx, db, board, "lever", "discovery-fixture-acme"); err == nil {
		t.Fatal("failed source reported success")
	}
	if err := pool.QueryRow(ctx, `select status from linear_job.jobtrace_jobs where id=$1::uuid`, jobID).Scan(&status); err != nil || status != "active" {
		t.Fatalf("failure closed role: %s %v", status, err)
	}
	failed = false
	body = `[]`
	if err := ProcessCompany(ctx, db, board, "lever", "discovery-fixture-acme"); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `select j.status from linear_job.jobtrace_applications a join linear_job.jobtrace_jobs j on j.id=a.job_id where a.id=$1::uuid`, app1).Scan(&status); err != nil || status != "gone" {
		t.Fatalf("removal did not reach application: %s %v", status, err)
	}
}

func TestApplicationDiscoverySharesATSRegistrationWithFeeds(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `delete from linear_job.jobtrace_companies where discovered_from='concurrent-discovery-fixture'`)
	})
	results := make(chan error, 2)
	for _, name := range []string{"Discovery Race One", "Discovery Race Two"} {
		go func(name string) {
			_, err := registerDiscoveredBoard(ctx, db, "concurrent-discovery-fixture", discoveredBoard{ref: ATSBoardRef{Provider: "lever", Token: "discovery-race-fixture"}, name: name})
			results <- err
		}(name)
	}
	for range 2 {
		if err := <-results; err != nil {
			t.Fatal(err)
		}
	}
	var count int
	if err := pool.QueryRow(ctx, `select count(*) from linear_job.jobtrace_companies where ats_provider='lever' and board_token='discovery-race-fixture'`).Scan(&count); err != nil || count != 1 {
		t.Fatalf("duplicate board polling: %d %v", count, err)
	}
}
