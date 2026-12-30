package jobs

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestCapturedJobDetailsReachTheApplicationPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	profileID := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), profileID)
		_, _ = db.Pool().Exec(context.Background(), `delete from identity.users where id = $1::uuid`, profileID)
	})
	repo := NewRepository(db)
	pageURL := "https://www.indeed.com/viewjob?jk=" + uuid.NewString()
	input := ExtensionCaptureInput{
		SourceURL: pageURL, CanonicalURL: pageURL, ATSProvider: "generic", Title: "Engineer", Status: "saved",
		CapturePayload:   json.RawMessage(`{"title":"Engineer"}`),
		DetectionPayload: json.RawMessage(`{"datePosted":"2026-01-12"}`),
	}
	record, _, err := repo.UpsertExtensionCapture(ctx, profileID, input)
	if err != nil {
		t.Fatal(err)
	}
	first, err := repo.GetApplication(ctx, record.ApplicationID, profileID)
	if err != nil || first == nil {
		t.Fatalf("read application: %v", err)
	}
	if first.JobCompany != "" {
		t.Fatalf("unknown employer was saved as %q", first.JobCompany)
	}
	if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_applications set job_company = 'indeed.com' where id = $1::uuid`, record.ApplicationID); err != nil {
		t.Fatal(err)
	}

	input.Company = "Acme Robotics"
	input.CapturePayload = json.RawMessage(`{"title":"Engineer","company":"Acme Robotics","companyWebsite":"https://www.acme-robotics.com/","applyUrl":"https://jobs.lever.co/acme/1"}`)
	if _, _, err := repo.UpsertExtensionCapture(ctx, profileID, input); err != nil {
		t.Fatal(err)
	}
	got, err := repo.GetApplication(ctx, record.ApplicationID, profileID)
	if err != nil || got == nil {
		t.Fatalf("read application: %v", err)
	}
	if got.JobCompany != "Acme Robotics" {
		t.Errorf("a board host kept its place as the company: %q", got.JobCompany)
	}
	if got.CompanyWebsite != "https://www.acme-robotics.com/" || got.ApplyURL != "https://jobs.lever.co/acme/1" {
		t.Errorf("website %q, apply %q", got.CompanyWebsite, got.ApplyURL)
	}
	if got.PostedAt == nil || got.PostedAt.Format("2006-01-02") != "2026-01-12" {
		t.Errorf("postedAt = %v", got.PostedAt)
	}
}
