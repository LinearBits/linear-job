package ingest

import (
	"context"
	"testing"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5/pgtype"
)

func TestCanonicalApplyURLPreservesHashRequisitions(t *testing.T) {
	for _, route := range []string{"#/jobs/", "#!/jobs/"} {
		a := CanonicalizeApplyURL("https://www1.jobdiva.com/portal/?a=tenant" + route + "123")
		b := CanonicalizeApplyURL("https://www1.jobdiva.com/portal/?a=tenant" + route + "456")
		if a == b {
			t.Fatalf("distinct requisitions collapsed: %s", a)
		}
		tracked := CanonicalizeApplyURL("https://www1.jobdiva.com/portal/?a=tenant&utm_source=dice" + route + "123")
		if tracked != a {
			t.Fatalf("tracking parameter prevented matching: %s != %s", tracked, a)
		}
	}
	if CanonicalizeApplyURL("https://example.com/jobs/123#apply") != CanonicalizeApplyURL("https://example.com/jobs/123") {
		t.Fatal("ordinary page anchor changed job identity")
	}
}

func TestDistinctAgencyRequisitionsNeverAutoMerge(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	withSettings(t, DefaultSettings())
	withITOnly(t, false)
	var board string
	err := pool.QueryRow(ctx, `insert into linear_job.jobtrace_companies(name,slug,ats_provider,board_token,poll_enabled)
values('Distinct Requisition Fixture','distinct-requisition-fixture','career_jsonld','https://agency.example/jobs',false) returning id::text`).Scan(&board)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(ctx, `delete from linear_job.jobtrace_companies where id=$1::uuid`, board) })
	for _, id := range []string{"req-1", "req-2"} {
		_, err := ProcessCompanyJobsPartial(ctx, db, board, []RawJob{{
			ExternalID: id, Title: "Senior Java Developer", Location: "Chicago, IL", ApplyURL: "https://agency.example/apply",
			Description: "Java software development contract", ContentHash: id,
		}})
		if err != nil {
			t.Fatal(err)
		}
	}
	var canonical int
	if _, err := RunDedupeSweep(ctx, db, 100); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `select count(*) from linear_job.jobtrace_jobs where company_id=$1::uuid and is_canonical`, board).Scan(&canonical); err != nil || canonical != 2 {
		t.Fatalf("distinct agency requisitions collapsed: %d %v", canonical, err)
	}
	var ids []string
	if err := pool.QueryRow(ctx, `select array_agg(id::text order by external_id) from linear_job.jobtrace_jobs where company_id=$1::uuid`, board).Scan(&ids); err != nil {
		t.Fatal(err)
	}
	if err := SplitDuplicateJob(ctx, db, ids[0], ids[1], "invalid split", "test"); err == nil {
		t.Fatal("split accepted an unrelated canonical job")
	}
	if err := MergeJobsManual(ctx, db, ids[0], ids[1]); err != nil {
		t.Fatal(err)
	}
	clusters, err := db.Q.ListDuplicateJobClusters(ctx, 50)
	if err != nil || len(clusters) == 0 || clusters[0].CanonicalID != ids[0] || !clusters[0].RequisitionConflict {
		t.Fatalf("historical conflict not prioritized for review: %+v %v", clusters, err)
	}
	if err := SplitDuplicateJob(ctx, db, ids[0], ids[1], "distinct requisitions", "test"); err != nil {
		t.Fatal(err)
	}
	var staleSources, refreshJobs int
	if err := pool.QueryRow(ctx, `select count(*) from linear_job.jobtrace_job_sources where source_job_id=$1::uuid and canonical_job_id<>$1::uuid`, ids[1]).Scan(&staleSources); err != nil || staleSources != 0 {
		t.Fatalf("split retained stale provenance: %d %v", staleSources, err)
	}
	if err := pool.QueryRow(ctx, `select count(*) from linear_job.jobtrace_jobs where company_id=$1::uuid and content_hash=''`, board).Scan(&refreshJobs); err != nil || refreshJobs != 2 {
		t.Fatalf("split did not schedule authoritative field refresh: %d %v", refreshJobs, err)
	}
}

func TestRepointingBoardClearsPreviousCoverage(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	var id string
	if err := pool.QueryRow(ctx, `insert into linear_job.jobtrace_companies(name,slug,ats_provider,board_token,last_listing_complete) values('Coverage reset','coverage-reset-fixture','greenhouse','oldboard',true) returning id::text`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(ctx, `delete from linear_job.jobtrace_companies where id=$1::uuid`, id) })
	uid, _ := database.ParseUUID(id)
	for _, repoint := range []bool{false, true} {
		edit := postgres.UpdateJobtraceCompanyParams{ID: uid, PollEnabled: pgtype.Bool{Bool: false, Valid: true}}
		if repoint {
			edit.BoardToken = pgtype.Text{String: "newboard", Valid: true}
		}
		if _, err := db.Q.UpdateJobtraceCompany(ctx, edit); err != nil {
			t.Fatal(err)
		}
		var complete *bool
		if err := pool.QueryRow(ctx, `select last_listing_complete from linear_job.jobtrace_companies where id=$1::uuid`, id).Scan(&complete); err != nil {
			t.Fatal(err)
		}
		if repoint && complete != nil {
			t.Fatal("new source inherited old source coverage")
		}
		if !repoint && (complete == nil || !*complete) {
			t.Fatal("pausing lost coverage")
		}
	}
}
