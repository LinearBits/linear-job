//go:build integration

package jobs

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestSecondCaptureKeepsTheCompanyNamePostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	profileID := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	first := "Keepname " + profileID[:8]
	slug := extensionCompanySlug(first)
	t.Cleanup(func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), profileID)
		_, _ = db.Pool().Exec(context.Background(), `delete from identity.users where id = $1::uuid`, profileID)
		_, _ = db.Pool().Exec(context.Background(), `delete from jobs.jobtrace_jobs where company_id in (select id from jobs.jobtrace_companies where slug = $1)`, slug)
		_, _ = db.Pool().Exec(context.Background(), `delete from jobs.jobtrace_companies where slug = $1`, slug)
	})
	repo := NewRepository(db)
	capture := func(company string) {
		t.Helper()
		page := "https://careers.example.test/jobs/" + uuid.NewString()
		if _, _, err := repo.UpsertExtensionCapture(ctx, profileID, ExtensionCaptureInput{
			SourceURL: page, CanonicalURL: page, ATSProvider: "generic", Title: "Engineer", Company: company, Status: "saved",
			CapturePayload: json.RawMessage(`{"title":"Engineer"}`), DetectionPayload: json.RawMessage(`{}`),
		}); err != nil {
			t.Fatal(err)
		}
	}
	name := func() string {
		t.Helper()
		var got string
		if err := db.Pool().QueryRow(ctx, `select name from jobs.jobtrace_companies where slug = $1`, slug).Scan(&got); err != nil {
			t.Fatal(err)
		}
		return got
	}
	capture(first)
	if got := name(); got != first {
		t.Fatalf("company = %q, want %q", got, first)
	}
	second := "KEEPNAME  " + profileID[:8]
	if extensionCompanySlug(second) != slug {
		t.Fatalf("%q does not reach the row of %q", second, first)
	}
	capture(second)
	if got := name(); got != first {
		t.Fatalf("one candidate's capture renamed the shared company to %q", got)
	}
}
