//go:build integration

package employer

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
)

type objectSourceFunc func(context.Context, string, string) (string, string, []byte, bool, error)

func (f objectSourceFunc) ResumeFileForOwner(ctx context.Context, id, owner string) (string, string, []byte, bool, error) {
	return f(ctx, id, owner)
}

func TestSubmissionReadsCompactedSource(t *testing.T) {
	for _, variant := range []bool{false, true} {
		name := "original"
		if variant {
			name = "variant"
		}
		t.Run(name, func(t *testing.T) {
			ctx, pool, repo, org := employerIntegrationRepo(t)
			if _, err := pool.Exec(ctx, `update linear_job.employer_organizations set verification_status='verified',verification_method='dns',claimed_domain='object-source.test' where id=$1::uuid`, org.ID); err != nil {
				t.Fatal(err)
			}
			posting, _, err := repo.CreatePosting(ctx, org.ID, integrationOwnerID, PostingInput{Title: "Platform Engineer", Location: "Zurich", WorkMode: "hybrid", EmploymentType: "full_time", SalaryCurrency: "CHF", Description: "Own the robotics platform, telemetry and deployment pipeline.", ApplicationRoute: "internal", ScreeningQuestions: json.RawMessage(`[]`)})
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
			var resumeID string
			if err := pool.QueryRow(ctx, `insert into linear_job.resumes(owner_profile_id,title,original_filename,content_type,file_bytes,mapping) values ($1::uuid,'Source','cv.pdf','application/pdf',null,'{"summary":"Engineer"}') returning id::text`, integrationCandidateID).Scan(&resumeID); err != nil {
				t.Fatal(err)
			}
			input := ApplyInput{ResumeID: resumeID, Answers: json.RawMessage(`{}`), Consent: true, ConsentVersion: "first-party-v1"}
			if variant {
				if err := pool.QueryRow(ctx, `insert into linear_job.resume_variants(resume_id,owner_profile_id,label,focus,target_role,mode,mapping) values ($1::uuid,$2::uuid,'Tailored','','','rules','{"summary":"Tailored engineer"}') returning id::text`, resumeID, integrationCandidateID).Scan(&input.ResumeVariantID); err != nil {
					t.Fatal(err)
				}
			}
			unavailable := errors.New("object store unavailable")
			failing := true
			repo.SetResumeSource(objectSourceFunc(func(_ context.Context, id, owner string) (string, string, []byte, bool, error) {
				if id != resumeID || owner != integrationCandidateID {
					t.Errorf("unscoped source: %s %s", id, owner)
				}
				if failing {
					return "", "", nil, false, unavailable
				}
				return "private-original.pdf", "application/pdf", []byte("%PDF-source"), true, nil
			}))
			if _, err := repo.CreateSubmission(ctx, integrationCandidateID, target, input); !errors.Is(err, unavailable) {
				t.Fatalf("outage: %v", err)
			}
			var count int
			if err := pool.QueryRow(ctx, `select count(*) from linear_job.employer_application_submissions where candidate_profile_id=$1::uuid`, integrationCandidateID).Scan(&count); err != nil || count != 0 {
				t.Fatalf("partial submission: %d %v", count, err)
			}
			failing = false
			result, err := repo.CreateSubmission(ctx, integrationCandidateID, target, input)
			if err != nil {
				t.Fatal(err)
			}
			var filename string
			var data []byte
			if err := pool.QueryRow(ctx, `select resume_filename,resume_file from linear_job.employer_application_submissions where id=$1::uuid`, result.Submission.ID).Scan(&filename, &data); err != nil || filename != "private-original.pdf" || string(data) != "%PDF-source" {
				t.Fatalf("snapshot: %s %q %v", filename, data, err)
			}
		})
	}
}
