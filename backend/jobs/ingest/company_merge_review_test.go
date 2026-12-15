package ingest

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Merging two company rows whose boards share a job's external id folds the
// colliding job into the kept posting's cluster. Deleting it used to null
// members' application links and orphan its cluster children.
func TestMergeCompaniesFoldsCollidingJobInsteadOfDeletingIt(t *testing.T) {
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
	if !strings.Contains(strings.ToLower(pool.Config().ConnConfig.Database), "test") {
		t.Fatalf("refusing to use non-test database %q", pool.Config().ConnConfig.Database)
	}
	if err := database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	db := database.NewDB(pool)
	const (
		profileID   = "e8100000-0000-4000-8000-000000000001"
		keepCompany = "e8200000-0000-4000-8000-000000000001"
		dupCompany  = "e8200000-0000-4000-8000-000000000002"
		feedCompany = "e8200000-0000-4000-8000-000000000003"
		keepJob     = "e8300000-0000-4000-8000-000000000001"
		dupJob      = "e8300000-0000-4000-8000-000000000002"
		feedChild   = "e8300000-0000-4000-8000-000000000003"
	)
	cleanup := func() {
		bg := context.Background()
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_applications where profile_id = $1::uuid`, profileID)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_jobs where company_id in ($1::uuid, $2::uuid, $3::uuid)`, keepCompany, dupCompany, feedCompany)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_companies where id in ($1::uuid, $2::uuid, $3::uuid)`, keepCompany, dupCompany, feedCompany)
		_, _ = pool.Exec(bg, `delete from public.profiles where id = $1::uuid`, profileID)
	}
	cleanup()
	t.Cleanup(cleanup)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%v\n%s", err, sql)
		}
	}
	exec(`insert into public.profiles (id) values ($1::uuid)`, profileID)
	exec(`insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token) values
		($1::uuid, 'Mergeworth', 'mergeworth-review-keep', 'greenhouse', 'mergeworth-review-keep'),
		($2::uuid, 'Mergeworth Inc', 'mergeworth-review-dup', 'greenhouse', 'mergeworth-review-dup'),
		($3::uuid, 'Mergeworth', 'remotive-mergeworth-review', 'remotive', 'remotive:mergeworth-review')`,
		keepCompany, dupCompany, feedCompany)
	exec(`insert into linear_job.jobtrace_jobs (id, company_id, external_id, title, location, description, apply_url) values
		($1::uuid, $4::uuid, 'gh-review-77', 'Platform Engineer', 'Austin, TX', 'Kept.', 'https://boards.greenhouse.io/mergeworth/jobs/77'),
		($2::uuid, $5::uuid, 'gh-review-77', 'Platform Engineer', 'Austin, TX', 'Duplicate board.', 'https://boards.greenhouse.io/mergeworth/jobs/77'),
		($3::uuid, $6::uuid, 'rm-review-77', 'Platform Engineer', 'Austin, TX', 'Feed copy.', 'https://remotive.com/jobs/77')`,
		keepJob, dupJob, feedChild, keepCompany, dupCompany, feedCompany)
	exec(`update linear_job.jobtrace_jobs set is_canonical = false, canonical_job_id = $2::uuid where id = $1::uuid`, feedChild, dupJob)
	exec(`insert into linear_job.jobtrace_applications (profile_id, job_id, status, job_title, job_company)
		values ($1::uuid, $2::uuid, 'interviewing', 'Platform Engineer', 'Mergeworth Inc')`, profileID, dupJob)

	res, err := MergeCompanies(ctx, db, keepCompany, dupCompany)
	if err != nil {
		t.Fatalf("MergeCompanies: %v", err)
	}
	if res.MergedJobs != 1 {
		t.Fatalf("MergedJobs = %d, want 1", res.MergedJobs)
	}

	var appJob *string
	if err := pool.QueryRow(ctx, `select job_id::text from linear_job.jobtrace_applications where profile_id = $1::uuid`, profileID).Scan(&appJob); err != nil {
		t.Fatal(err)
	}
	if appJob == nil || *appJob != dupJob {
		t.Fatalf("application job link = %v, want it kept on %s", appJob, dupJob)
	}
	type row struct {
		company, externalID, status string
		canonical                   bool
		parent                      *string
	}
	read := func(id string) row {
		t.Helper()
		var r row
		if err := pool.QueryRow(ctx, `select company_id::text, external_id, status, is_canonical, canonical_job_id::text
