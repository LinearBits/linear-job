package jobs

import (
	"context"
	"errors"
	"os"
	"slices"
	"strings"
	"testing"
	"unicode/utf8"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestJobReportsAndLinkOutDetailIntegration(t *testing.T) {
	databaseURL := os.Getenv("TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if err := database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	const (
		company  = "7b000000-0000-4000-8000-0000000000c1"
		reporter = "7b000000-0000-4000-8000-0000000000f1"
		second   = "7b000000-0000-4000-8000-0000000000f2"
	)
	cleanup := func() {
		bg := context.Background()
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_jobs where company_id = $1::uuid`, company)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_companies where id = $1::uuid`, company)
		_, _ = pool.Exec(bg, `delete from public.profiles where id in ($1::uuid, $2::uuid)`, reporter, second)
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := pool.Exec(ctx, `insert into public.profiles (id, display_name) values ($1::uuid, 'Reporter'), ($2::uuid, 'Second')`, reporter, second); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token, poll_enabled, auto_created)
values ($1::uuid, 'Report Co', 'builtin-report-co-test', 'builtin', '', false, true)`, company); err != nil {
		t.Fatal(err)
	}
	long := strings.Repeat("Own the billing platform and its on-call rota. ", 30)
	var public, duplicate, clip string
	if err := pool.QueryRow(ctx, `
insert into linear_job.jobtrace_jobs (company_id, external_id, title, apply_url, description, link_out, link_out_url, risk_flags, work_restrictions)
values ($1::uuid, 'public', 'Billing Engineer', 'https://report.example/apply', $2, true, 'https://builtin.com/job/1', array['evergreen_pool'], array['citizenship:us'])
returning id::text`, company, long).Scan(&public); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `
insert into linear_job.jobtrace_jobs (company_id, external_id, title, canonical_job_id, is_canonical)
values ($1::uuid, 'duplicate', 'Billing Engineer', $2::uuid, false) returning id::text`, company, public).Scan(&duplicate); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `
insert into linear_job.jobtrace_jobs (company_id, external_id, title, owner_profile_id)
values ($1::uuid, 'clip', 'Billing Engineer', $2::uuid) returning id::text`, company, second).Scan(&clip); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(database.NewDB(pool))

	detail, err := repo.GetJob(ctx, public)
	if err != nil || detail == nil {
		t.Fatalf("GetJob: %v", err)
	}
	if !detail.LinkOut || detail.LinkOutURL != "https://builtin.com/job/1" || utf8.RuneCountInString(detail.Description) > 501 ||
		!slices.Equal(detail.RiskFlags, []string{"evergreen_pool"}) {
		t.Fatalf("detail link-out %v %q, %d runes, flags %v", detail.LinkOut, detail.LinkOutURL, utf8.RuneCountInString(detail.Description), detail.RiskFlags)
	}
	if !slices.Equal(detail.WorkRestrictions, []string{"citizenship:us"}) {
		t.Fatalf("detail work restrictions = %v", detail.WorkRestrictions)
	}
	stored, err := repo.JobWorkRestrictions(ctx, []string{public, duplicate, "not-a-uuid"})
	if err != nil {
		t.Fatal(err)
	}
	if r := stored[public]; !r.linkOut || !slices.Equal(r.codes, []string{"citizenship:us"}) {
		t.Fatalf("stored restrictions = %+v", stored)
	}
	if r, ok := stored[duplicate]; !ok || r.linkOut || len(r.codes) != 0 || len(stored) != 2 {
		t.Fatalf("stored restrictions = %+v", stored)
	}

	if _, err := repo.ReportJob(ctx, reporter, clip, "scam", ""); !errors.Is(err, errJobReportNotFound) {
		t.Fatalf("report on someone's private clip: %v", err)
	}
	report, err := repo.ReportJob(ctx, reporter, duplicate, "ghost", "No reply in a month")
	if err != nil {
		t.Fatal(err)
	}
	if report.JobID != public {
		t.Fatalf("a duplicate's report landed on %s, want its primary %s", report.JobID, public)
	}
	if _, err := repo.ReportJob(ctx, reporter, public, "closed", ""); err != nil {
		t.Fatal(err)
	}
	var reports int
	var reason string
	if err := pool.QueryRow(ctx, `select count(*), max(reason) from linear_job.jobtrace_job_reports where job_id = $1::uuid`, public).Scan(&reports, &reason); err != nil {
		t.Fatal(err)
	}
	if reports != 1 || reason != "closed" {
		t.Fatalf("one member's reports = %d (%s), want one with the latest reason", reports, reason)
	}
	report, err = repo.ReportJob(ctx, second, public, "scam", "")
	if err != nil {
		t.Fatal(err)
	}
	// evergreen_pool 34 + closed 15 + scam 25.
	if report.GhostScore != 74 {
		t.Fatalf("ghost score after two reports = %d, want 74", report.GhostScore)
	}
	detail, err = repo.GetJob(ctx, public)
	if err != nil || !slices.Contains(detail.RiskFlags, "user_reported") {
		t.Fatalf("flags after two reporters: %v (%v)", detail.RiskFlags, err)
	}

	// The daily cap stops new reports but still lets a member change one.
	var fresh string
	if err := pool.QueryRow(ctx, `
with js as (
  insert into linear_job.jobtrace_jobs (company_id, external_id, title)
  select $1::uuid, 'cap-' || g, 'Billing Engineer' from generate_series(1, $3::int) g
  returning id
), reported as (
  insert into linear_job.jobtrace_job_reports (job_id, profile_id, reason) select id, $2::uuid, 'other' from js
)
insert into linear_job.jobtrace_jobs (company_id, external_id, title)
values ($1::uuid, 'fresh', 'Billing Engineer') returning id::text`, company, reporter, jobReportDailyLimit).Scan(&fresh); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.ReportJob(ctx, reporter, fresh, "ghost", ""); !errors.Is(err, errJobReportLimit) {
		t.Fatalf("report past the daily cap: %v", err)
	}
	if _, err := repo.ReportJob(ctx, reporter, public, "ghost", ""); err != nil {
		t.Fatalf("changing an existing report past the cap: %v", err)
	}
}
