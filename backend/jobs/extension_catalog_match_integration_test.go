//go:build integration

package jobs

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/LinearBits/linear-job/jobs/ingest"
)

// TestMatchCatalogJobIntegration runs the Companion's catalog lookup and the
// capture's catalogJobId link against a migrated Postgres database.
func TestMatchCatalogJobIntegration(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)

	const (
		ownerID     = "f1000000-0000-4000-8000-000000000001"
		otherID     = "f1000000-0000-4000-8000-000000000002"
		canonID     = "f4000000-0000-4000-8000-000000000001"
		boardGH     = "f2000000-0000-4000-8000-000000000001"
		boardFeed   = "f2000000-0000-4000-8000-000000000002"
		boardWrong  = "f2000000-0000-4000-8000-000000000003"
		jobPrimary  = "f3000000-0000-4000-8000-000000000001"
		jobDup      = "f3000000-0000-4000-8000-000000000002"
		jobBackend  = "f3000000-0000-4000-8000-000000000003"
		jobClosed   = "f3000000-0000-4000-8000-000000000004"
		jobMislink  = "f3000000-0000-4000-8000-000000000005"
		jobForeign  = "f3000000-0000-4000-8000-000000000006"
		jobHidden   = "f3000000-0000-4000-8000-000000000007"
		companyName = "Zephyrion Labs"
	)
	cleanup := func() {
		bg := context.Background()
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_applications where profile_id in ($1::uuid, $2::uuid)`, ownerID, otherID)
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_job_sources where canonical_job_id in (select id from linear_job.jobtrace_jobs where owner_profile_id in ($1::uuid, $2::uuid) or company_id in ($3::uuid, $4::uuid, $5::uuid))`, ownerID, otherID, boardGH, boardFeed, boardWrong)
		_, _ = db.Pool().Exec(bg, `update linear_job.jobtrace_jobs set canonical_job_id = null where company_id in ($1::uuid, $2::uuid, $3::uuid)`, boardGH, boardFeed, boardWrong)
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_jobs where owner_profile_id in ($1::uuid, $2::uuid) or company_id in ($3::uuid, $4::uuid, $5::uuid)`, ownerID, otherID, boardGH, boardFeed, boardWrong)
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_companies where id in ($1::uuid, $2::uuid, $3::uuid) or slug like 'ext-zephyrion%'`, boardGH, boardFeed, boardWrong)
		_, _ = db.Pool().Exec(bg, `delete from linear_job.companies where id = $1::uuid`, canonID)
		_, _ = db.Pool().Exec(bg, `delete from public.profiles where id in ($1::uuid, $2::uuid)`, ownerID, otherID)
	}
	cleanup()
	t.Cleanup(cleanup)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%v\n%s", err, sql)
		}
	}

	ghURL := "https://boards.greenhouse.io/zephyrion/jobs/9001"
	exec(`insert into public.profiles (id) values ($1::uuid), ($2::uuid)`, ownerID, otherID)
	exec(`insert into linear_job.companies (id, slug, name, normalized_name, logo_url) values ($1::uuid, 'zephyrion-labs-int', $2, $3, 'https://logo.test/canonical.png')`,
		canonID, companyName, ingest.CompanyNormalizedKey(companyName))
	exec(`insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token, auto_created, canonical_company_id, logo_url) values
		($1::uuid, $4, 'zephyrion-gh-int', 'greenhouse', 'zephyrion', false, $5::uuid, ''),
		($2::uuid, $4, 'simplify-zephyrion-int', 'simplify_newgrad', 'simplify:zephyrion', true, $5::uuid, 'https://logo.test/feed.png'),
		($3::uuid, 'Other Corp Int', 'simplify-other-corp-int', 'simplify_newgrad', 'simplify:other', true, $5::uuid, '')`,
		boardGH, boardFeed, boardWrong, companyName, canonID)
	fp := ingest.BuildDedupeFingerprint(canonID, "Platform Engineer", "Austin, TX", false)
	exec(`insert into linear_job.jobtrace_jobs
		(id, company_id, external_id, title, location, apply_url, canonical_apply_url, dedupe_fingerprint, status, description, skills,
		 comp_min, comp_max, comp_currency, comp_unit, posted_at, work_mode, employment_type, seniority, source_priority, first_seen_at)
	values
		($1::uuid, $2::uuid, '9001', 'Platform Engineer', 'Austin, TX', $3, $4, $5, 'active', $6, '{go,kubernetes}',
		 150000, 190000, 'USD', 'year', now() - interval '3 days', 'on_site', 'full_time', 'mid', 100, now() - interval '3 days')`,
		jobPrimary, boardGH, ghURL, ingest.CanonicalizeApplyURL(ghURL), fp,
		"Build the platform.   We run Go services on Kubernetes across three regions and care deeply about reliability, observability and developer experience for every product team that ships on top of us. You will own the deploy pipeline, the service mesh, and the paved road that hundreds of engineers rely on every single day.")
	exec(`insert into linear_job.jobtrace_jobs
		(id, company_id, external_id, title, location, apply_url, canonical_apply_url, status, canonical_job_id, is_canonical, first_seen_at)
	values ($1::uuid, $2::uuid, 'feed-1', 'Platform Engineer', 'Austin, TX', 'https://simplify.jobs/p/zephyrion-1', 'simplify.jobs/p/zephyrion-1', 'active', $3::uuid, false, now() - interval '2 days')`,
		jobDup, boardFeed, jobPrimary)
	exec(`insert into linear_job.jobtrace_jobs (id, company_id, external_id, title, location, apply_url, status, first_seen_at, owner_profile_id, hidden) values
		($1::uuid, $5::uuid, '9002', 'Senior Backend Engineer, Payments', 'Remote', 'https://boards.greenhouse.io/zephyrion/jobs/9002', 'active', now() - interval '1 day', null, false),
		($2::uuid, $5::uuid, '9003', 'Data Engineer', 'Austin, TX', 'https://boards.greenhouse.io/zephyrion/jobs/9003', 'gone', now() - interval '9 days', null, false),
		($3::uuid, $6::uuid, 'other-1', 'Senior Backend Engineer', 'Remote', 'https://simplify.jobs/p/other-1', 'active', now(), null, false),
		($4::uuid, $5::uuid, '9004', 'Staff Engineer', 'Remote', 'https://boards.greenhouse.io/zephyrion/jobs/9004', 'active', now(), $7::uuid, false),
		($8::uuid, $5::uuid, '9005', 'Hidden Engineer', 'Remote', 'https://boards.greenhouse.io/zephyrion/jobs/9005', 'active', now(), null, true)`,
		jobBackend, jobClosed, jobMislink, jobForeign, boardGH, boardWrong, otherID, jobHidden)
	exec(`update linear_job.jobtrace_jobs set canonical_apply_url = 'boards.greenhouse.io/zephyrion/jobs/9004' where id = $1::uuid`, jobForeign)

	match := func(name, profileID string, in CatalogMatchInput) CatalogMatch {
		t.Helper()
		out, err := repo.MatchCatalogJob(ctx, profileID, in)
		if err != nil {
			t.Fatalf("%s: MatchCatalogJob: %v", name, err)
		}
		return out
	}
	roleIDs := func(roles []CatalogMatchRole) map[string]bool {
		ids := make(map[string]bool, len(roles))
		for _, r := range roles {
			ids[r.ID] = true
		}
		return ids
	}

	byURL := match("page url", ownerID, CatalogMatchInput{PageURLs: catalogApplyURLForms(ghURL+"?gh_src=li", ghURL)})
	if !byURL.Matched || byURL.Confidence != "exact" || byURL.MatchedBy != "url" || byURL.Job == nil || byURL.Job.ID != jobPrimary {
		t.Fatalf("page url match = %+v", byURL)
	}
	job := byURL.Job
	if job.SalaryMin == nil || *job.SalaryMin != 150000 || job.SalaryPeriod != "year" || job.PostedAt == nil || job.Source != "greenhouse" ||
		job.Origin != "public_catalog" || job.CompanyID != boardGH || job.Company != companyName || len(job.Skills) != 2 || len([]rune(job.DescriptionPreview)) > catalogMatchPreviewRunes {
		t.Fatalf("job = %+v", job)
	}
	if byURL.Company == nil || byURL.Company.ID != boardGH || byURL.Company.OpenRoles != 2 || byURL.Company.LogoURL != "https://logo.test/feed.png" {
		t.Fatalf("company = %+v", byURL.Company)
	}
	if ids := roleIDs(byURL.CompanyRoles); len(ids) != 1 || !ids[jobBackend] {
		t.Fatalf("company roles = %+v", byURL.CompanyRoles)
	}

	byDup := match("duplicate apply url", ownerID, CatalogMatchInput{ApplyURLs: []string{"simplify.jobs/p/zephyrion-1"}})
	if byDup.MatchedBy != "applyUrl" || byDup.Job == nil || byDup.Job.ID != jobPrimary {
		t.Fatalf("duplicate apply url match = %+v", byDup)
	}

	byATS := match("ats id", ownerID, CatalogMatchInput{ATSProvider: "greenhouse", ExternalJobID: "9001", BoardToken: "zephyrion"})
	if byATS.Confidence != "exact" || byATS.MatchedBy != "atsId" || byATS.Job == nil || byATS.Job.ID != jobPrimary {
		t.Fatalf("ats match = %+v", byATS)
	}

	byFP := match("fingerprint", ownerID, CatalogMatchInput{Title: "Platform Engineer", Company: companyName, Location: "Austin, TX"})
	if byFP.Confidence != "strong" || byFP.MatchedBy != "fingerprint" || byFP.Job == nil || byFP.Job.ID != jobPrimary {
		t.Fatalf("fingerprint match = %+v", byFP)
	}

	byTitle := match("title", ownerID, CatalogMatchInput{Title: "Senior Backend Engineer", Company: companyName, Location: "Remote"})
	if byTitle.Confidence != "possible" || byTitle.MatchedBy != "title" || byTitle.Job == nil || byTitle.Job.ID != jobBackend {
		t.Fatalf("title match = %+v", byTitle)
	}
	if ids := roleIDs(byTitle.Candidates); len(ids) != 1 || !ids[jobBackend] {
		t.Fatalf("candidates = %+v (the mislinked board's role must not count)", byTitle.Candidates)
	}
	if ids := roleIDs(byTitle.CompanyRoles); len(ids) != 1 || !ids[jobPrimary] {
		t.Fatalf("title company roles = %+v", byTitle.CompanyRoles)
	}

	foreign := match("foreign clip", ownerID, CatalogMatchInput{PageURLs: []string{"boards.greenhouse.io/zephyrion/jobs/9004"}})
	if foreign.Matched || foreign.Job != nil {
		t.Fatalf("another member's clip matched: %+v", foreign)
	}
	if own := match("own clip", otherID, CatalogMatchInput{PageURLs: []string{"boards.greenhouse.io/zephyrion/jobs/9004"}}); own.Job == nil || own.Job.ID != jobForeign || own.Job.Origin != "account_clip" {
		t.Fatalf("owner did not match their own clip: %+v", own)
	}
	for _, r := range append(byURL.CompanyRoles, byTitle.CompanyRoles...) {
		if r.ID == jobForeign || r.ID == jobHidden || r.ID == jobClosed {
			t.Fatalf("company roles leaked %s", r.ID)
		}
	}

	none := match("none", ownerID, CatalogMatchInput{Title: "Barista", Company: "Nobody Coffee Int"})
	if none.Matched || none.Confidence != "none" || none.Company != nil || len(none.CompanyRoles) != 0 {
		t.Fatalf("none = %+v", none)
	}

	capture := func(url, catalogJobID string) string {
		t.Helper()
		rec, _, err := repo.UpsertExtensionCapture(ctx, ownerID, ExtensionCaptureInput{
			SourceURL:        url,
			CanonicalURL:     url,
			ATSProvider:      "linkedin",
			Title:            "Platform Engineer (LinkedIn)",
			Company:          companyName,
			Status:           "saved",
			CapturePayload:   json.RawMessage(`{"applyUrl":"https://boards.greenhouse.io/zephyrion/jobs/9001"}`),
			DetectionPayload: json.RawMessage(`{}`),
			CatalogJobID:     catalogJobID,
		})
		if err != nil {
			t.Fatalf("UpsertExtensionCapture: %v", err)
		}
		var linked string
		if err := db.Pool().QueryRow(ctx, `select coalesce(job_id::text, '') from linear_job.jobtrace_applications where id = $1::uuid`, rec.ApplicationID).Scan(&linked); err != nil {
			t.Fatal(err)
		}
		return linked
	}
	if linked := capture("https://www.linkedin.com/jobs/view/9001001", jobDup); linked != jobPrimary {
		t.Fatalf("catalogJobId linked %q, want canonical %s", linked, jobPrimary)
	}
	if linked := capture("https://www.linkedin.com/jobs/view/9001002", jobForeign); linked == jobForeign {
		t.Fatal("capture linked another member's clip")
	}
}
