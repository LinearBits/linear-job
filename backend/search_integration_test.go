package jobhub

import (
	"context"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
)

// A tracked application found by global search opens on the tracker
// (trackerCardPath in web/apps/jobs/shell/pipeline/applications/applicationText.ts).
// The router has no /jobs/applications/<id> page; that legacy address
// redirects to the tracker without the id.
func TestCareerSearchOpensTheApplicationOnTheTracker(t *testing.T) {
	e := newHubEnv(t)
	const member = "40000000-0000-4000-8000-00000000d001"
	e.member(t, member, "")
	cleanup := func() {
		_, _ = e.db.Pool().Exec(context.Background(), `delete from jobs.jobtrace_applications where profile_id = $1::uuid`, member)
	}
	cleanup()
	t.Cleanup(cleanup)
	var applicationID string
	if err := e.db.Pool().QueryRow(e.ctx, `
insert into jobs.jobtrace_applications (profile_id, status, job_title, job_company, notes)
values ($1::uuid, 'applied', 'Search Link Engineer', 'Searchlight Co', 'Résumé 10%_off')
returning id::text`, member).Scan(&applicationID); err != nil {
		t.Fatal(err)
	}

	for query, want := range map[string]bool{
		"Searchlight": true, "link engineer": true, "10%_off": true,
		"Engineer Searchlight": false, "10%_of_": false, "é": false,
	} {
		hits, err := e.hub().SearchCareerEntities(e.ctx, member, query, 10)
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, hit := range hits {
			if hit.Kind == "job_application" && hit.ID == applicationID {
				found = true
				if target := "/jobs/pipeline?app=" + applicationID; hit.URL != target {
					t.Fatalf("application hit url = %q, want %q", hit.URL, target)
				}
			}
		}
		if found != want {
			t.Errorf("%q found application = %v, want %v", query, found, want)
		}
	}
}

func TestCareerSearchHidesPrivateExtensionAndJoblessCompanies(t *testing.T) {
	e := newHubEnv(t)
	const (
		owner  = "40000000-0000-4000-8000-00000000d034"
		viewer = "40000000-0000-4000-8000-00000000d035"
	)
	e.member(t, owner, "")
	e.member(t, viewer, "")
	cleanup := func() {
		bg := context.Background()
		_, _ = e.db.Pool().Exec(bg, `delete from jobs.jobtrace_companies where slug in ('ext-stealth-34', 'jobless-curated-34', 'public-curated-34')`)
	}
	cleanup()
	t.Cleanup(cleanup)

	var extCoID, joblessCoID, publicCoID string
	if err := e.db.Pool().QueryRow(e.ctx, `
insert into jobs.jobtrace_companies (name, slug, ats_provider, board_token, domain)
values ('StealthCapture34 Labs', 'ext-stealth-34', 'extension', 'ext-stealth-34', 'stealthcapture34.test')
returning id::text`).Scan(&extCoID); err != nil {
		t.Fatal(err)
	}
	if _, err := e.db.Pool().Exec(e.ctx, `
insert into jobs.jobtrace_jobs (company_id, external_id, title, apply_url, status, hidden, owner_profile_id)
values ($1::uuid, 'ext-1', 'Principal Engineer', 'https://stealthcapture34.test/jobs/1', 'active', false, $2::uuid)`, extCoID, owner); err != nil {
		t.Fatal(err)
	}
	if err := e.db.Pool().QueryRow(e.ctx, `
insert into jobs.jobtrace_companies (name, slug, ats_provider, board_token, domain)
values ('StealthCapture34 Dormant', 'jobless-curated-34', 'greenhouse', 'jobless-curated-34', 'dormant34.test')
returning id::text`).Scan(&joblessCoID); err != nil {
		t.Fatal(err)
	}
	_ = joblessCoID
	if err := e.db.Pool().QueryRow(e.ctx, `
insert into jobs.jobtrace_companies (name, slug, ats_provider, board_token, domain)
values ('StealthCapture34 Public', 'public-curated-34', 'greenhouse', 'public-curated-34', 'public34.test')
returning id::text`).Scan(&publicCoID); err != nil {
		t.Fatal(err)
	}
	if _, err := e.db.Pool().Exec(e.ctx, `
insert into jobs.jobtrace_jobs (company_id, external_id, title, apply_url, status, hidden)
values ($1::uuid, 'pub-1', 'Staff Engineer', 'https://public34.test/jobs/1', 'active', false)`, publicCoID); err != nil {
		t.Fatal(err)
	}

	hits, err := e.hub().SearchCareerEntities(e.ctx, viewer, "StealthCapture34", 10)
	if err != nil {
		t.Fatal(err)
	}
	var companyIDs []string
	for _, h := range hits {
		if h.Kind == "company" {
			companyIDs = append(companyIDs, h.ID)
		}
	}
	if len(companyIDs) != 1 || companyIDs[0] != publicCoID {
		t.Fatalf("viewer saw company hits %v, want only [%s] (all hits: %+v)", companyIDs, publicCoID, hits)
	}
}

