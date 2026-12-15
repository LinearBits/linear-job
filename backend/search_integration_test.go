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
