package jobhub

import (
	"context"
	"testing"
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
		_, _ = e.db.Pool().Exec(context.Background(), `delete from linear_job.jobtrace_applications where profile_id = $1::uuid`, member)
	}
	cleanup()
	t.Cleanup(cleanup)
	var applicationID string
	if err := e.db.Pool().QueryRow(e.ctx, `
insert into linear_job.jobtrace_applications (profile_id, status, job_title, job_company)
values ($1::uuid, 'applied', 'Search Link Engineer', 'Searchlight Co')
returning id::text`, member).Scan(&applicationID); err != nil {
		t.Fatal(err)
	}

	hits, err := e.hub().SearchCareerEntities(e.ctx, member, "Searchlight", 10)
	if err != nil {
		t.Fatal(err)
	}
	for _, hit := range hits {
		if hit.Kind != "job_application" || hit.ID != applicationID {
			continue
		}
		if want := "/jobs/pipeline?app=" + applicationID; hit.URL != want {
			t.Fatalf("application hit url = %q, want %q", hit.URL, want)
		}
		return
	}
	t.Fatalf("search did not return application %s: %+v", applicationID, hits)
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
		_, _ = e.db.Pool().Exec(bg, `delete from linear_job.jobtrace_companies where slug in ('ext-stealth-34', 'jobless-curated-34', 'public-curated-34')`)
	}
	cleanup()
	t.Cleanup(cleanup)

	var extCoID, joblessCoID, publicCoID string
	if err := e.db.Pool().QueryRow(e.ctx, `
insert into linear_job.jobtrace_companies (name, slug, ats_provider, board_token, domain)
values ('StealthCapture34 Labs', 'ext-stealth-34', 'extension', 'ext-stealth-34', 'stealthcapture34.test')
returning id::text`).Scan(&extCoID); err != nil {
		t.Fatal(err)
	}
	if _, err := e.db.Pool().Exec(e.ctx, `
insert into linear_job.jobtrace_jobs (company_id, external_id, title, apply_url, status, hidden, owner_profile_id)
values ($1::uuid, 'ext-1', 'Principal Engineer', 'https://stealthcapture34.test/jobs/1', 'active', false, $2::uuid)`, extCoID, owner); err != nil {
		t.Fatal(err)
	}
	if err := e.db.Pool().QueryRow(e.ctx, `
insert into linear_job.jobtrace_companies (name, slug, ats_provider, board_token, domain)
values ('StealthCapture34 Dormant', 'jobless-curated-34', 'greenhouse', 'jobless-curated-34', 'dormant34.test')
returning id::text`).Scan(&joblessCoID); err != nil {
		t.Fatal(err)
	}
	_ = joblessCoID
	if err := e.db.Pool().QueryRow(e.ctx, `
insert into linear_job.jobtrace_companies (name, slug, ats_provider, board_token, domain)
values ('StealthCapture34 Public', 'public-curated-34', 'greenhouse', 'public-curated-34', 'public34.test')
returning id::text`).Scan(&publicCoID); err != nil {
		t.Fatal(err)
	}
	if _, err := e.db.Pool().Exec(e.ctx, `
insert into linear_job.jobtrace_jobs (company_id, external_id, title, apply_url, status, hidden)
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
