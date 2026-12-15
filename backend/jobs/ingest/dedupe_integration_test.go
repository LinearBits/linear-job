package ingest

import (
	"context"
	"slices"
	"testing"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// TestDedupeClusteringAndGonePromotionIntegration verifies end-to-end against
// PostgreSQL that:
//  1. A lower-priority aggregator posting (remoteok) is deduplicated under a
//     higher-priority direct ATS posting (greenhouse) with both sightings
//     recorded in linear_job.jobtrace_job_sources.
//  2. When the canonical direct ATS posting closes, the active aggregator
//     sibling is promoted to canonical and keeps all provenance sightings.
//  3. ExpireUnseenJobs also promotes active siblings when an unseen canonical
//     job expires.
func TestDedupeClusteringAndGonePromotionIntegration(t *testing.T) {
	previousExtractor := skillsExtractor
	SetSkillsExtractor(func(_, _, _ string, tags []string) []string { return tags })
	t.Cleanup(func() { SetSkillsExtractor(previousExtractor) })
	db, pool := migratedTestDB(t)
	ctx := context.Background()

	const (
		aggCo = "d3000000-0000-4000-8000-0000000000a1"
		atsCo = "d3000000-0000-4000-8000-0000000000a2"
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
values ($1::uuid, 'Acme Agg', 'acme-dedupe-agg-test', 'remoteok', '', false, true),
       ($2::uuid, 'Acme', 'acme-dedupe-gh-test', 'greenhouse', 'acme-dedupe-test', true, false)`,
		aggCo, atsCo,
	); err != nil {
		t.Fatal(err)
	}

	applyURL := "https://boards.greenhouse.io/acme-dedupe/jobs/999001"
	aggJob := RawJob{
		ExternalID:  "rk-999001",
		Title:       "Senior Distributed Systems Engineer",
		Location:    "Remote - Global",
		Remote:      true,
		Department:  "Engineering",
		ApplyURL:    applyURL + "?utm_source=remoteok",
		Description: "Build distributed storage services in Go and Postgres with visa sponsorship available.",
		ContentHash: "hash-agg-1",
		PostedAt:    time.Now().Add(-24 * time.Hour),
	}
	if _, err := ProcessCompanyJobsPartial(ctx, db, aggCo, []RawJob{aggJob}); err != nil {
		t.Fatalf("aggregator upsert: %v", err)
	}

	var aggID string
	var aggCanon bool
	if err := pool.QueryRow(ctx, `
select id::text, is_canonical from linear_job.jobtrace_jobs
where company_id = $1::uuid and external_id = 'rk-999001'`, aggCo).Scan(&aggID, &aggCanon); err != nil {
		t.Fatal(err)
	}
	if !aggCanon {
		t.Fatalf("initial aggregator job should be canonical before direct ATS arrives")
	}

	ghJob := RawJob{
		ExternalID:  "gh-999001",
		Title:       "Senior Distributed Systems Engineer",
		Location:    "Remote",
		Remote:      true,
		Department:  "Core Infrastructure",
		ApplyURL:    applyURL,
		Description: "Lead distributed Go systems and Kubernetes reliability across global clusters.",
		ContentHash: "hash-gh-1",
		PostedAt:    time.Now().Add(-12 * time.Hour),
	}
	if err := ProcessCompanyJobs(ctx, db, atsCo, []RawJob{ghJob}); err != nil {
		t.Fatalf("greenhouse upsert: %v", err)
	}

	var ghID string
	var ghCanon bool
	if err := pool.QueryRow(ctx, `
select id::text, is_canonical from linear_job.jobtrace_jobs
where company_id = $1::uuid and external_id = 'gh-999001'`, atsCo).Scan(&ghID, &ghCanon); err != nil {
		t.Fatal(err)
	}
	if !ghCanon {
		t.Fatalf("direct greenhouse posting should become canonical over aggregator")
	}

	var canonicalParent string
	if err := pool.QueryRow(ctx, `
select is_canonical, coalesce(canonical_job_id::text, '')
from linear_job.jobtrace_jobs where id = $1::uuid`, aggID).Scan(&aggCanon, &canonicalParent); err != nil {
		t.Fatal(err)
	}
	if aggCanon || canonicalParent != ghID {
		t.Fatalf("aggregator duplicate state = (is_canonical=%v, canonical_job_id=%q), want (false, %q)", aggCanon, canonicalParent, ghID)
	}

	var sourceCount int
	if err := pool.QueryRow(ctx, `
select count(*) from linear_job.jobtrace_job_sources where canonical_job_id = $1::uuid`, ghID).Scan(&sourceCount); err != nil {
		t.Fatal(err)
	}
	if sourceCount != 2 {
		t.Fatalf("provenance sighting count on canonical %q = %d, want 2", ghID, sourceCount)
	}

	// A richer repeat enriches the same canonical record; a later summary cannot erase it.
	rich := ghJob
	rich.Description = "Lead distributed Go systems and Kubernetes reliability across global clusters. Build Python automation, PostgreSQL storage and Kafka pipelines with comprehensive engineering ownership."
	rich.Tags = []string{"python", "kafka"}
	rich.Benefits = []string{"Health insurance", "Equity"}
	rich.ContentHash = "hash-gh-rich"
	if err := ProcessCompanyJobs(ctx, db, atsCo, []RawJob{rich}); err != nil {
		t.Fatal(err)
	}
	sparse := ghJob
	sparse.Description = "Build Go services."
	sparse.Department = ""
	sparse.Location = ""
	sparse.ApplyURL = ""
	sparse.Benefits = []string{"Learning budget"}
	sparse.ContentHash = "hash-gh-sparse"
	if err := ProcessCompanyJobs(ctx, db, atsCo, []RawJob{sparse}); err != nil {
		t.Fatal(err)
	}
	var keptID, description, department, location, url string
	var skills, benefits []string
	if err := pool.QueryRow(ctx, `select id::text, description, department, location, apply_url, skills, benefits
from linear_job.jobtrace_jobs where company_id = $1::uuid and external_id = $2`, atsCo, ghJob.ExternalID).
		Scan(&keptID, &description, &department, &location, &url, &skills, &benefits); err != nil {
		t.Fatal(err)
	}
	if keptID != ghID || description != rich.Description || department != ghJob.Department || location == "" || url != applyURL {
		t.Fatalf("repeat ingestion lost canonical metadata: %q %q %q %q %q", keptID, description, department, location, url)
	}
	if !slices.Contains(skills, "python") || !slices.Contains(benefits, "Equity") || !slices.Contains(benefits, "Learning budget") {
		t.Fatalf("repeat ingestion lost enrichment: skills=%v benefits=%v", skills, benefits)
	}

	// Now simulate greenhouse closing the role on its complete listing.
	if err := ProcessCompanyJobs(ctx, db, atsCo, nil); err != nil {
		t.Fatalf("greenhouse close sweep: %v", err)
	}
	if err := pool.QueryRow(ctx, `
select is_canonical from linear_job.jobtrace_jobs where id = $1::uuid`, aggID).Scan(&aggCanon); err != nil {
		t.Fatal(err)
	}
	if !aggCanon {
		t.Fatalf("active sibling aggregator job %q should be promoted to canonical when primary closes", aggID)
	}
	if err := pool.QueryRow(ctx, `
select count(*) from linear_job.jobtrace_job_sources where canonical_job_id = $1::uuid`, aggID).Scan(&sourceCount); err != nil {
		t.Fatal(err)
	}
	if sourceCount < 2 {
		t.Fatalf("repointed provenance count on promoted job %q = %d, want >= 2", aggID, sourceCount)
	}

	// Verify ExpireUnseenJobs also promotes an active duplicate if canonical expires by age.
	var secondAggID, secondAtsID string
	if err := pool.QueryRow(ctx, `
insert into linear_job.jobtrace_jobs
  (company_id, external_id, title, location, remote, department, apply_url, canonical_apply_url, source_priority, is_canonical, status, last_seen_at)
values
  ($1::uuid, 'gh-exp-1', 'Platform Engineer', 'Berlin, Germany', false, 'Eng', 'https://example.com/p/exp1', 'example.com/p/exp1', 100, true, 'active', now() - interval '40 days')
returning id::text`, atsCo).Scan(&secondAtsID); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `
insert into linear_job.jobtrace_jobs
  (company_id, external_id, title, location, remote, department, apply_url, canonical_apply_url, source_priority, is_canonical, canonical_job_id, status, last_seen_at)
values
  ($1::uuid, 'rk-exp-1', 'Platform Engineer', 'Berlin, Germany', false, 'Eng', 'https://example.com/p/exp1', 'example.com/p/exp1', 30, false, $2::uuid, 'active', now() - interval '1 day')
returning id::text`, aggCo, secondAtsID).Scan(&secondAggID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_job_sources (canonical_job_id, source_job_id, source, company_name, external_id, apply_url)
values ($1::uuid, $1::uuid, 'greenhouse', 'Acme', 'gh-exp-1', 'https://example.com/p/exp1'),
       ($1::uuid, $2::uuid, 'remoteok', 'Acme Agg', 'rk-exp-1', 'https://example.com/p/exp1')`,
		secondAtsID, secondAggID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `update linear_job.jobtrace_companies set last_polled_at = now() where id = $1::uuid`, atsCo); err != nil {
		t.Fatal(err)
	}
	expired, err := ExpireUnseenJobs(ctx, db, 21)
	if err != nil {
		t.Fatalf("ExpireUnseenJobs: %v", err)
	}
	if expired < 1 {
		t.Fatalf("expected >= 1 expired job, got %d", expired)
	}
	var promotedCanon bool
	if err := pool.QueryRow(ctx, `select is_canonical from linear_job.jobtrace_jobs where id = $1::uuid`, secondAggID).Scan(&promotedCanon); err != nil {
		t.Fatal(err)
	}
	if !promotedCanon {
		t.Fatalf("expected ExpireUnseenJobs to promote sibling %q to canonical", secondAggID)
	}
}

// ProcessCompanyJobs diffs already-fetched raw jobs against a company's
// existing active jobs and persists the results (upsert, observation
// snapshot, lifecycle events, ghost score, gone-marking). jobs must be that
// company's COMPLETE current listing — anything active but missing from it
// is marked gone. Tests use it to drive the same diff ProcessCompany runs.
func ProcessCompanyJobs(ctx context.Context, db *database.DB, companyID string, jobs []RawJob) error {
	kept, err := operatorKeptExternalIDs(ctx, db, companyID)
	if err != nil {
		return err
	}
	filtered, _ := applyIngestFilters(jobs, kept)
	_, err = processCompanyJobs(ctx, db, companyID, filtered, jobs, true)
	return err
}
