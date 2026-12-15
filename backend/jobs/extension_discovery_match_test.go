package jobs

import (
	"context"
	"testing"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/jobs/ingest"
)

func TestCapturePrefersExactURLAndLeavesAmbiguousRolesPrivate(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	var pid, company, exact, other string
	if err := db.Pool().QueryRow(ctx, `insert into public.profiles(id) values(gen_random_uuid()) returning id::text`).Scan(&pid); err != nil {
		t.Fatal(err)
	}
	const name = "Capture Discovery Match Fixture"
	t.Cleanup(func() {
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_applications where profile_id=$1::uuid`, pid)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_companies where name=$1`, name)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_company_discovery where company_name=$1`, name)
		_, _ = db.Pool().Exec(ctx, `delete from public.profiles where id=$1::uuid`, pid)
	})
	if err := db.Pool().QueryRow(ctx, `insert into linear_job.jobtrace_companies(name,slug,ats_provider,board_token) values($1,'capture-discovery-match-fixture','lever','capture-discovery-match-fixture') returning id::text`, name).Scan(&company); err != nil {
		t.Fatal(err)
	}
	fp := ingest.BuildDedupeFingerprint(ingest.CompanyNormalizedKey(name), "Java Engineer", "New York, NY", false)
	for i, dest := range []*string{&exact, &other} {
		external := []string{"one", "two"}[i]
		if err := db.Pool().QueryRow(ctx, `insert into linear_job.jobtrace_jobs(company_id,external_id,title,location,canonical_apply_url,dedupe_fingerprint,source_priority)
values($1::uuid,$2,'Java Engineer','New York, NY',$3,$4,$5) returning id::text`, company, external, "jobs.lever.co/capture-discovery-match-fixture/"+external, fp, i*100).Scan(dest); err != nil {
			t.Fatal(err)
		}
	}
	profileUUID, err := database.ParseUUID(pid)
	if err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(db)
	capture := func(url string) string {
		t.Helper()
		var id, job string
		if err := db.Pool().QueryRow(ctx, `insert into linear_job.jobtrace_applications(profile_id,job_title,job_company,source_url,canonical_url)
values($1::uuid,'Java Engineer',$2,$3,$3) returning id::text`, pid, name, url).Scan(&id); err != nil {
			t.Fatal(err)
		}
		repo.promoteOrLinkExtensionJob(ctx, profileUUID, id, ExtensionCaptureInput{Title: "Java Engineer", Company: name, Location: "New York, NY", CanonicalURL: url, SourceURL: url})
		if err := db.Pool().QueryRow(ctx, `select coalesce(job_id::text,'') from linear_job.jobtrace_applications where id=$1::uuid`, id).Scan(&job); err != nil {
			t.Fatal(err)
		}
		return job
	}
	if got := capture("https://jobs.lever.co/capture-discovery-match-fixture/one"); got != exact {
		t.Fatalf("exact URL linked to %s, expected %s", got, exact)
	}
	got := capture("https://www.linkedin.com/jobs/view/ambiguous-fixture")
	if got == "" || got == exact || got == other {
		t.Fatalf("ambiguous role incorrectly linked: %s", got)
	}
	var owner string
	if err := db.Pool().QueryRow(ctx, `select owner_profile_id::text from linear_job.jobtrace_jobs where id=$1::uuid`, got).Scan(&owner); err != nil || owner != pid {
		t.Fatalf("ambiguous capture not private: %s %v", owner, err)
	}
}
