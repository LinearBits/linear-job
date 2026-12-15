package ingest

import (
	"context"
	"errors"
	"testing"
	"time"
)

// TestCompanyAndFuzzyDedupeWorkflowIntegration exercises the full end-to-end
// deduplication and company merge lifecycle against a migrated Postgres DB:
//  1. RunDedupeSweep merges same-employer fuzzy duplicates (Jaccard >= 0.85)
//     onto the direct ATS primary and preserves richer compensation fields.
//  2. SplitDuplicateJob detaches the child job and records a permanent exclusion
//     so a subsequent RunDedupeSweep leaves the two jobs separate.
//  3. MergeJobsManual promotes the split job back into canonical / merges on demand.
//  4. FindDuplicateCompanyCandidates detects duplicate employer rows and
//     MergeCompanies consolidates their jobs and suggestions without error.
func TestCompanyAndFuzzyDedupeWorkflowIntegration(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()

	const (
		directCo = "d3100000-0000-4000-8000-0000000000b1"
		aggCo    = "d3100000-0000-4000-8000-0000000000b2"
		jobWin   = "d3200000-0000-4000-8000-0000000000c1"
		jobAgg   = "d3200000-0000-4000-8000-0000000000c2"
	)

	cleanup := func() {
		bg := context.Background()
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_dedupe_exclusions where job_id_a in ($1::uuid, $2::uuid) or job_id_b in ($1::uuid, $2::uuid)`, jobWin, jobAgg)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_jobs where id in ($1::uuid, $2::uuid) or company_id in ($3::uuid, $4::uuid)`, jobWin, jobAgg, directCo, aggCo)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_companies where id in ($1::uuid, $2::uuid)`, directCo, aggCo)
	}
	cleanup()
	t.Cleanup(cleanup)

	if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token, careers_url, poll_enabled, auto_created)
values ($1::uuid, 'Allstate Test', 'allstate-int-direct', 'workday', 'allstate_int.wd5/careers', 'https://www.allstate.com/careers', true, false),
       ($2::uuid, 'Allstate Test', 'allstate-int-remotive', 'remotive', '', '', false, true)`,
		directCo, aggCo,
	); err != nil {
		t.Fatalf("seed companies: %v", err)
	}

	now := time.Now().UTC()
	if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_jobs
  (id, company_id, external_id, title, department, role_category, seniority, employment_type, location, remote, work_mode, apply_url, canonical_apply_url, dedupe_fingerprint, source_priority, is_canonical, status, description, skills, benefits, first_seen_at, last_seen_at)
