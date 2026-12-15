package ingest

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5/pgxpool"
)

// identityFixture is a member with a résumé, a saved search and a report
// pointing at one posting.
type identityFixture struct {
	profile, resume, search string
}

func newIdentityFixture(t *testing.T, pool *pgxpool.Pool, profile string) identityFixture {
	t.Helper()
	ctx := context.Background()
	f := identityFixture{profile: profile}
	if _, err := pool.Exec(ctx, `insert into public.profiles (id, display_name) values ($1::uuid, 'Identity Test') on conflict (id) do nothing`, profile); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `insert into linear_job.resumes (owner_profile_id, title) values ($1::uuid, 'Identity résumé') returning id::text`, profile).Scan(&f.resume); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `insert into linear_job.jobtrace_saved_searches (profile_id, name) values ($1::uuid, 'Identity search') returning id::text`, profile).Scan(&f.search); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		bg := context.Background()
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_saved_searches where profile_id = $1::uuid`, profile)
		_, _ = pool.Exec(bg, `delete from linear_job.resumes where owner_profile_id = $1::uuid`, profile)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_job_reports where profile_id = $1::uuid`, profile)
		_, _ = pool.Exec(bg, `delete from public.profiles where id = $1::uuid`, profile)
	})
	return f
}

func (f identityFixture) attach(t *testing.T, pool *pgxpool.Pool, jobID string) {
	t.Helper()
	ctx := context.Background()
	for _, stmt := range []struct {
		sql   string
		owner string
	}{
		{`insert into linear_job.jobtrace_match_scores (resume_id, job_id, score) values ($1::uuid, $2::uuid, 77)`, f.resume},
		{`insert into linear_job.jobtrace_saved_search_hits (search_id, job_id, score) values ($1::uuid, $2::uuid, 77)`, f.search},
		{`insert into linear_job.jobtrace_job_reports (profile_id, job_id, reason) values ($1::uuid, $2::uuid, 'ghost')`, f.profile},
	} {
		if _, err := pool.Exec(ctx, stmt.sql, stmt.owner, jobID); err != nil {
			t.Fatalf("%s: %v", stmt.sql, err)
		}
	}
}

// identityOf reports where the fixture's score, alert and report live.
func (f identityFixture) identityOf(t *testing.T, pool *pgxpool.Pool, jobID string) (score, hit, report bool) {
	t.Helper()
	if err := pool.QueryRow(context.Background(), `
select exists(select 1 from linear_job.jobtrace_match_scores where resume_id = $1::uuid and job_id = $2::uuid and score = 77),
       exists(select 1 from linear_job.jobtrace_saved_search_hits where search_id = $3::uuid and job_id = $2::uuid),
       exists(select 1 from linear_job.jobtrace_job_reports where profile_id = $4::uuid and job_id = $2::uuid)`,
		f.resume, jobID, f.search, f.profile).Scan(&score, &hit, &report); err != nil {
		t.Fatal(err)
	}
	return score, hit, report
}

func TestMergeKeepsIdentityIntegration(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	const (
		aggCo   = "d5000000-0000-4000-8000-0000000000a1"
		atsCo   = "d5000000-0000-4000-8000-0000000000a2"
		profile = "d5000000-0000-4000-8000-0000000000f1"
	)
	cleanup := func() {
		bg := context.Background()
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_jobs where company_id in ($1::uuid, $2::uuid)`, aggCo, atsCo)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_companies where id in ($1::uuid, $2::uuid)`, aggCo, atsCo)
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token, poll_enabled, auto_created)
values ($1::uuid, 'Identity Co', 'identity-merge-agg-test', 'remoteok', '', false, true),
       ($2::uuid, 'Identity Co', 'identity-merge-gh-test', 'greenhouse', 'identity-merge-test', true, false)`, aggCo, atsCo); err != nil {
		t.Fatal(err)
	}
	fixture := newIdentityFixture(t, pool, profile)

	applyURL := "https://boards.greenhouse.io/identity-merge/jobs/555001"
	posted := time.Now().Add(-20 * 24 * time.Hour).UTC().Truncate(time.Second)
	if _, err := ProcessCompanyJobsPartial(ctx, db, aggCo, []RawJob{{
		ExternalID: "rk-555001", Title: "Staff Platform Engineer", Location: "Remote", Remote: true,
		ApplyURL: applyURL + "?utm_source=remoteok", Description: "Run the platform team.", ContentHash: "identity-agg", PostedAt: posted,
	}}); err != nil {
		t.Fatal(err)
	}
	var aggID string
	if err := pool.QueryRow(ctx, `
