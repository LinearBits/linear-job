package jobs

import (
	"context"
	"testing"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

// Board reliability is a platform aggregate, while the list of resting
// employer portals shows a member only the portals their own runs used.
func TestATSReliabilityKeepsOtherMembersSitesPrivate(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)
	const (
		member = "c3c3c3c3-0000-4000-8000-00000000c3a1"
		other  = "c3c3c3c3-0000-4000-8000-00000000c3b1"
		mine   = "greenhouse:telemetry-mine"
		theirs = "lever:telemetry-theirs"
	)
	cleanup := func() {
		bg := context.Background()
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), member, other)
		_, _ = db.Pool().Exec(bg, `delete from identity.users where id in ($1::uuid, $2::uuid)`, member, other)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_ai_apply_site_pacing where site_key in ($1, $2)`, mine, theirs)
	}
	cleanup()
	defer cleanup()
	for _, row := range []struct{ profile, site, provider string }{{member, mine, "greenhouse"}, {other, theirs, "lever"}} {
		if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, row.profile); err != nil {
			t.Fatal(err)
		}
		var appID string
		if err := db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_applications (profile_id, status, job_title, job_company)
values ($1::uuid, 'saved', 'Engineer', 'Acme') returning id::text`, row.profile).Scan(&appID); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Pool().Exec(ctx, `
insert into jobs.jobtrace_ai_apply_runs (profile_id, application_id, status, apply_url, ats_provider, site_key, finished_at)
values ($1::uuid, $2::uuid, 'failed', 'https://example.test/apply', $3, $4, now())`, row.profile, appID, row.provider, row.site); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Pool().Exec(ctx, `
insert into jobs.jobtrace_ai_apply_site_pacing (site_key, strikes, cooldown_until, cooldown_reason)
values ($1, 2, now() + interval '1 hour', 'captcha')`, row.site); err != nil {
			t.Fatal(err)
		}
	}

	providers, err := repo.QueryATSProviderHealth(ctx)
	if err != nil {
		t.Fatal(err)
	}
	cooling := map[string]int{}
	for _, p := range providers {
		cooling[p.ATSProvider] = p.ActiveSites
	}
	if cooling["greenhouse"] < 1 || cooling["lever"] < 1 {
		t.Fatalf("platform health should count resting sites per provider: %+v", providers)
	}

	sites, err := repo.QuerySiteCooldowns(ctx, member, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(sites) != 1 || sites[0].SiteKey != mine || sites[0].ATSProvider != "greenhouse" || sites[0].LastReason != "captcha" {
		t.Fatalf("a member sees only their own resting sites: %+v", sites)
	}
	all, err := repo.QuerySiteCooldowns(ctx, member, true)
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, s := range all {
		seen[s.SiteKey] = true
	}
	if !seen[mine] || !seen[theirs] {
		t.Fatalf("an operator sees every resting site: %+v", all)
	}
}
