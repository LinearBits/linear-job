package ingest

import (
	"context"
	"testing"
	"time"
)

// TestIngestWritesFilterSafeDataIntegration upserts postings the way the
// pollers do and checks the fields the board filters on: the remote flag
// follows the work mode, a posted date never moves later or past first seen,
// a mislabeled pay unit is read as yearly, and an old posting found late is
// not "fresh".
func TestIngestWritesFilterSafeDataIntegration(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	const companyID = "d4000000-0000-4000-8000-0000000000b1"
	cleanup := func() {
		bg := context.Background()
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_jobs where company_id = $1::uuid`, companyID)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_companies where id = $1::uuid`, companyID)
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token, poll_enabled, auto_created)
values ($1::uuid, 'Repair Co', 'repair-co-ingest-test', 'greenhouse', 'repair-co-test', true, false)`, companyID); err != nil {
		t.Fatal(err)
	}

	now := time.Now()
	jobs := []RawJob{
		{ExternalID: "hybrid-flagged-remote", Title: "Backend Engineer", Location: "Remote or Hybrid - New York, NY", Remote: true, WorkMode: "Hybrid", ApplyURL: "https://example.test/1"},
		{ExternalID: "remote-at-a-city", Title: "Platform Engineer", Location: "New York, NY", WorkMode: "Remote", ApplyURL: "https://example.test/2"},
		{ExternalID: "posted-two-days-ago", Title: "Data Engineer", Location: "Austin, TX", PostedAt: now.Add(-48 * time.Hour), ApplyURL: "https://example.test/3"},
		{ExternalID: "no-posted-date", Title: "Site Reliability Engineer", Location: "Austin, TX", ApplyURL: "https://example.test/4"},
		{ExternalID: "weekly-label-annual-pay", Title: "Staff Engineer", Location: "Seattle, WA", SalaryMin: 80000, SalaryMax: 100000, SalaryCurrency: "USD", SalaryUnit: "week", ApplyURL: "https://example.test/5"},
		{ExternalID: "posted-long-ago", Title: "Frontend Engineer", Location: "Denver, CO", PostedAt: now.Add(-100 * 24 * time.Hour), ApplyURL: "https://example.test/6"},
		{ExternalID: "future-date", Title: "QA Engineer", Location: "Denver, CO", PostedAt: now.Add(72 * time.Hour), ApplyURL: "https://example.test/7"},
	}
	if _, err := ProcessCompanyJobsPartial(ctx, db, companyID, jobs); err != nil {
		t.Fatal(err)
	}

	type row struct {
		remote   bool
		workMode string
		posted   *time.Time
		first    time.Time
		unit     string
		salMax   *int
		ghost    int
	}
	read := func(extID string) row {
		t.Helper()
		var r row
		if err := pool.QueryRow(ctx, `
select remote, work_mode, posted_at, first_seen_at, comp_unit, salary_max, ghost_score
from linear_job.jobtrace_jobs where company_id = $1::uuid and external_id = $2`, companyID, extID).
			Scan(&r.remote, &r.workMode, &r.posted, &r.first, &r.unit, &r.salMax, &r.ghost); err != nil {
			t.Fatalf("%s: %v", extID, err)
		}
		return r
	}

	if r := read("hybrid-flagged-remote"); r.workMode != "hybrid" || r.remote {
		t.Errorf("hybrid workplace = (%q, remote=%v), want (hybrid, false)", r.workMode, r.remote)
	}
	if r := read("remote-at-a-city"); r.workMode != "remote" || !r.remote {
		t.Errorf("remote workplace = (%q, remote=%v), want (remote, true)", r.workMode, r.remote)
	}
	if r := read("weekly-label-annual-pay"); r.unit != "year" || r.salMax == nil || *r.salMax != 100000 {
		t.Errorf("weekly-labelled pay = unit %q salary_max %v, want year 100000", r.unit, r.salMax)
	}
	if r := read("posted-long-ago"); r.ghost < 60 {
		t.Errorf("posted 100 days ago, found today: ghost %d, want stale (>= 60)", r.ghost)
	}
	if r := read("future-date"); r.posted == nil || r.posted.After(time.Now()) {
		t.Errorf("future posted date stored as %v, want clamped to now", r.posted)
	}

	// Age the rows as if they were found five days ago, then fetch again with
	// the feed reporting "posted now" (a relative label re-read).
	if _, err := pool.Exec(ctx, `
update linear_job.jobtrace_jobs set first_seen_at = now() - interval '5 days'
where company_id = $1::uuid`, companyID); err != nil {
		t.Fatal(err)
	}
	refetch := []RawJob{jobs[2], jobs[3]}
	refetch[0].PostedAt = time.Now()
	refetch[1].PostedAt = time.Now()
	if _, err := ProcessCompanyJobsPartial(ctx, db, companyID, refetch); err != nil {
		t.Fatal(err)
	}
	if r := read("posted-two-days-ago"); r.posted == nil || time.Since(*r.posted) < 47*time.Hour {
		t.Errorf("re-stamped posted date moved later: %v", r.posted)
	}
	if r := read("no-posted-date"); r.posted == nil || r.posted.After(r.first.Add(time.Second)) {
		t.Errorf("first reported posted date %v is later than first seen %v", r.posted, r.first)
	}
}
