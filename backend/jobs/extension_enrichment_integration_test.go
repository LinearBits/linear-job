package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestExtensionEnrichmentIntegration(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	const owner = "e9100000-0000-4000-8000-000000000001"
	const other = "e9100000-0000-4000-8000-000000000002"
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`insert into public.profiles(id) values($1::uuid),($2::uuid)`, owner, other)
	t.Cleanup(func() {
		exec(`delete from linear_job.jobtrace_applications where profile_id in ($1::uuid,$2::uuid)`, owner, other)
		exec(`delete from linear_job.jobtrace_jobs where owner_profile_id=$1::uuid`, owner)
		exec(`delete from public.profiles where id in ($1::uuid,$2::uuid)`, owner, other)
	})
	input := ExtensionCaptureInput{SourceURL: "https://careers.example.test/jobs/enrichment-42", CanonicalURL: "https://careers.example.test/jobs/enrichment-42", ATSProvider: "generic", Title: "Platform Engineer", Company: "Enrichment Test Employer", Status: "saved", CapturePayload: json.RawMessage(`{"description":"Build services.","applyUrl":"https://boards.greenhouse.io/enrichment/jobs/42"}`), Description: "Build services.", DetectionPayload: json.RawMessage(`{"insights":{"skills":["Go"]}}`)}
	record, created, err := repo.UpsertExtensionCapture(ctx, owner, input)
	if err != nil || !created {
		t.Fatalf("create: %v %v", created, err)
	}
	exec(`update linear_job.jobtrace_applications set status='interviewing' where id=$1::uuid`, record.ApplicationID)
	input.CanonicalURL = "https://boards.greenhouse.io/enrichment/jobs/42"
	input.SourceURL = input.CanonicalURL
	input.RefreshOnly = true
	input.Description = "Build services. This is a hybrid role working with PostgreSQL."
	input.CapturePayload = json.RawMessage(`{"description":"Build services. This is a hybrid role working with PostgreSQL."}`)
	input.DetectionPayload = json.RawMessage(`{"datePosted":"2026-01-01","insights":{"skills":["Rust"],"workplaceType":"Hybrid","employmentTypes":["Full-time"],"salary":{"min":60,"max":85,"currency":"USD","unit":"hour"}}}`)
	_, created, err = repo.UpsertExtensionCapture(ctx, owner, input)
	if err != nil || created {
		t.Fatalf("refresh: %v %v", created, err)
	}
	var status, description, mode, unit, currency string
	var minimum int
	err = db.Pool().QueryRow(ctx, `select a.status,j.description,j.work_mode,j.comp_unit,j.salary_currency,j.comp_min from linear_job.jobtrace_applications a join linear_job.jobtrace_jobs j on j.id=a.job_id where a.id=$1::uuid`, record.ApplicationID).Scan(&status, &description, &mode, &unit, &currency, &minimum)
	if err != nil {
		t.Fatal(err)
	}
	if status != "interviewing" || description != input.Description || mode != "hybrid" || unit != "hour" || currency != "USD" || minimum != 60 {
		t.Fatalf("unexpected enriched state: %s %s %s %s %s %d", status, description, mode, unit, currency, minimum)
	}
	var metadataOK bool
	if err = db.Pool().QueryRow(ctx, `select detection_payload->'insights'->'skills' @> '["Go","Rust"]'::jsonb and canonical_url='https://careers.example.test/jobs/enrichment-42' from linear_job.jobtrace_applications where id=$1::uuid`, record.ApplicationID).Scan(&metadataOK); err != nil {
		t.Fatal(err)
	}
	if !metadataOK {
		t.Fatal("employer-page alias or nested skills merge failed")
	}
	input.Description = "An unrelated and much longer paragraph should never replace an existing description simply because it contains more characters and marketing text."
	input.CapturePayload = json.RawMessage(`{}`)
	input.DetectionPayload = json.RawMessage(`{"insights":{"salary":{"min":1,"max":2,"currency":"EUR","unit":"year"},"workplaceType":""}}`)
	if _, _, err = repo.UpsertExtensionCapture(ctx, owner, input); err != nil {
		t.Fatal(err)
	}
	var preserved string
	if err = db.Pool().QueryRow(ctx, `select j.description from linear_job.jobtrace_applications a join linear_job.jobtrace_jobs j on j.id=a.job_id where a.id=$1::uuid`, record.ApplicationID).Scan(&preserved); err != nil {
		t.Fatal(err)
	}
	if preserved != description {
		t.Fatal("unrelated longer description replaced existing text")
	}
	if _, _, err = repo.UpsertExtensionCapture(ctx, other, input); !errors.Is(err, errExtensionRefreshUntracked) {
		t.Fatalf("cross-account refresh: %v", err)
	}
	input.CanonicalURL = "https://careers.example.test/jobs/missing"
	input.SourceURL = input.CanonicalURL
	if _, _, err = repo.UpsertExtensionCapture(ctx, owner, input); !errors.Is(err, errExtensionRefreshUntracked) {
		t.Fatalf("untracked refresh: %v", err)
	}
	input.RefreshOnly = false
	input.ATSProvider = "greenhouse"
	input.ATSTenant = "enrichment-test"
	input.ExternalJobID = "different-requisition"
	second, isNew, err := repo.UpsertExtensionCapture(ctx, owner, input)
	if err != nil || !isNew || second.ApplicationID == record.ApplicationID {
		t.Fatalf("distinct requisition merged: %v %v", isNew, err)
	}
	var firstJob, secondJob, board string
	if err = db.Pool().QueryRow(ctx, `select a.job_id::text,j.company_id::text from linear_job.jobtrace_applications a join linear_job.jobtrace_jobs j on j.id=a.job_id where a.id=$1::uuid`, record.ApplicationID).Scan(&firstJob, &board); err != nil {
		t.Fatal(err)
	}
	if err = db.Pool().QueryRow(ctx, `select job_id::text from linear_job.jobtrace_applications where id=$1::uuid`, second.ApplicationID).Scan(&secondJob); err != nil {
		t.Fatal(err)
	}
	if firstJob == secondJob {
		t.Fatal("different requisitions linked through fingerprint")
	}
	exec(`update linear_job.jobtrace_jobs set owner_profile_id=null where id=$1::uuid`, firstJob)
	t.Cleanup(func() {
		exec(`update linear_job.jobtrace_jobs set owner_profile_id=$2::uuid where id=$1::uuid`, firstJob, owner)
	})
	exec(`update linear_job.jobtrace_companies set poll_enabled=true,last_polled_at=now()-interval '1 hour',last_attempted_at=now()-interval '1 hour',ats_provider='greenhouse',http_etag='fixture-etag' where id=$1::uuid`, board)
	pid, _ := database.ParseUUID(owner)
	t.Setenv("JOBTRACE_EXTENSION_ENRICHMENT_COMPANY_IDS", "")
	if err = repo.enrichExtensionJobFields(ctx, pid, record.ApplicationID, input); err != nil {
		t.Fatal(err)
	}
	var queued bool
	if err = db.Pool().QueryRow(ctx, `select last_polled_at is null from linear_job.jobtrace_companies where id=$1::uuid`, board).Scan(&queued); err != nil {
		t.Fatal(err)
	}
	if queued {
		t.Fatal("unapproved source scheduled")
	}
	t.Setenv("JOBTRACE_EXTENSION_ENRICHMENT_COMPANY_IDS", board)
	if err = repo.enrichExtensionJobFields(ctx, pid, record.ApplicationID, input); err != nil {
		t.Fatal(err)
	}
	if err = db.Pool().QueryRow(ctx, `select last_polled_at is null and http_etag='' from linear_job.jobtrace_companies where id=$1::uuid`, board).Scan(&queued); err != nil {
		t.Fatal(err)
	}
	if !queued {
		t.Fatal("approved source not scheduled")
	}
	if err = db.Pool().QueryRow(ctx, `select description from linear_job.jobtrace_jobs where id=$1::uuid`, firstJob).Scan(&preserved); err != nil {
		t.Fatal(err)
	}
	if preserved != description {
		t.Fatal("browser content modified shared catalog")
	}

}