from linear_job.jobtrace_jobs where id = $1::uuid`, id).Scan(&r.company, &r.externalID, &r.status, &r.canonical, &r.parent); err != nil {
			t.Fatalf("read %s: %v", id, err)
		}
		return r
	}
	if k := read(keepJob); !k.canonical || k.parent != nil || k.status != "active" {
		t.Fatalf("kept job = %+v, want the active canonical", k)
	}
	if d := read(dupJob); d.company != keepCompany || d.canonical || d.parent == nil || *d.parent != keepJob ||
		d.status != "gone" || !strings.HasPrefix(d.externalID, "gh-review-77#merged:") {
		t.Fatalf("absorbed job = %+v, want a closed child of the kept job under the kept company", d)
	}
	if c := read(feedChild); c.canonical || c.parent == nil || *c.parent != keepJob {
		t.Fatalf("former child = %+v, want it re-parented under the kept job (not orphaned)", c)
	}
	var dupLeft bool
	if err := pool.QueryRow(ctx, `select exists(select 1 from linear_job.jobtrace_companies where id = $1::uuid)`, dupCompany).Scan(&dupLeft); err != nil {
		t.Fatal(err)
	}
	if dupLeft {
		t.Fatal("merged company row still exists")
	}
}

// The merged row's logo bytes, members' contacts and application company
// discoveries reference it with cascade or set-null keys; a merge must carry
// them to the kept row instead of breaking the logo or unlinking them.
func TestMergeCompaniesKeepsLogoContactsAndDiscoveryLinks(t *testing.T) {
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
	if !strings.Contains(strings.ToLower(pool.Config().ConnConfig.Database), "test") {
		t.Fatalf("refusing to use non-test database %q", pool.Config().ConnConfig.Database)
	}
	if err := database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	db := database.NewDB(pool)
	const (
		profileID   = "e8100000-0000-4000-8000-0000000000a1"
		keepCompany = "e8200000-0000-4000-8000-0000000000a1"
		dupCompany  = "e8200000-0000-4000-8000-0000000000a2"
		canonical   = "e8400000-0000-4000-8000-0000000000a1"
	)
	dupLogo := "/api/jobs/companies/" + dupCompany + "/logo"
	cleanup := func() {
		bg := context.Background()
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_company_discovery where company_key = 'mergelogo-review'`)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_contacts where profile_id = $1::uuid`, profileID)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_companies where id in ($1::uuid, $2::uuid)`, keepCompany, dupCompany)
		_, _ = pool.Exec(bg, `delete from linear_job.companies where id = $1::uuid`, canonical)
		_, _ = pool.Exec(bg, `delete from public.profiles where id = $1::uuid`, profileID)
	}
	cleanup()
	t.Cleanup(cleanup)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%v\n%s", err, sql)
		}
	}
	exec(`insert into public.profiles (id) values ($1::uuid)`, profileID)
	exec(`insert into linear_job.companies (id, name, normalized_name, slug, logo_url) values ($1::uuid, 'Mergelogo', 'mergelogo-review', 'mergelogo-review', $2)`, canonical, dupLogo)
	exec(`insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token, logo_url, canonical_company_id) values
		($1::uuid, 'Mergelogo', 'mergelogo-review-keep', 'greenhouse', 'mergelogo-review-keep', '', $3::uuid),
		($2::uuid, 'Mergelogo Inc', 'mergelogo-review-dup', 'lever', 'mergelogo-review-dup', $4, $3::uuid)`,
		keepCompany, dupCompany, canonical, dupLogo)
	exec(`insert into linear_job.jobtrace_company_logos (company_id, content_type, bytes, source, etag) values ($1::uuid, 'image/png', '\x89504e47'::bytea, 'clearbit', 'e1')`, dupCompany)
	exec(`insert into linear_job.jobtrace_contacts (profile_id, company_id, full_name) values ($1::uuid, $2::uuid, 'Rae Recruiter')`, profileID, dupCompany)
	exec(`insert into linear_job.jobtrace_company_discovery (company_key, company_name, board_id, state) values ('mergelogo-review', 'Mergelogo', $1::uuid, 'watching')`, dupCompany)

	if _, err := MergeCompanies(ctx, db, keepCompany, dupCompany); err != nil {
		t.Fatalf("MergeCompanies: %v", err)
	}

	keepLogo := "/api/jobs/companies/" + keepCompany + "/logo"
	var boardLogo, canonicalLogo string
	var bytesKept bool
	if err := pool.QueryRow(ctx, `select logo_url, exists(select 1 from linear_job.jobtrace_company_logos where company_id = $1::uuid)
from linear_job.jobtrace_companies where id = $1::uuid`, keepCompany).Scan(&boardLogo, &bytesKept); err != nil {
		t.Fatal(err)
	}
	if boardLogo != keepLogo || !bytesKept {
		t.Fatalf("kept logo = %q (bytes kept %v), want %q served from the kept row's own bytes", boardLogo, bytesKept, keepLogo)
	}
	if err := pool.QueryRow(ctx, `select logo_url from linear_job.companies where id = $1::uuid`, canonical).Scan(&canonicalLogo); err != nil {
		t.Fatal(err)
	}
	if canonicalLogo != keepLogo {
		t.Fatalf("canonical employer logo = %q, want %q", canonicalLogo, keepLogo)
	}
	var contactCompany, discoveryBoard *string
	if err := pool.QueryRow(ctx, `select company_id::text from linear_job.jobtrace_contacts where profile_id = $1::uuid`, profileID).Scan(&contactCompany); err != nil {
		t.Fatal(err)
	}
	if contactCompany == nil || *contactCompany != keepCompany {
		t.Fatalf("contact company = %v, want %s", contactCompany, keepCompany)
	}
	if err := pool.QueryRow(ctx, `select board_id::text from linear_job.jobtrace_company_discovery where company_key = 'mergelogo-review'`).Scan(&discoveryBoard); err != nil {
		t.Fatal(err)
	}
	if discoveryBoard == nil || *discoveryBoard != keepCompany {
		t.Fatalf("discovery board = %v, want %s", discoveryBoard, keepCompany)
	}
}