update linear_job.jobtrace_jobs set first_seen_at = now() - interval '30 days', work_restrictions = '{citizenship:us}'
where company_id = $1::uuid and external_id = 'rk-555001' returning id::text`, aggCo).Scan(&aggID); err != nil {
		t.Fatal(err)
	}
	fixture.attach(t, pool, aggID)

	if _, err := ProcessCompanyJobsPartial(ctx, db, atsCo, []RawJob{{
		ExternalID: "gh-555001", Title: "Staff Platform Engineer", Location: "Remote", Remote: true,
		ApplyURL: applyURL, Description: "Run the platform team, with on-call and planning.", ContentHash: "identity-gh",
		PostedAt: time.Now().Add(-2 * 24 * time.Hour),
	}}); err != nil {
		t.Fatal(err)
	}
	var ghID string
	var canonical bool
	var firstSeen, postedAt time.Time
	var restrictions []string
	if err := pool.QueryRow(ctx, `
select id::text, is_canonical, first_seen_at, posted_at, work_restrictions from linear_job.jobtrace_jobs
where company_id = $1::uuid and external_id = 'gh-555001'`, atsCo).Scan(&ghID, &canonical, &firstSeen, &postedAt, &restrictions); err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(restrictions, "citizenship:us") {
		t.Fatalf("winner work_restrictions = %v, want the merged row's citizenship:us", restrictions)
	}
	if !canonical {
		t.Fatal("the direct board posting should win the cluster")
	}
	if age := time.Since(firstSeen); age < 29*24*time.Hour {
		t.Fatalf("winner first_seen_at restarted: %s ago", age.Round(time.Hour))
	}
	if !postedAt.Equal(posted) {
		t.Fatalf("winner posted_at = %s, want the earliest %s", postedAt, posted)
	}
	if score, hit, report := fixture.identityOf(t, pool, ghID); !score || !hit || !report {
		t.Fatalf("winner identity: score %v, alert %v, report %v", score, hit, report)
	}
	if score, hit, _ := fixture.identityOf(t, pool, aggID); score || hit {
		t.Fatalf("loser keeps score %v and alert %v, want both moved", score, hit)
	}
}

func TestExpireClosesStrandedPostingsIntegration(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	const (
		deadBoard    = "d6000000-0000-4000-8000-000000000001"
		removedBoard = "d6000000-0000-4000-8000-000000000002"
		pausedBoard  = "d6000000-0000-4000-8000-000000000003"
		employerCo   = "d6000000-0000-4000-8000-000000000004"
		captureCo    = "d6000000-0000-4000-8000-000000000005"
		liveBoard    = "d6000000-0000-4000-8000-000000000006"
		profile      = "d6000000-0000-4000-8000-0000000000f1"
	)
	ids := []string{deadBoard, removedBoard, pausedBoard, employerCo, captureCo, liveBoard}
	cleanup := func() {
		bg := context.Background()
		for _, id := range ids {
			_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_events where job_id in (select id from linear_job.jobtrace_jobs where company_id = $1::uuid)`, id)
			_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_jobs where company_id = $1::uuid`, id)
			_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_companies where id = $1::uuid`, id)
		}
	}
	cleanup()
	t.Cleanup(cleanup)
	fixture := newIdentityFixture(t, pool, profile)
	if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token, auto_created, poll_enabled, last_polled_at, last_poll_status, consecutive_failures, last_error)
