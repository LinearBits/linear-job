package ingest

import (
	"context"
	"strings"
	"testing"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// An old aggregator copy of a role at another apply URL merges into a live
// employer posting without ageing it: the 30-day rule must not hide it.
func TestMergeKeepsTheLivePostingsDatesIntegration(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	const (
		feedCo = "d7000000-0000-4000-8000-0000000000a1"
		atsCo  = "d7000000-0000-4000-8000-0000000000a2"
	)
	cleanup := func() {
		bg := context.Background()
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_jobs where company_id in ($1::uuid, $2::uuid)`, feedCo, atsCo)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_companies where id in ($1::uuid, $2::uuid)`, feedCo, atsCo)
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token, poll_enabled, auto_created)
values ($1::uuid, 'Dates Co', 'dates-merge-feed-test', 'remoteok', '', false, true),
       ($2::uuid, 'Dates Co', 'dates-merge-gh-test', 'greenhouse', 'dates-merge-test', true, false)`, feedCo, atsCo); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-50 * 24 * time.Hour).UTC().Truncate(time.Second)
	if _, err := ProcessCompanyJobsPartial(ctx, db, feedCo, []RawJob{{
		ExternalID: "rk-777001", Title: "Senior Data Engineer", Location: "Remote", Remote: true,
		ApplyURL: "https://remoteok.com/remote-jobs/777001", Description: "Build the data platform.", ContentHash: "dates-feed", PostedAt: old,
	}}); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `update linear_job.jobtrace_jobs set first_seen_at = $2 where company_id = $1::uuid`, feedCo, old); err != nil {
		t.Fatal(err)
	}
	posted := time.Now().Add(-2 * 24 * time.Hour).UTC().Truncate(time.Second)
	if _, err := ProcessCompanyJobsPartial(ctx, db, atsCo, []RawJob{{
		ExternalID: "gh-777001", Title: "Senior Data Engineer", Location: "Remote", Remote: true,
		ApplyURL: "https://boards.greenhouse.io/dates-merge/jobs/777001", Description: "Build the data platform, with on-call.", ContentHash: "dates-gh",
		PostedAt: posted,
	}}); err != nil {
		t.Fatal(err)
	}
	var canonical, feedMerged bool
	var firstSeen, postedAt time.Time
	if err := pool.QueryRow(ctx, `
select j.is_canonical, j.first_seen_at, j.posted_at,
       exists(select 1 from linear_job.jobtrace_jobs f where f.company_id = $2::uuid and f.canonical_job_id = j.id)
from linear_job.jobtrace_jobs j where j.company_id = $1::uuid and j.external_id = 'gh-777001'`, atsCo, feedCo).Scan(&canonical, &firstSeen, &postedAt, &feedMerged); err != nil {
		t.Fatal(err)
	}
	if !canonical || !feedMerged {
		t.Fatalf("the board posting should absorb the feed copy: canonical %v, merged %v", canonical, feedMerged)
	}
	if time.Since(firstSeen) > 24*time.Hour || !postedAt.Equal(posted) {
		t.Fatalf("live posting aged by the feed copy: first seen %s ago, posted %s", time.Since(firstSeen).Round(time.Hour), postedAt)
	}
}

// A board that answers 304 after its roles were marked unverified lists them
// again: they are active, with a resurrected event, so expire leaves them.
func TestUnchangedListingRevivesUnverifiedRolesIntegration(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	const company = "d7000000-0000-4000-8000-0000000000b1"
	cleanup := func() {
		bg := context.Background()
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_events where job_id in (select id from linear_job.jobtrace_jobs where company_id = $1::uuid)`, company)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_jobs where company_id = $1::uuid`, company)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_companies where id = $1::uuid`, company)
	}
	cleanup()
	t.Cleanup(cleanup)
	listedAt := time.Now().Add(-10 * 24 * time.Hour).UTC()
	if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token, poll_enabled, auto_created)
