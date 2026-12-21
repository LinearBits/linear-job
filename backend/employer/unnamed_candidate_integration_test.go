//go:build integration

package employer

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

// A candidate with no name on file is "A candidate" in the hiring team's
// notification, never "<nil>".
func TestNewApplicationNotificationNamesAnUnnamedCandidate(t *testing.T) {
	ctx, pool, repo, org := employerIntegrationRepo(t)
	if _, err := pool.Exec(ctx, `update linear_job.employer_organizations
		set verification_status='verified' where id=$1::uuid`, org.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `update public.profiles set display_name='' where id=$1::uuid`, integrationCandidateID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `delete from linear_job.jobtrace_applicant_profile where profile_id=$1::uuid`, integrationCandidateID); err != nil {
		t.Fatal(err)
	}
	posting, _, err := repo.CreatePosting(ctx, org.ID, integrationOwnerID, PostingInput{
		Title: "Data Engineer", Location: "Chicago", WorkMode: "remote",
		EmploymentType: "full_time", SalaryCurrency: "USD",
		Description:      "Build and operate the data platform and its pipelines for the whole company.",
		ApplicationRoute: "internal", ScreeningQuestions: json.RawMessage(`[]`),
	})
	if err != nil {
		t.Fatal(err)
	}
	if posting, err = repo.TransitionPosting(ctx, org.ID, posting.ID, integrationOwnerID, "publish"); err != nil {
		t.Fatal(err)
	}
	target, err := repo.GetApplyTarget(ctx, posting.CatalogJobID)
	if err != nil {
		t.Fatal(err)
	}
	var resumeID string
	if err := pool.QueryRow(ctx, `
		insert into linear_job.resumes (owner_profile_id, title, original_filename, content_type, file_bytes, mapping)
		values ($1::uuid, 'Candidate résumé', 'cv.pdf', 'application/pdf', '\x255044462d'::bytea, '{"summary":"Night-shift nurse","awards":["Private note"],"presentation":{"hiddenSections":["awards"]}}'::jsonb)
		returning id::text`, integrationCandidateID).Scan(&resumeID); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.CreateSubmission(ctx, integrationCandidateID, target, ApplyInput{
		ResumeID: resumeID, Answers: json.RawMessage(`{}`), Consent: true, ConsentVersion: "first-party-v1",
	}); err != nil {
		t.Fatal(err)
	}
	var submissionID string
	if err := pool.QueryRow(ctx, `select id::text from linear_job.employer_application_submissions
		where organization_id=$1::uuid`, org.ID).Scan(&submissionID); err != nil {
		t.Fatal(err)
	}
	sections, err := repo.ApplicantResumeSections(ctx, org.ID, submissionID)
	if err != nil || !strings.Contains(string(sections), "Night-shift nurse") || strings.Contains(string(sections), "Private note") {
		t.Fatalf("submitted résumé sections = %s %v", sections, err)
	}
	if _, err := repo.ApplicantResumeSections(ctx, integrationOwnerID, submissionID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("another organization read the résumé: %v", err)
	}
	var body string
	if err := pool.QueryRow(ctx, `select body from linear_job.employer_notifications
		where organization_id=$1::uuid and kind='new_application' order by created_at desc limit 1`, org.ID).Scan(&body); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(body, "A candidate applied for Data Engineer") || strings.Contains(body, "nil") {
		t.Fatalf("notification body = %q", body)
	}
}