// An employer's catalog company carries the postings it publishes; merging it
// either way would unlink the employer or strand a polled board's jobs, so the
// merge is refused and the pair is never offered as a duplicate.
func TestMergeCompaniesRefusesAnEmployersCatalogCompany(t *testing.T) {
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
	if !strings.Contains(strings.ToLower(pool.Config().ConnConfig.Database), "test") {
		t.Fatalf("refusing to use non-test database %q", pool.Config().ConnConfig.Database)
	}
	if err := database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	db := database.NewDB(pool)
	const (
		profileID  = "e8100000-0000-4000-8000-0000000000e1"
		boardID    = "e8200000-0000-4000-8000-0000000000e1"
		catalogID  = "e8200000-0000-4000-8000-0000000000e2"
		orgID      = "e8b00000-0000-4000-8000-0000000000e1"
		postingJob = "e8300000-0000-4000-8000-0000000000e1"
	)
	cleanup := func() {
		bg := context.Background()
		_, _ = pool.Exec(bg, `delete from linear_job.employer_organizations where id = $1::uuid`, orgID)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_companies where id in ($1::uuid, $2::uuid)`, boardID, catalogID)
		_, _ = pool.Exec(bg, `delete from public.profiles where id = $1::uuid`, profileID)
	}
	cleanup()
	t.Cleanup(cleanup)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%v\n%s", err, sql)
		}
	}
	exec(`insert into public.profiles (id) values ($1::uuid)`, profileID)
	exec(`insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token, poll_enabled) values
		($1::uuid, 'Catalogworth', 'catalogworth-review-board', 'greenhouse', 'catalogworth-review-board', true),
		($2::uuid, 'Catalogworth', 'employer-catalogworth-review', 'manual', 'employer:catalogworth-review', false)`, boardID, catalogID)
	exec(`insert into linear_job.jobtrace_jobs (id, company_id, external_id, title) values ($1::uuid, $2::uuid, 'employer:posting-e1', 'Platform Engineer')`, postingJob, catalogID)
	exec(`insert into linear_job.employer_organizations (id, catalog_company_id, name, slug, created_by_profile_id) values ($1::uuid, $2::uuid, 'Catalogworth', 'catalogworth-review', $3::uuid)`, orgID, catalogID, profileID)

	for _, pair := range [][2]string{{boardID, catalogID}, {catalogID, boardID}} {
		if _, err := MergeCompanies(ctx, db, pair[0], pair[1]); !errors.Is(err, ErrEmployerCatalogCompany) {
			t.Fatalf("MergeCompanies(keep %s, merge %s) err = %v, want ErrEmployerCatalogCompany", pair[0], pair[1], err)
		}
	}
	var linked *string
	var jobCompany string
	if err := pool.QueryRow(ctx, `select catalog_company_id::text from linear_job.employer_organizations where id = $1::uuid`, orgID).Scan(&linked); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `select company_id::text from linear_job.jobtrace_jobs where id = $1::uuid`, postingJob).Scan(&jobCompany); err != nil {
		t.Fatal(err)
	}
	if linked == nil || *linked != catalogID || jobCompany != catalogID {
		t.Fatalf("employer link = %v, posting company = %s; want both left on %s", linked, jobCompany, catalogID)
	}
	groups, err := FindDuplicateCompanyCandidates(ctx, db, 200)
	if err != nil {
		t.Fatal(err)
	}
	for _, g := range groups {
		if g.KeepID == catalogID || g.MergeID == catalogID {
			t.Fatalf("duplicate candidates offered the employer's catalog company: %+v", g)
		}
	}
}

// The periodic dedupe sweep must leave members' private clips out of public
// clusters, as ingest's own cluster step does: a clip outranks feed sources
// and would otherwise become the canonical parent that hides the posting.
func TestDedupeSweepLeavesPrivateClipsOutOfPublicClusters(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	const (
		profileID  = "e8100000-0000-4000-8000-0000000000f1"
		feedCo     = "e8200000-0000-4000-8000-0000000000f1"
		clipCo     = "e8200000-0000-4000-8000-0000000000f2"
		publicJob  = "e8300000-0000-4000-8000-0000000000f1"
		privateJob = "e8300000-0000-4000-8000-0000000000f2"
	)
	cleanup := func() {
		bg := context.Background()
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_jobs where company_id in ($1::uuid, $2::uuid)`, feedCo, clipCo)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_companies where id in ($1::uuid, $2::uuid)`, feedCo, clipCo)
		_, _ = pool.Exec(bg, `delete from public.profiles where id = $1::uuid`, profileID)
	}
	cleanup()
	t.Cleanup(cleanup)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%v\n%s", err, sql)
		}
	}
	exec(`insert into public.profiles (id) values ($1::uuid)`, profileID)
	exec(`insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token, auto_created) values
		($1::uuid, 'Clipsweep', 'remotive-clipsweep-review', 'remotive', '', true),
		($2::uuid, 'Clipsweep', 'ext-clipsweep-review', 'extension', '', true)`, feedCo, clipCo)
	exec(`insert into linear_job.jobtrace_jobs (id, company_id, external_id, title, canonical_apply_url, dedupe_fingerprint, source_priority, owner_profile_id) values
		($1::uuid, $3::uuid, 'rm-clipsweep', 'Staff Clipsweep Engineer', 'clipsweep-review.example/jobs/1', 'clipsweep|staffclipsweepengineer|remote', 30, null),
		($2::uuid, $4::uuid, 'ext-clipsweep', 'Staff Clipsweep Engineer', 'clipsweep-review.example/jobs/1', 'clipsweep|staffclipsweepengineer|remote', 60, $5::uuid)`,
		publicJob, privateJob, feedCo, clipCo, profileID)

	if _, err := RunDedupeSweep(ctx, db, 5000); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{publicJob, privateJob} {
		var canonical bool
		var parent *string
		if err := pool.QueryRow(ctx, `select is_canonical, canonical_job_id::text from linear_job.jobtrace_jobs where id = $1::uuid`, id).Scan(&canonical, &parent); err != nil {
			t.Fatal(err)
		}
		if !canonical || parent != nil {
			t.Fatalf("job %s = canonical %v parent %v after the sweep; a private clip and a public posting must not be clustered", id, canonical, parent)
		}
	}
}