values ($1::uuid, 'Recovered Board', 'touch-recovered-test', 'greenhouse', 'touch-recovered', true, false)`, company); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_jobs (company_id, external_id, title, last_seen_at, first_seen_at, status)
values ($1::uuid, 'listed', 'Backend Engineer', $2, $2, 'unverified'),
       ($1::uuid, 'dropped', 'Backend Engineer', $2::timestamptz - interval '5 days', $2::timestamptz - interval '5 days', 'unverified'),
       ($1::uuid, 'closed', 'Backend Engineer', $2, $2, 'gone')`, company, listedAt); err != nil {
		t.Fatal(err)
	}
	companyID, _ := database.ParseUUID(company)
	if err := touchUnchangedListing(ctx, db, companyID, listedAt, "etag-1", ""); err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	rows, err := pool.Query(ctx, `
select j.external_id, j.status || case when exists(select 1 from linear_job.jobtrace_events e where e.job_id = j.id and e.kind = 'resurrected') then '+resurrected' else '' end
from linear_job.jobtrace_jobs j where j.company_id = $1::uuid`, company)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var key, status string
		if err := rows.Scan(&key, &status); err != nil {
			t.Fatal(err)
		}
		got[key] = status
	}
	rows.Close()
	for key, want := range map[string]string{"listed": "active+resurrected", "dropped": "unverified", "closed": "gone"} {
		if got[key] != want {
			t.Errorf("%s = %q, want %q", key, got[key], want)
		}
	}
}

// Rows stored before excerpts and requirement codes: a link-out source's full
// text is read for requirements and then cut; another source's restricted
// row gets its codes; an employer's own posting is never cut.
func TestPostingContentBackfillIntegration(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	const (
		jsearchCo = "d7000000-0000-4000-8000-0000000000c1"
		boardCo   = "d7000000-0000-4000-8000-0000000000c2"
	)
	cleanup := func() {
		bg := context.Background()
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_jobs where company_id in ($1::uuid, $2::uuid)`, jsearchCo, boardCo)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_companies where id in ($1::uuid, $2::uuid)`, jsearchCo, boardCo)
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token, poll_enabled, auto_created)
values ($1::uuid, 'Backfill Co', 'content-backfill-jsearch-test', 'jsearch', '', false, true),
       ($2::uuid, 'Backfill Co', 'content-backfill-gh-test', 'greenhouse', 'content-backfill', true, false)`, jsearchCo, boardCo); err != nil {
		t.Fatal(err)
	}
	full := strings.Repeat("You will design secure systems for our federal customers. ", 12) +
		"U.S. citizenship is required. An active Top Secret clearance is required."
	if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_jobs (company_id, external_id, title, description, apply_url, sponsorship_details, status)
values ($1::uuid, 'copied', 'Security Engineer', $3, 'https://jobs.example.test/copied', 'no_sponsorship_clearance', 'active'),
       ($2::uuid, 'own', 'Security Engineer', $3, 'https://boards.greenhouse.io/content-backfill/jobs/1', 'no_sponsorship_clearance', 'active'),
       ($2::uuid, 'plain', 'Security Engineer', 'No requirements here.', 'https://boards.greenhouse.io/content-backfill/jobs/2', '', 'active')`,
		jsearchCo, boardCo, full); err != nil {
		t.Fatal(err)
	}
	if _, err := BackfillPostingContent(ctx, db); err != nil {
		t.Fatal(err)
	}
	type row struct {
		linkOut      bool
		url, text    string
		restrictions []string
	}
	read := func(company, external string) row {
		var r row
		if err := pool.QueryRow(ctx, `
select link_out, link_out_url, description, work_restrictions from linear_job.jobtrace_jobs
where company_id = $1::uuid and external_id = $2`, company, external).Scan(&r.linkOut, &r.url, &r.text, &r.restrictions); err != nil {
			t.Fatal(err)
		}
		return r
	}
	copied := read(jsearchCo, "copied")
	if !copied.linkOut || copied.url != "https://jobs.example.test/copied" || copied.text != Excerpt(full) ||
		strings.Join(copied.restrictions, ",") != "citizenship:us,clearance" {
		t.Fatalf("link-out row = %+v", copied)
	}
	own := read(boardCo, "own")
	if own.linkOut || own.text != full || strings.Join(own.restrictions, ",") != "citizenship:us,clearance" {
		t.Fatalf("employer row = link_out %v, %d chars, %v", own.linkOut, len(own.text), own.restrictions)
	}
	if plain := read(boardCo, "plain"); plain.linkOut || len(plain.restrictions) != 0 {
		t.Fatalf("plain row = %+v", plain)
	}
	if n, err := BackfillPostingContent(ctx, db); err != nil || n != 0 {
		t.Fatalf("second pass changed %d rows (%v), want none", n, err)
	}
}
