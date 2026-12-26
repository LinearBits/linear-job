//go:build integration

package employer

import (
	"bytes"
	"encoding/json"
	"testing"
)

func TestEmployerSubmissionResumeObjectStoragePostgres(t *testing.T) {
	ctx, pool, repo, org := employerIntegrationRepo(t)
	if _, err := pool.Exec(ctx, `update jobs.employer_organizations
		set verification_status='verified' where id=$1::uuid`, org.ID); err != nil {
		t.Fatal(err)
	}
	store := &fakeEmployerFileStore{durable: true}
	repo.SetFileStore(store)

	posting, _, err := repo.CreatePosting(ctx, org.ID, integrationOwnerID, PostingInput{
		Title: "Backend Engineer", Location: "Remote", WorkMode: "remote",
		EmploymentType: "full_time", SalaryCurrency: "USD",
		Description:      "Design distributed Go services and object storage pipelines.",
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

	pdf := []byte("%PDF-1.7 submitted candidate resume")
	var resumeID string
	if err := pool.QueryRow(ctx, `
insert into jobs.resumes (owner_profile_id, title, original_filename, content_type, file_bytes, file_size_bytes, mapping, parse_status)
values ($1::uuid, 'Primary CV', 'candidate.pdf', 'application/pdf', $2, $3, '{"summary":"Backend"}'::jsonb, 'ready')
returning id::text`, integrationCandidateID, pdf, len(pdf)).Scan(&resumeID); err != nil {
		t.Fatal(err)
	}

	result, err := repo.CreateSubmission(ctx, integrationCandidateID, target, ApplyInput{
		ResumeID:       resumeID,
		Answers:        json.RawMessage(`{}`),
		Consent:        true,
		ConsentVersion: "first-party-v1",
	})
	if err != nil || !result.Created {
		t.Fatalf("CreateSubmission = (%+v, %v)", result, err)
	}

	var (
		dbBytes []byte
		key     string
		sha     string
		size    int
	)
	if err := pool.QueryRow(ctx, `
select resume_file, coalesce(resume_storage_key, ''), resume_file_sha256, coalesce(resume_file_size_bytes, 0)
from jobs.employer_application_submissions
where id = $1::uuid`, result.Submission.ID).Scan(&dbBytes, &key, &sha, &size); err != nil {
		t.Fatal(err)
	}
	if dbBytes != nil {
		t.Fatalf("expected NULL resume_file in Postgres when durable bucket is enabled, got %d bytes", len(dbBytes))
	}
	if key == "" || len(sha) != 64 || size != len(pdf) {
		t.Fatalf("unexpected metadata: key=%q sha=%q size=%d", key, sha, size)
	}

	filename, ct, got, err := repo.ApplicantResume(ctx, org.ID, result.Submission.ID)
	if err != nil {
		t.Fatalf("ApplicantResume: %v", err)
	}
	if filename != "candidate.pdf" || ct != "application/pdf" || !bytes.Equal(got, pdf) {
		t.Fatalf("ApplicantResume = (%q, %q, %q)", filename, ct, got)
	}

	// GDPR erasure pre-purge must remove the submitted resume object from the bucket.
	repo.PurgeSubmittedResumesForProfile(ctx, integrationCandidateID)
	if _, stillInBucket := store.objects[key]; stillInBucket {
		t.Fatalf("expected bucket object %q to be deleted by PurgeSubmittedResumesForProfile", key)
	}
}