values ($1::uuid, 'Dead Board', 'lifecycle-dead-test', 'greenhouse', 'lifecycle-dead', false, true, now() - interval '10 days', 'ok', 0, null),
       ($2::uuid, 'Removed Board', 'lifecycle-removed-test', 'greenhouse', 'lifecycle-removed', false, true, now() - interval '10 days', 'error', 6,
        'greenhouse HTTP 404 from https://boards-api.greenhouse.io/v1/boards/lifecycle-removed/jobs'),
       ($3::uuid, 'Paused Board', 'lifecycle-paused-test', 'lever', 'lifecycle-paused', false, false, now() - interval '60 days', 'ok', 0, null),
       ($4::uuid, 'Employer Co', 'lifecycle-employer-test', 'manual', 'lifecycle-employer', false, false, null, 'ok', 0, null),
       ($5::uuid, 'Capture Co', 'lifecycle-capture-test', 'extension', '', false, false, null, 'ok', 0, null),
       ($6::uuid, 'Live Board', 'lifecycle-live-test', 'greenhouse', 'lifecycle-live', false, true, now(), 'ok', 0, null)`,
		deadBoard, removedBoard, pausedBoard, employerCo, captureCo, liveBoard); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_jobs (company_id, external_id, title, last_seen_at, first_seen_at, status, owner_profile_id)
values ($1::uuid, 'stale', 'Backend Engineer', now() - interval '50 days', now() - interval '80 days', 'active', null),
       ($1::uuid, 'recent', 'Backend Engineer', now() - interval '30 days', now() - interval '80 days', 'active', null),
       ($1::uuid, 'clip', 'Backend Engineer', now() - interval '90 days', now() - interval '90 days', 'active', $7::uuid),
       ($2::uuid, 'stale', 'Backend Engineer', now() - interval '50 days', now() - interval '80 days', 'active', null),
       ($3::uuid, 'stale', 'Backend Engineer', now() - interval '50 days', now() - interval '80 days', 'active', null),
       ($4::uuid, 'stale', 'Backend Engineer', now() - interval '90 days', now() - interval '90 days', 'active', null),
       ($5::uuid, 'stale', 'Backend Engineer', now() - interval '90 days', now() - interval '90 days', 'active', null),
       ($6::uuid, 'revived', 'Backend Engineer', now() - interval '30 days', now() - interval '80 days', 'unverified', null),
       ($6::uuid, 'sibling', 'Backend Engineer', now(), now() - interval '5 days', 'active', null)`,
		deadBoard, removedBoard, pausedBoard, employerCo, captureCo, liveBoard, profile); err != nil {
		t.Fatal(err)
	}
	// The dead board's stale posting is a cluster primary with a live sibling.
	var primary, sibling string
	if err := pool.QueryRow(ctx, `select id::text from linear_job.jobtrace_jobs where company_id = $1::uuid and external_id = 'stale'`, deadBoard).Scan(&primary); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `
update linear_job.jobtrace_jobs set canonical_job_id = $1::uuid, is_canonical = false
where company_id = $2::uuid and external_id = 'sibling' returning id::text`, primary, liveBoard).Scan(&sibling); err != nil {
		t.Fatal(err)
	}
	fixture.attach(t, pool, primary)

	if _, err := ExpireUnseenJobs(ctx, db, 21); err != nil {
		t.Fatal(err)
	}
	rows, err := pool.Query(ctx, `
select c.slug || '/' || j.external_id, j.status,
       coalesce((select e.payload->>'reason' from linear_job.jobtrace_events e
                 where e.job_id = j.id and e.kind = 'disappeared' order by e.id desc limit 1), '')
from linear_job.jobtrace_jobs j join linear_job.jobtrace_companies c on c.id = j.company_id
where c.id = any($1::uuid[])`, ids)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for rows.Next() {
		var key, status, reason string
		if err := rows.Scan(&key, &status, &reason); err != nil {
			t.Fatal(err)
		}
		if reason != "" {
			status += "+" + reason
		}
		got[key] = status
	}
	rows.Close()
	want := map[string]string{
		"lifecycle-dead-test/stale":     "unverified+source_unverifiable",
		"lifecycle-dead-test/recent":    "active",
		"lifecycle-dead-test/clip":      "active",
		"lifecycle-removed-test/stale":  "gone+source_removed",
		"lifecycle-paused-test/stale":   "unverified+source_unverifiable",
		"lifecycle-employer-test/stale": "active",
		"lifecycle-capture-test/stale":  "active",
		"lifecycle-live-test/revived":   "gone+unseen",
		"lifecycle-live-test/sibling":   "active",
	}
	for key, status := range want {
		if got[key] != status {
			t.Errorf("%s = %q, want %q", key, got[key], status)
		}
	}

	var siblingCanonical bool
	var siblingFirstSeen time.Time
	if err := pool.QueryRow(ctx, `select is_canonical, first_seen_at from linear_job.jobtrace_jobs where id = $1::uuid`, sibling).Scan(&siblingCanonical, &siblingFirstSeen); err != nil {
		t.Fatal(err)
	}
	if !siblingCanonical || time.Since(siblingFirstSeen) < 79*24*time.Hour {
		t.Fatalf("promoted sibling: canonical %v, first seen %s ago", siblingCanonical, time.Since(siblingFirstSeen).Round(time.Hour))
	}
	if score, hit, report := fixture.identityOf(t, pool, sibling); !score || !hit || !report {
		t.Fatalf("promoted sibling identity: score %v, alert %v, report %v", score, hit, report)
	}
	if _, hit, _ := fixture.identityOf(t, pool, primary); hit {
		t.Fatal("the old primary keeps its alert: the daily cap would count it twice")
	}

	// A fresh sighting reopens an unverified posting.
	if _, err := ProcessCompanyJobsPartial(ctx, db, deadBoard, []RawJob{{
		ExternalID: "stale", Title: "Backend Engineer", ApplyURL: "https://boards.greenhouse.io/lifecycle-dead/jobs/1", ContentHash: "lifecycle-stale",
	}}); err != nil {
		t.Fatal(err)
	}
	var status string
	var resurrected bool
	if err := pool.QueryRow(ctx, `
select status, exists(select 1 from linear_job.jobtrace_events e where e.job_id = j.id and e.kind = 'resurrected')
from linear_job.jobtrace_jobs j where id = $1::uuid`, primary).Scan(&status, &resurrected); err != nil {
		t.Fatal(err)
	}
	if status != "active" || !resurrected {
		t.Fatalf("re-sighted unverified posting: status %q, resurrected event %v", status, resurrected)
	}
}

