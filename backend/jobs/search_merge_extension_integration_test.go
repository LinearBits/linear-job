package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

// TestSearchLocationMergeAndExtensionPromotionIntegration exercises the four core
// user requirements end-to-end against a real migrated Postgres database:
//   - FTS keyword search (programming terms like "Go", company names) & merged source facets,
//   - City radius + state + global country + Remote inclusion/isolation location search,
//   - Cross-source canonical merge retaining richest description/pay/coords + all sightings,
//   - Chrome extension LinkedIn capture promotion into owner-scoped jobtrace_jobs with privacy.
func TestSearchLocationMergeAndExtensionPromotionIntegration(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)

	const (
		ownerID    = "e1000000-0000-4000-8000-000000000001"
		otherID    = "e1000000-0000-4000-8000-000000000002"
		compGreen  = "e2000000-0000-4000-8000-000000000001"
		compRemot  = "e2000000-0000-4000-8000-000000000002"
		compUK     = "e2000000-0000-4000-8000-000000000003"
		jobCanonID = "e3000000-0000-4000-8000-000000000001"
		jobDupID   = "e3000000-0000-4000-8000-000000000002"
		jobUKCity  = "e3000000-0000-4000-8000-000000000003"
		jobUKRem   = "e3000000-0000-4000-8000-000000000004"
		jobUSRem   = "e3000000-0000-4000-8000-000000000005"
	)

	cleanup := func() {
		_, _ = db.Pool().Exec(context.Background(), `delete from linear_job.jobtrace_applications where profile_id in ($1::uuid, $2::uuid)`, ownerID, otherID)
		_, _ = db.Pool().Exec(context.Background(), `delete from linear_job.jobtrace_job_sources where canonical_job_id in ($1::uuid, $2::uuid) or source_job_id in ($1::uuid, $2::uuid)`, jobCanonID, jobDupID)
		_, _ = db.Pool().Exec(context.Background(), `delete from linear_job.jobtrace_jobs where owner_profile_id = $1::uuid or company_id in ($2::uuid, $3::uuid, $4::uuid)`, ownerID, compGreen, compRemot, compUK)
		_, _ = db.Pool().Exec(context.Background(), `delete from linear_job.jobtrace_companies where id in ($1::uuid, $2::uuid, $3::uuid) or slug like 'ext-%'`, compGreen, compRemot, compUK)
		_, _ = db.Pool().Exec(context.Background(), `delete from public.profiles where id in ($1::uuid, $2::uuid)`, ownerID, otherID)
	}
	cleanup()
	t.Cleanup(cleanup)

	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%v\n%s", err, sql)
		}
	}

	exec(`insert into public.profiles (id) values ($1::uuid), ($2::uuid)`, ownerID, otherID)
	exec(`insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token) values
		($1::uuid, 'Apex Stripe Systems', 'apex-stripe-int', 'greenhouse', 'apex-stripe-int'),
		($2::uuid, 'Apex Stripe Systems', 'remotive-apex-stripe-int', 'remotive', 'remotive:apex-stripe-int'),
		($3::uuid, 'Thames Cloud Ltd', 'thames-cloud-int', 'lever', 'thames-cloud-int')`, compGreen, compRemot, compUK)

	// 1) Cross-source rich field merge: canonical has sparse description/salary/coords; duplicate has full details.
	exec(`insert into linear_job.jobtrace_jobs
		(id, company_id, external_id, title, location, remote, work_mode, department, role_category, description, apply_url, skills, first_seen_at)
	values
		($1::uuid, $3::uuid, 'gh-1', 'Senior Platform Engineer', 'Austin, TX', false, 'on_site', 'Platform', 'backend',
		 'Build Go microservices and distributed queues.', 'https://boards.greenhouse.io/apex/jobs/1', '{go,postgres}', now() - interval '2 hours'),
		($2::uuid, $4::uuid, 'rm-1', 'Senior Platform Engineer', 'Austin, TX, United States', false, 'on_site', 'Platform', 'backend',
		 'Build high-throughput Go microservices, Kafka pipelines, and PostgreSQL storage layers for global payments with full relocation and health benefits.',
		 'https://remotive.com/remote-jobs/software-dev/senior-platform-1', '{go,kafka,postgres}', now() - interval '3 hours')`,
		jobCanonID, jobDupID, compGreen, compRemot)
	exec(`update linear_job.jobtrace_jobs
		set salary_min = 185000, salary_max = 225000, salary_currency = 'USD',
		    comp_min = 185000, comp_max = 225000, comp_unit = 'year', comp_source = 'posting',
		    benefits = '{Health insurance,401(k) match}', industry = 'Fintech', company_size = '201-500',
		    latitude = 30.2672, longitude = -97.7431, geocode_status = 'ok'
		where id = $1::uuid`, jobDupID)

	wUID, err := database.ParseUUID(jobCanonID)
	if err != nil {
		t.Fatal(err)
	}
	sUID, err := database.ParseUUID(jobDupID)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Q.MergeJobRichFieldsToCanonical(ctx, postgres.MergeJobRichFieldsToCanonicalParams{
		WinnerID: wUID,
		SourceID: sUID,
	}); err != nil {
		t.Fatalf("MergeJobRichFieldsToCanonical: %v", err)
	}
	exec(`insert into linear_job.jobtrace_job_sources (canonical_job_id, source_job_id, source, company_name, external_id, apply_url)
		values
		($1::uuid, $1::uuid, 'greenhouse', 'Apex Stripe Systems', 'gh-1', 'https://boards.greenhouse.io/apex/jobs/1'),
		($1::uuid, $2::uuid, 'remotive', 'Apex Stripe Systems', 'rm-1', 'https://remotive.com/remote-jobs/software-dev/senior-platform-1')`,
		jobCanonID, jobDupID)
	exec(`update linear_job.jobtrace_jobs set canonical_job_id = $1::uuid, is_canonical = false, hidden = true, moderation_reason = 'duplicate_job' where id = $2::uuid`,
		jobCanonID, jobDupID)

	// Add global UK & US jobs to verify state/country/remote isolation.
	exec(`insert into linear_job.jobtrace_jobs
		(id, company_id, external_id, title, location, remote, work_mode, role_category, description, apply_url, skills, latitude, longitude, geocode_status)
	values
		($1::uuid, $4::uuid, 'uk-city', 'React Staff Engineer', 'London, United Kingdom', false, 'hybrid', 'frontend',
		 'Lead React and TypeScript design systems in London.', 'https://jobs.lever.co/thames/1', '{react,typescript}', 51.5072, -0.1276, 'ok'),
		($2::uuid, $4::uuid, 'uk-rem', 'Distributed Systems Engineer', 'Remote - UK', true, 'remote', 'backend',
		 'Work remotely across United Kingdom on distributed Go storage.', 'https://jobs.lever.co/thames/2', '{go}', null, null, 'skipped'),
		($3::uuid, $5::uuid, 'us-rem', 'Cloud Reliability Engineer', 'Remote - US', true, 'remote', 'devops',
		 'US remote SRE role on Kubernetes and Terraform.', 'https://boards.greenhouse.io/apex/jobs/2', '{kubernetes,terraform}', null, null, 'skipped')`,
		jobUKCity, jobUKRem, jobUSRem, compUK, compGreen)

	// Assert merged job detail retains richest fields + both source sightings.
	detail, err := repo.GetJob(ctx, jobCanonID)
	if err != nil || detail == nil {
		t.Fatalf("GetJob merged = %+v, err=%v", detail, err)
	}
	if detail.SalaryMin == nil || *detail.SalaryMin != 185000 || detail.CompUnit != "year" || detail.Industry != "Fintech" {
		t.Fatalf("merged comp/industry not preserved: %+v", detail)
	}
	if detail.Latitude == nil || *detail.Latitude < 30.0 || !slices.Contains(detail.Benefits, "401(k) match") {
		t.Fatalf("merged coords/benefits not preserved: lat=%v benefits=%v", detail.Latitude, detail.Benefits)
	}
	canonID, sightings, err := repo.ListJobSourceSightings(ctx, jobCanonID)
	if err != nil || canonID != jobCanonID || len(sightings) != 2 {
		t.Fatalf("ListJobSourceSightings = canon:%s len:%d (%v)", canonID, len(sightings), err)
	}

	// Keyword FTS: short programming term "Go" (now indexed with 'simple' + skills) + company name "Stripe".
	goPage, err := repo.ListJobs(ctx, JobFilter{Q: "Go", Limit: 20})
	if err != nil {
		t.Fatal(err)
	}
	if !hasJobID(goPage.Jobs, jobCanonID) || !hasJobID(goPage.Jobs, jobUKRem) {
		t.Fatalf("Q=Go missed Go jobs: got %v", jobIDs(goPage.Jobs))
	}
	companyPage, err := repo.ListJobs(ctx, JobFilter{Q: "Stripe", Source: "remotive", Limit: 20})
	if err != nil {
		t.Fatal(err)
	}
	if !hasJobID(companyPage.Jobs, jobCanonID) || companyPage.Facets == nil || companyPage.Facets.Counts == nil || companyPage.Facets.Counts.Sources["remotive"] < 1 {
		t.Fatalf("merged source filter/facet failed: total=%d facets=%+v jobs=%v", companyPage.Total, companyPage.Facets, jobIDs(companyPage.Jobs))
	}

	// Location filtering: Austin, TX + Remote (includes US Remote, excludes UK Remote/London); IncludeRemote=false drops US Remote.
	austinWithRemote, err := repo.ListJobs(ctx, JobFilter{
		Location: "Austin, TX", Lat: 30.2672, Lng: -97.7431, RadiusKm: 50,
		Limit: 20,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !hasJobID(austinWithRemote.Jobs, jobCanonID) || !hasJobID(austinWithRemote.Jobs, jobUSRem) || hasJobID(austinWithRemote.Jobs, jobUKRem) {
		t.Fatalf("Austin+Remote mismatch: got %v", jobIDs(austinWithRemote.Jobs))
	}
	noRemote := false
	austinOnly, err := repo.ListJobs(ctx, JobFilter{
		Location: "Austin, TX", Lat: 30.2672, Lng: -97.7431, RadiusKm: 50,
		IncludeRemote: &noRemote, Limit: 20,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !hasJobID(austinOnly.Jobs, jobCanonID) || hasJobID(austinOnly.Jobs, jobUSRem) {
		t.Fatalf("Austin sans remote mismatch: got %v", jobIDs(austinOnly.Jobs))
	}

	// State-level filter "Texas" matches Austin, TX + US Remote (not London/UK).
	texasPage, err := repo.ListJobs(ctx, JobFilter{Location: "Texas", Limit: 20})
	if err != nil {
		t.Fatal(err)
	}
	if !hasJobID(texasPage.Jobs, jobCanonID) || hasJobID(texasPage.Jobs, jobUKCity) {
		t.Fatalf("Texas filter mismatch: got %v", jobIDs(texasPage.Jobs))
	}

	// Country-level filter "United Kingdom" includes London & Remote - UK, excludes Austin & Remote - US.
	ukPage, err := repo.ListJobs(ctx, JobFilter{Location: "United Kingdom", Limit: 20})
	if err != nil {
		t.Fatal(err)
	}
	if !hasJobID(ukPage.Jobs, jobUKCity) || !hasJobID(ukPage.Jobs, jobUKRem) || hasJobID(ukPage.Jobs, jobCanonID) || hasJobID(ukPage.Jobs, jobUSRem) {
		t.Fatalf("United Kingdom filter mismatch: got %v", jobIDs(ukPage.Jobs))
	}

	// Extension capture promotion: LinkedIn job clipped by owner promotes to owner-scoped jobtrace_jobs row.
	rec, created, err := repo.UpsertExtensionCapture(ctx, ownerID, ExtensionCaptureInput{
		SourceURL:        "https://www.linkedin.com/jobs/view/4242424242/",
		CanonicalURL:     "https://www.linkedin.com/jobs/view/4242424242/",
		ATSProvider:      "generic",
		ExternalJobID:    "li-4242424242",
		Title:            "Principal Distributed Go Engineer",
		Company:          "Monzo Bank",
		Location:         "London, United Kingdom",
		Description:      "Build core ledger services in Go and Kubernetes for Monzo.",
		Status:           "saved",
		CapturePayload:   json.RawMessage(`{"location":"London, United Kingdom","description":"Build core ledger services in Go and Kubernetes for Monzo."}`),
		DetectionPayload: json.RawMessage(`{}`),
	})
	if err != nil || !created || rec.ApplicationID == "" {
		t.Fatalf("UpsertExtensionCapture failed: created=%v rec=%+v err=%v", created, rec, err)
	}

	for _, description := range []string{
		"Build core ledger services in Go and Kubernetes for Monzo. Own Python automation and Kafka streaming with PostgreSQL storage, architectural reviews and mentoring.",
		"Build Go services.",
	} {
		payload, _ := json.Marshal(map[string]any{"description": description, "location": "", "applyUrl": nil})
		updated, wasCreated, err := repo.UpsertExtensionCapture(ctx, ownerID, ExtensionCaptureInput{
			CanonicalURL: "https://www.linkedin.com/jobs/view/4242424242/",
			ATSProvider:  "generic", Status: "saved", Description: description,
			CapturePayload: payload, DetectionPayload: json.RawMessage(`{}`),
		})
		if err != nil || wasCreated || updated.ApplicationID != rec.ApplicationID {
			t.Fatalf("reimport created duplicate or failed: %+v %v %v", updated, wasCreated, err)
		}
	}
	var captureDescription, capturedLocation, jobDescription string
	if err := db.Pool().QueryRow(ctx, `select a.capture_payload->>'description', a.capture_payload->>'location', j.description
from linear_job.jobtrace_applications a join linear_job.jobtrace_jobs j on j.id = a.job_id
where a.id = $1::uuid`, rec.ApplicationID).Scan(&captureDescription, &capturedLocation, &jobDescription); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(captureDescription, "Python") || !strings.Contains(jobDescription, "Python") || capturedLocation != "London, United Kingdom" {
		t.Fatalf("sparse reimport lost rich content: %q %q %q", captureDescription, capturedLocation, jobDescription)
	}

	// Owner sees personal promoted job in catalog search; anonymous and other users do not.
	ownerPage, err := repo.ListJobs(ctx, JobFilter{Q: "Monzo", ViewerProfileID: ownerID, Limit: 20})
	if err != nil {
		t.Fatal(err)
	}
	var clippedID string
	for _, j := range ownerPage.Jobs {
		if j.IsPersonal && j.Title == "Principal Distributed Go Engineer" {
			clippedID = j.ID
		}
	}
	if clippedID == "" {
		t.Fatalf("owner did not see promoted LinkedIn clip in ListJobs: %+v", ownerPage.Jobs)
	}

	otherPage, err := repo.ListJobs(ctx, JobFilter{Q: "Monzo", ViewerProfileID: otherID, Limit: 20})
	if err != nil {
		t.Fatal(err)
	}
	if hasJobID(otherPage.Jobs, clippedID) {
		t.Fatalf("other user saw owner's private extension job %s", clippedID)
	}

	// HTTP GetJob allows owner and returns 404 for anonymous and other user.
	ownerH := newTestHandler(repo, fakeAuth{p: &profile.Profile{ID: ownerID}}, nil, nil, nil, nil)
	resOwner := httptest.NewRecorder()
	reqOwner := httptest.NewRequest(http.MethodGet, "/api/jobs/jobs/"+clippedID, nil)
	reqOwner.SetPathValue("id", clippedID)
	ownerH.handleGetJob(resOwner, reqOwner)
	if resOwner.Code != http.StatusOK {
		t.Fatalf("owner GetJob status = %d: %s", resOwner.Code, resOwner.Body.String())
	}

	otherH := newTestHandler(repo, fakeAuth{p: &profile.Profile{ID: otherID}}, nil, nil, nil, nil)
	resOther := httptest.NewRecorder()
	reqOther := httptest.NewRequest(http.MethodGet, "/api/jobs/jobs/"+clippedID, nil)
	reqOther.SetPathValue("id", clippedID)
	otherH.handleGetJob(resOther, reqOther)
	if resOther.Code != http.StatusNotFound {
		t.Fatalf("other user GetJob status = %d, want 404", resOther.Code)
	}

	anonH := newTestHandler(repo, fakeAuth{}, nil, nil, nil, nil)
	resAnon := httptest.NewRecorder()
	reqAnon := httptest.NewRequest(http.MethodGet, "/api/jobs/jobs/"+clippedID, nil)
	reqAnon.SetPathValue("id", clippedID)
	anonH.handleGetJob(resAnon, reqAnon)
	if resAnon.Code != http.StatusNotFound {
		t.Fatalf("anonymous GetJob status = %d, want 404", resAnon.Code)
	}
}

func hasJobID(jobs []JobSummary, target string) bool {
	for _, j := range jobs {
		if j.ID == target {
			return true
		}
	}
	return false
}

func jobIDs(jobs []JobSummary) []string {
	out := make([]string, 0, len(jobs))
	for _, j := range jobs {
		out = append(out, j.ID)
	}
	return out
}
