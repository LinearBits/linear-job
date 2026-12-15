package ingest

import (
	"context"
	"os"
	"testing"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestFilterITRolesOnlyWhileTheFocusIsOn(t *testing.T) {
	jobs := []RawJob{
		{ExternalID: "1", Title: "Senior Backend Engineer"},
		{ExternalID: "2", Title: "Mechanical Engineer"},
		{ExternalID: "3", Title: "Account Executive"},
		{ExternalID: "4", Title: "IT Support Specialist"},
	}
	t.Cleanup(func() { SetITOnly(false) })

	SetITOnly(false)
	if got := filterITRoles(jobs, nil); len(got) != len(jobs) {
		t.Fatalf("focus off kept %d of %d", len(got), len(jobs))
	}
	SetITOnly(true)
	got := filterITRoles(jobs, nil)
	if len(got) != 2 || got[0].ExternalID != "1" || got[1].ExternalID != "4" {
		t.Fatalf("focus on kept %+v, want the backend and IT support roles", got)
	}
	got = filterITRoles(jobs, map[string]bool{"3": true})
	if len(got) != 3 || got[1].ExternalID != "3" {
		t.Fatalf("focus on with an operator-kept row = %+v, want it kept", got)
	}
}

func TestSweepITOnlyClassifiesHidesAndRestoresOnlyItsOwnRows(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if err := database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	db := database.NewDB(pool)
	const company = "1c000000-0000-4000-8000-000000000001"
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%v\n%s", err, sql)
		}
	}
	cleanup := func() {
		_, _ = pool.Exec(context.Background(), `delete from linear_job.jobtrace_jobs where company_id = $1::uuid`, company)
		_, _ = pool.Exec(context.Background(), `delete from linear_job.jobtrace_companies where id = $1::uuid`, company)
	}
	cleanup()
	t.Cleanup(cleanup)
	t.Cleanup(func() { SetITOnly(false) })
	exec(`insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token)
values ($1::uuid, 'IT Only Co', 'it-only-co-test', 'greenhouse', 'it-only-co-test')`, company)
	exec(`insert into linear_job.jobtrace_jobs (company_id, external_id, title, hidden, moderation_reason) values
  ($1::uuid, 'swe', 'Software Engineer', false, null),
  ($1::uuid, 'nurse', 'Registered Nurse', false, null),
  ($1::uuid, 'employer:posting', 'Warehouse Lead', false, null),
  ($1::uuid, 'reclassified', 'Backend Engineer', true, 'not_it_role'),
  ($1::uuid, 'moderated', 'Office Manager', true, 'spam')`, company)

	scope, err := database.ParseUUID(company)
	if err != nil {
		t.Fatal(err)
	}
	hidden := func() map[string]string {
		rows, err := pool.Query(ctx, `
select external_id, coalesce(moderation_reason, '') from linear_job.jobtrace_jobs
where company_id = $1::uuid and hidden`, company)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		out := map[string]string{}
		for rows.Next() {
			var id, reason string
			if err := rows.Scan(&id, &reason); err != nil {
				t.Fatal(err)
			}
			out[id] = reason
		}
		return out
	}

	SetITOnly(true)
	if _, err := sweepITOnly(ctx, db, scope); err != nil {
		t.Fatal(err)
	}
	got := hidden()
	if len(got) != 3 || got["nurse"] != NotITModerationReason || got["employer:posting"] != NotITModerationReason ||
		got["moderated"] != "spam" {
		t.Fatalf("hidden after sweep = %v, want the nurse and employer postings hidden as not IT, the backend role restored and the moderated row untouched", got)
	}
	categories := map[string]string{}
	rows, err := pool.Query(ctx, `select external_id, role_category from linear_job.jobtrace_jobs where company_id = $1::uuid`, company)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var id, category string
		if err := rows.Scan(&id, &category); err != nil {
			t.Fatal(err)
		}
		categories[id] = category
	}
	rows.Close()
	if categories["swe"] != "software" || categories["reclassified"] != "backend" || categories["nurse"] != "other" ||
		categories["moderated"] != "other" {
		t.Fatalf("role categories after sweep = %v", categories)
	}

	SetITOnly(false)
	if _, err := sweepITOnly(ctx, db, scope); err != nil {
		t.Fatal(err)
	}
	got = hidden()
	if len(got) != 1 || got["moderated"] != "spam" {
		t.Fatalf("hidden after the focus is off = %v, want only the operator's moderation", got)
	}
}

// Ingest writes each row's role category, drops non-tech titles from a
// complete listing, and leaves an operator-kept row (and its category) alone.
func TestIngestClassifiesRolesAndKeepsOperatorOverrides(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if err := database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	db := database.NewDB(pool)
	const company = "1c000000-0000-4000-8000-000000000002"
	cleanup := func() {
		_, _ = pool.Exec(context.Background(), `delete from linear_job.jobtrace_events where job_id in (select id from linear_job.jobtrace_jobs where company_id = $1::uuid)`, company)
		_, _ = pool.Exec(context.Background(), `delete from linear_job.jobtrace_observations where job_id in (select id from linear_job.jobtrace_jobs where company_id = $1::uuid)`, company)
		_, _ = pool.Exec(context.Background(), `delete from linear_job.jobtrace_jobs where company_id = $1::uuid`, company)
		_, _ = pool.Exec(context.Background(), `delete from linear_job.jobtrace_companies where id = $1::uuid`, company)
	}
	cleanup()
	t.Cleanup(cleanup)
	t.Cleanup(func() { SetITOnly(false) })
	if _, err := pool.Exec(ctx, `insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token)
values ($1::uuid, 'Ingest Role Co', 'ingest-role-co-test', 'greenhouse', 'ingest-role-co-test')`, company); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `insert into linear_job.jobtrace_jobs (company_id, external_id, title, role_category, moderation_reason)
values ($1::uuid, 'kept', 'Clinical Informatics Nurse', 'it_ops', 'operator_kept')`, company); err != nil {
		t.Fatal(err)
	}
	SetITOnly(true)
	if err := ProcessCompanyJobs(ctx, db, company, []RawJob{
		{ExternalID: "be", Title: "Senior Backend Engineer", Location: "New York, NY", ContentHash: "a"},
		{ExternalID: "rn", Title: "Registered Nurse", Location: "New York, NY", ContentHash: "b"},
		{ExternalID: "kept", Title: "Clinical Informatics Nurse", Location: "New York, NY", ContentHash: "c"},
	}); err != nil {
		t.Fatal(err)
	}
	rows, err := pool.Query(ctx, `select external_id, role_category, status from linear_job.jobtrace_jobs where company_id = $1::uuid`, company)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	got := map[string]string{}
	for rows.Next() {
		var id, category, status string
		if err := rows.Scan(&id, &category, &status); err != nil {
			t.Fatal(err)
		}
		got[id] = category + "/" + status
	}
	if len(got) != 2 || got["be"] != "backend/active" || got["kept"] != "it_ops/active" {
		t.Fatalf("ingested rows = %v, want the backend role classified, the nurse dropped and the kept row untouched", got)
	}
}