func TestLinkOutAndCredibilityIntegration(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	const (
		builtinCo = "d7000000-0000-4000-8000-000000000001"
		boardCo   = "d7000000-0000-4000-8000-000000000002"
		reporterA = "d7000000-0000-4000-8000-0000000000f1"
		reporterB = "d7000000-0000-4000-8000-0000000000f2"
	)
	cleanup := func() {
		bg := context.Background()
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_jobs where company_id in ($1::uuid, $2::uuid)`, builtinCo, boardCo)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_companies where id in ($1::uuid, $2::uuid)`, builtinCo, boardCo)
	}
	cleanup()
	t.Cleanup(cleanup)
	newIdentityFixture(t, pool, reporterA)
	newIdentityFixture(t, pool, reporterB)
	if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token, poll_enabled, auto_created)
values ($1::uuid, 'Linked Co', 'builtin-linked-co-test', 'builtin', '', false, true),
       ($2::uuid, 'Pool Co', 'credibility-pool-test', 'greenhouse', 'credibility-pool', true, false)`, builtinCo, boardCo); err != nil {
		t.Fatal(err)
	}
	full := strings.Repeat("You will own our billing services and mentor two engineers. ", 15) + "Join our talent pool for future opportunities."
	if _, err := ProcessCompanyJobsPartial(ctx, db, builtinCo, []RawJob{{
		ExternalID: "builtin-1", Title: "Billing Engineer", ApplyURL: "https://linked.example/apply",
		PostingURL: "https://builtin.com/job/billing-engineer/1", ContentHash: "linked-1",
		Description: full + " An active Secret clearance and U.S. citizenship are required.",
	}}); err != nil {
		t.Fatal(err)
	}
	var description, linkURL string
	var linkOut bool
	var flags, restrictions []string
	if err := pool.QueryRow(ctx, `
