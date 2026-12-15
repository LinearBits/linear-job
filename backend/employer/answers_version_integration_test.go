//go:build integration

package employer

import (
	"encoding/json"
	"testing"
)

// An application keeps the screening questions it answered: editing the
// posting afterwards must not relabel the answers the hiring team reads.
func TestApplicantAnswersKeepThePostingVersionTheyAnswered(t *testing.T) {
	ctx, pool, repo, org := employerIntegrationRepo(t)
	if _, err := pool.Exec(ctx, `
		update linear_job.employer_organizations
		set verification_status='verified', verification_method='dns', claimed_domain='robotics-441.test'
		where id=$1::uuid`, org.ID); err != nil {
		t.Fatal(err)
	}
	input := PostingInput{
		Title:            "Platform Engineer",
		Location:         "Zurich",
		WorkMode:         "hybrid",
		EmploymentType:   "full_time",
		SalaryCurrency:   "CHF",
		Description:      "Own the robotics platform: fleet scheduling, telemetry and the deploy pipeline.",
		ApplicationRoute: "internal",
		ScreeningQuestions: json.RawMessage(`[
			{"id":"relocate","prompt":"Can you relocate to Zurich?","type":"boolean","required":true,"options":[]}
		]`),
	}
	posting, _, err := repo.CreatePosting(ctx, org.ID, integrationOwnerID, input)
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
	if err := pool.QueryRow(ctx, `
		insert into linear_job.resumes (owner_profile_id, title, original_filename, content_type, file_bytes, mapping)
		values ($1::uuid, 'Candidate résumé', 'cv.pdf', 'application/pdf', '\x255044462d'::bytea, '{"text":"cv"}'::jsonb)
		returning id::text`, integrationCandidateID).Scan(&resumeID); err != nil {
		t.Fatal(err)
	}
	applied, err := repo.CreateSubmission(ctx, integrationCandidateID, target, ApplyInput{
		ResumeID:       resumeID,
		Answers:        json.RawMessage(`{"relocate":true}`),
		Consent:        true,
		ConsentVersion: "first-party-v1",
	})
	if err != nil {
		t.Fatal(err)
	}
	var recorded int
	if err := pool.QueryRow(ctx, `
		select (payload->>'postingVersion')::int from linear_job.employer_applicant_events
		where submission_id=$1::uuid and kind='submitted'`, applied.Submission.ID).Scan(&recorded); err != nil {
		t.Fatal(err)
	}
	if recorded != posting.Version {
		t.Fatalf("submitted event postingVersion = %d, want the version applied to (%d)", recorded, posting.Version)
	}

	input.ScreeningQuestions = json.RawMessage(`[
		{"id":"relocate","prompt":"Can you work from our Berlin office three days a week?","type":"boolean","required":true,"options":[]}
	]`)
	if _, err := repo.UpdatePosting(ctx, org.ID, posting.ID, integrationOwnerID, input, posting.Version, true); err != nil {
		t.Fatal(err)
	}

	question := func() (string, bool) {
		t.Helper()
		applicant, err := repo.GetApplicant(ctx, org.ID, applied.Submission.ID)
		if err != nil {
			t.Fatal(err)
		}
		var answers []labelledAnswer
		if err := json.Unmarshal(applicant.AnswersSnapshot, &answers); err != nil || len(answers) != 1 {
			t.Fatalf("answers = %s err=%v", applicant.AnswersSnapshot, err)
		}
		return answers[0].Question, applicant.AnswersQuestionsChanged
	}
	if got, changed := question(); got != "Can you relocate to Zurich?" || !changed {
		t.Fatalf("label after an edit = %q changed=%v, want the question as answered and changed", got, changed)
	}

	// An application from before versions were recorded on it takes the
	// version saved before it was submitted.
	if _, err := pool.Exec(ctx, `
		update linear_job.employer_applicant_events set payload=payload - 'postingVersion'
		where submission_id=$1::uuid and kind='submitted'`, applied.Submission.ID); err != nil {
		t.Fatal(err)
	}
	if got, _ := question(); got != "Can you relocate to Zurich?" {
		t.Fatalf("label for an unversioned application = %q, want the question live when it was submitted", got)
	}

	// A posting with no saved versions falls back to its current questions.
	if _, err := pool.Exec(ctx, `
		delete from linear_job.employer_job_posting_versions where posting_id=$1::uuid`, posting.ID); err != nil {
		t.Fatal(err)
	}
	if got, changed := question(); got != "Can you work from our Berlin office three days a week?" || changed {
		t.Fatalf("label with no versions = %q changed=%v, want the current question", got, changed)
	}
}
