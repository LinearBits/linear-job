//go:build integration

package employer

import (
	"encoding/json"
	"errors"
	"testing"
)

func TestFirstPartySubmissionRejectsOldCatalogPosting(t *testing.T) {
	ctx, pool, repo, org := employerIntegrationRepo(t)
	if _, err := pool.Exec(ctx, `update jobs.employer_organizations
		set verification_status='verified' where id=$1::uuid`, org.ID); err != nil {
		t.Fatal(err)
	}
	posting, _, err := repo.CreatePosting(ctx, org.ID, integrationOwnerID, PostingInput{
		Title: "Platform Engineer", Location: "Chicago", WorkMode: "remote",
		EmploymentType: "full_time", SalaryCurrency: "USD",
		Description:      "Build and operate the distributed software platform and deployment tools.",
		ApplicationRoute: "internal", ScreeningQuestions: json.RawMessage(`[]`),
	})
	if err != nil {
		t.Fatal(err)
	}
	posting, err = repo.TransitionPosting(ctx, org.ID, posting.ID, integrationOwnerID, "publish")
	if err != nil {
		t.Fatal(err)
	}
	target, err := repo.GetApplyTarget(ctx, posting.CatalogJobID)
	if err != nil {
		t.Fatal(err)
	}
	for _, days := range []int{30, 60} {
		if _, err := pool.Exec(ctx, `update jobs.jobtrace_jobs
			set posted_at=now()-make_interval(days => $2), first_seen_at=now()
			where id=$1::uuid`, posting.CatalogJobID, days); err != nil {
			t.Fatal(err)
		}
		_, err := repo.CreateSubmission(ctx, integrationCandidateID, target, ApplyInput{
			Answers: json.RawMessage(`{}`), Consent: true, ConsentVersion: "first-party-v1",
		})
		if !errors.Is(err, ErrJobNotAccepting) {
			t.Fatalf("age %d: %v", days, err)
		}
		var count int
		if err := pool.QueryRow(ctx, `select count(*) from jobs.employer_application_submissions
			where posting_id=$1::uuid`, posting.ID).Scan(&count); err != nil {
			t.Fatal(err)
		}
		if count != 0 {
			t.Fatal("blocked submission persisted")
		}
	}
}

func TestCreateSubmissionRejectsInvalidResumeID(t *testing.T) {
	ctx, pool, repo, org := employerIntegrationRepo(t)
	if _, err := pool.Exec(ctx, `update jobs.employer_organizations
		set verification_status='verified' where id=$1::uuid`, org.ID); err != nil {
		t.Fatal(err)
	}
	posting, _, err := repo.CreatePosting(ctx, org.ID, integrationOwnerID, PostingInput{
		Title: "Platform Engineer", Location: "Chicago", WorkMode: "remote",
		EmploymentType: "full_time", SalaryCurrency: "USD",
		Description:      "Build and operate the distributed software platform and deployment tools.",
		ApplicationRoute: "internal", ScreeningQuestions: json.RawMessage(`[]`),
	})
	if err != nil {
		t.Fatal(err)
	}
	posting, err = repo.TransitionPosting(ctx, org.ID, posting.ID, integrationOwnerID, "publish")
	if err != nil {
		t.Fatal(err)
	}
	target, err := repo.GetApplyTarget(ctx, posting.CatalogJobID)
	if err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		name      string
		resumeID  string
		variantID string
	}{
		{name: "blank_both"},
		{name: "whitespace_both", resumeID: "   ", variantID: " \t "},
		{name: "invalid_resume_uuid", resumeID: "not-a-uuid"},
		{name: "invalid_variant_uuid", variantID: "not-a-uuid"},
		{name: "valid_variant_invalid_resume_uuid", resumeID: "not-a-uuid", variantID: posting.ID},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := repo.CreateSubmission(ctx, integrationCandidateID, target, ApplyInput{
				ResumeID: tc.resumeID, ResumeVariantID: tc.variantID,
				Answers: json.RawMessage(`{}`), Consent: true, ConsentVersion: "first-party-v1",
			})
			if !errors.Is(err, ErrInvalidResume) {
				t.Fatalf("CreateSubmission error = %v, want ErrInvalidResume", err)
			}
		})
	}
}