select description, link_out, link_out_url, risk_flags, work_restrictions from linear_job.jobtrace_jobs
where company_id = $1::uuid and external_id = 'builtin-1'`, builtinCo).Scan(&description, &linkOut, &linkURL, &flags, &restrictions); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(description, "clearance") || strings.Join(restrictions, ",") != "clearance,citizenship:us" {
		t.Fatalf("link-out work_restrictions = %v, want them from the full text", restrictions)
	}
	if !linkOut || linkURL != "https://builtin.com/job/billing-engineer/1" || utf8.RuneCountInString(description) > excerptMaxRunes+1 {
		t.Fatalf("link-out posting stored %d runes, link_out %v, url %q", utf8.RuneCountInString(description), linkOut, linkURL)
	}
	if !slices.Contains(flags, "evergreen_pool") {
		t.Fatalf("risk flags %v miss the full text's talent-pool wording", flags)
	}

	if _, err := ProcessCompanyJobsPartial(ctx, db, boardCo, []RawJob{{
		ExternalID: "pool-1", Title: "Platform Engineer", ApplyURL: "https://boards.greenhouse.io/credibility-pool/jobs/1",
		Description: full, ContentHash: "pool-1",
	}}); err != nil {
		t.Fatal(err)
	}
	var jobID string
	var before int
	if err := pool.QueryRow(ctx, `select id::text, ghost_score from linear_job.jobtrace_jobs where company_id = $1::uuid`, boardCo).Scan(&jobID, &before); err != nil {
		t.Fatal(err)
	}
	if before != 34+12 {
		t.Fatalf("fresh board posting with talent-pool wording and no pay scored %d, want 46", before)
	}
	for _, reporter := range []string{reporterA, reporterB} {
		if _, err := pool.Exec(ctx, `insert into linear_job.jobtrace_job_reports (job_id, profile_id, reason) values ($1::uuid, $2::uuid, 'ghost')`, jobID, reporter); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := RecomputeCredibility(ctx, db, []string{jobID}); err != nil {
		t.Fatal(err)
	}
	var after int
	if err := pool.QueryRow(ctx, `select ghost_score, risk_flags from linear_job.jobtrace_jobs where id = $1::uuid`, jobID).Scan(&after, &flags); err != nil {
		t.Fatal(err)
	}
	if after != before+30 || !slices.Contains(flags, "user_reported") {
		t.Fatalf("after two reports: score %d (want %d), flags %v", after, before+30, flags)
	}
	// The next poll keeps the reports' weight and the user_reported flag.
	if _, err := ProcessCompanyJobsPartial(ctx, db, boardCo, []RawJob{{
		ExternalID: "pool-1", Title: "Platform Engineer", ApplyURL: "https://boards.greenhouse.io/credibility-pool/jobs/1",
		Description: full, ContentHash: "pool-1",
	}}); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `select ghost_score, risk_flags from linear_job.jobtrace_jobs where id = $1::uuid`, jobID).Scan(&after, &flags); err != nil {
		t.Fatal(err)
	}
	if after != before+30 || !slices.Contains(flags, "user_reported") {
		t.Fatalf("after a re-poll: score %d (want %d), flags %v", after, before+30, flags)
	}
}