// A company is found by any part of its name or domain, whatever the case it was
// saved or typed in, and % and _ stand for themselves.
func TestCareerSearchFindsCompaniesByNameAndDomain(t *testing.T) {
	e := newHubEnv(t)
	const member = "40000000-0000-4000-8000-00000000d036"
	e.member(t, member, "")
	cleanup := func() {
		_, _ = e.db.Pool().Exec(context.Background(), `delete from jobs.jobtrace_companies where slug = 'search-domain-36'`)
	}
	cleanup()
	t.Cleanup(cleanup)
	var companyID string
	if err := e.db.Pool().QueryRow(e.ctx, `
with company as (
  insert into jobs.jobtrace_companies (name, slug, ats_provider, board_token, domain)
  values ('Émile Quartz36 Labs', 'search-domain-36', 'greenhouse', 'search-domain-36', 'Careers.Zyx_wv36.Example')
  returning id
)
insert into jobs.jobtrace_jobs (company_id, external_id, title, apply_url, status, hidden)
select id, 'pub-1', 'Engineer', 'https://zyx36.example/jobs/1', 'active', false from company
returning company_id::text`).Scan(&companyID); err != nil {
		t.Fatal(err)
	}

	for query, want := range map[string]bool{
		"quartz36":       true,
		"ÉMILE QUARTZ36": true,
		"zyx_wv36":       true,
		"careers.ZYX_":   true,
		"zyxawv36":       false,
		"zyx%36":         false,
	} {
		hits, err := e.hub().SearchCareerEntities(e.ctx, member, query, 25)
		if err != nil {
			t.Fatalf("%q: %v", query, err)
		}
		found := false
		for _, hit := range hits {
			found = found || hit.Kind == "company" && hit.ID == companyID
		}
		if found != want {
			t.Errorf("search %q found the company = %v, want %v", query, found, want)
		}
	}
}

// Both sides of the company match need an index: with one missing, PostgreSQL
// reads every company for every search.
func TestCareerSearchReadsCompaniesThroughTheirTrigramIndexes(t *testing.T) {
	e := newHubEnv(t)
	tx, err := e.db.Pool().Begin(e.ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(context.Background()) }()
	// The test table is small enough to read whole; this leaves only what an index
	// can answer.
	if _, err := tx.Exec(e.ctx, `
set local enable_seqscan = off;
set local enable_indexscan = off;
set local enable_indexonlyscan = off`); err != nil {
		t.Fatal(err)
	}
	rows, err := tx.Query(e.ctx, `
explain with q as not materialized (select $1::text as pat)
select c.id from jobs.jobtrace_companies c, q where `+companyMatchSQL,
		pgx.QueryExecModeCacheDescribe, "%quartz%")
	if err != nil {
		t.Fatal(err)
	}
	lines, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Fatal(err)
	}
	plan := strings.Join(lines, "\n")
	for _, index := range []string{"jobtrace_companies_name_trgm_idx", "jobtrace_companies_domain_trgm_idx"} {
		if !strings.Contains(plan, index) {
			t.Errorf("company search does not use %s:\n%s", index, plan)
		}
	}
	rows, err = tx.Query(e.ctx, `
explain with q as not materialized (select $1::text as pat)
select a.id from jobs.jobtrace_applications a, q where `+applicationMatchSQL,
		pgx.QueryExecModeCacheDescribe, "%quartz%")
	if err != nil {
		t.Fatal(err)
	}
	lines, err = pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Fatal(err)
	}
	plan = strings.Join(lines, "\n")
	for _, index := range []string{"jobtrace_applications_ai_apply_search_trgm", "jobtrace_applications_notes_trgm_idx"} {
		if !strings.Contains(plan, index) {
			t.Errorf("application search does not use %s:\n%s", index, plan)
		}
	}
}