values
  ($1::uuid, $3::uuid, 'wd-100', 'Staff Distributed Systems Engineer', 'Engineering', 'backend', 'staff', 'full_time', 'Chicago, IL', false, 'hybrid', 'https://allstate.wd5.myworkdayjobs.com/careers/job/100', 'allstate.wd5.myworkdayjobs.com/careers/job/100', 'fp-1', 100, true, 'active', 'Direct ATS posting.', array['go'], '{}', $5, $5),
  ($2::uuid, $4::uuid, 'rem-200', 'Distributed Systems Staff Engineer', 'Engineering', 'backend', 'staff', 'full_time', 'Chicago', false, '', 'https://remotive.com/jobs/200', 'remotive.com/jobs/200', 'fp-2', 50, true, 'active', 'Longer aggregator description with detailed benefits and Go systems scope.', array['go','postgres'], array['401k'], $5, $5)`,
		jobWin, jobAgg, directCo, aggCo, now,
	); err != nil {
		t.Fatalf("seed jobs: %v", err)
	}
	if _, err := pool.Exec(ctx, `update linear_job.jobtrace_jobs set salary_min = 190000, salary_max = 240000, salary_currency = 'USD' where id = $1::uuid`, jobAgg); err != nil {
		t.Fatalf("set agg salary: %v", err)
	}

	// 1. RunDedupeSweep should fuzzy-merge jobAgg onto jobWin and copy salary/benefits.
	report, err := RunDedupeSweep(ctx, db, 500)
	if err != nil {
		t.Fatalf("RunDedupeSweep: %v", err)
	}
	if report.MergedFuzzy < 1 {
		t.Fatalf("expected MergedFuzzy >= 1, got %+v", report)
	}

	var aggIsCanon bool
	var aggCanonID string
	var winSalMin int
	if err := pool.QueryRow(ctx, `select is_canonical, coalesce(canonical_job_id::text, '') from linear_job.jobtrace_jobs where id = $1::uuid`, jobAgg).Scan(&aggIsCanon, &aggCanonID); err != nil {
		t.Fatal(err)
	}
	if aggIsCanon || aggCanonID != jobWin {
		t.Fatalf("expected jobAgg canonical_job_id=%s (is_canonical=false), got (%v, %q)", jobWin, aggIsCanon, aggCanonID)
	}
	if err := pool.QueryRow(ctx, `select coalesce(salary_min, 0) from linear_job.jobtrace_jobs where id = $1::uuid`, jobWin).Scan(&winSalMin); err != nil {
		t.Fatal(err)
	}
	if winSalMin != 190000 {
		t.Fatalf("expected rich salary_min=190000 merged onto winner, got %d", winSalMin)
	}

	// 2. SplitDuplicateJob separates them permanently across subsequent sweeps.
	if err := SplitDuplicateJob(ctx, db, jobWin, jobAgg, "integration_split", "tester"); err != nil {
		t.Fatalf("SplitDuplicateJob: %v", err)
	}
	if _, err := RunDedupeSweep(ctx, db, 500); err != nil {
		t.Fatalf("second RunDedupeSweep: %v", err)
	}
	if err := pool.QueryRow(ctx, `select is_canonical, coalesce(canonical_job_id::text, '') from linear_job.jobtrace_jobs where id = $1::uuid`, jobAgg).Scan(&aggIsCanon, &aggCanonID); err != nil {
		t.Fatal(err)
	}
	if !aggIsCanon || aggCanonID != "" {
		t.Fatalf("expected split job to stay independent after sweep, got (%v, %q)", aggIsCanon, aggCanonID)
	}

	// 3. Manual merge overrides the split exclusion and promotes the chosen winner.
	// An unknown id on either side is ErrJobNotFound, never a silent success.
	const missingJob = "99999999-9999-4999-8999-999999999999"
	if err := MergeJobsManual(ctx, db, jobWin, missingJob); !errors.Is(err, ErrJobNotFound) {
		t.Fatalf("MergeJobsManual(unknown child) = %v, want ErrJobNotFound", err)
	}
	if err := MergeJobsManual(ctx, db, missingJob, jobAgg); !errors.Is(err, ErrJobNotFound) {
		t.Fatalf("MergeJobsManual(unknown winner) = %v, want ErrJobNotFound", err)
	}
	if err := MergeJobsManual(ctx, db, jobWin, jobAgg); err != nil {
		t.Fatalf("MergeJobsManual: %v", err)
	}
	if err := pool.QueryRow(ctx, `select is_canonical, coalesce(canonical_job_id::text, '') from linear_job.jobtrace_jobs where id = $1::uuid`, jobAgg).Scan(&aggIsCanon, &aggCanonID); err != nil {
		t.Fatal(err)
	}
	if aggIsCanon || aggCanonID != jobWin {
		t.Fatalf("expected manual merge to re-link jobAgg to jobWin, got (%v, %q)", aggIsCanon, aggCanonID)
	}

	// 4. Company duplicate detection + merge consolidates aggCo into directCo.
	cands, err := FindDuplicateCompanyCandidates(ctx, db, 50)
	if err != nil {
		t.Fatalf("FindDuplicateCompanyCandidates: %v", err)
	}
	foundPair := false
	for _, c := range cands {
		if c.KeepID == directCo && c.MergeID == aggCo {
			foundPair = true
			break
		}
	}
	if !foundPair {
		t.Fatalf("expected duplicate company pair (%s <- %s) in %+v", directCo, aggCo, cands)
	}
	mergeRes, err := MergeCompanies(ctx, db, directCo, aggCo)
	if err != nil {
		t.Fatalf("MergeCompanies: %v", err)
	}
	if mergeRes.MovedJobs != 1 {
		t.Fatalf("expected MovedJobs=1, got %+v", mergeRes)
	}
	var movedCompanyID string
	if err := pool.QueryRow(ctx, `select company_id::text from linear_job.jobtrace_jobs where id = $1::uuid`, jobAgg).Scan(&movedCompanyID); err != nil {
		t.Fatal(err)
	}
	if movedCompanyID != directCo {
		t.Fatalf("expected moved company_id=%s, got %s", directCo, movedCompanyID)
	}
}
