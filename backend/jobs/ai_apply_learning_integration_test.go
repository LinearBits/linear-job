package jobs

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"
)

func TestAIApplyLearningRepository(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	pool := db.Pool()
	profileID, companyID := uuid.NewString(), uuid.NewString()
	jobA, jobB := uuid.NewString(), uuid.NewString()
	if _, err := pool.Exec(ctx, `insert into public.profiles (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		bg := context.Background()
		_, _ = pool.Exec(bg, `delete from public.profiles where id = $1::uuid`, profileID)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_jobs where company_id = $1::uuid`, companyID)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_companies where id = $1::uuid`, companyID)
	}()
	if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token)
values ($1::uuid, 'Learning Co', $2, 'manual', '')`, companyID, "learning-co-"+companyID[:8]); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_jobs (id, company_id, external_id, title, role_category) values
  ($1::uuid, $3::uuid, 'a', 'Senior Data Engineer', 'data'),
  ($2::uuid, $3::uuid, 'b', 'Backend Engineer', 'backend')`, jobA, jobB, companyID); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(db)

	// Settings round-trip and clamping.
	saved, err := repo.UpsertAIApplySettings(ctx, profileID, AIApplySettings{
		Enabled: true, Mode: "hybrid", AutoThreshold: 80, ReviewQueueCap: 10, AutoTailor: true,
	})
	if err != nil || saved.AutoThreshold != 80 || saved.ReviewQueueCap != 10 || !saved.AutoTailor {
		t.Fatalf("saved settings = %+v, err = %v", saved, err)
	}
	got, err := repo.GetAIApplySettings(ctx, profileID)
	if err != nil || got != saved {
		t.Fatalf("read settings = %+v, err = %v", got, err)
	}
	clamped, err := repo.UpsertAIApplySettings(ctx, profileID, AIApplySettings{Enabled: true, Mode: "manual", AutoThreshold: 200})
	if err != nil || clamped.AutoThreshold != maxAutoThreshold || clamped.ReviewQueueCap != defaultReviewQueueCap {
		t.Fatalf("clamped settings = %+v, err = %v", clamped, err)
	}

	var appA string
	if err := pool.QueryRow(ctx, `
insert into linear_job.jobtrace_applications (profile_id, job_id, status, job_title, job_company)
values ($1::uuid, $2::uuid, 'saved', 'Senior Data Engineer', 'Learning Co') returning id::text`, profileID, jobA).Scan(&appA); err != nil {
		t.Fatal(err)
	}
	runs := make([]AIApplyRun, 2)
	for i := range runs {
		run, _, err := repo.CreateAIApplyRun(ctx, AIApplyRunInput{
			ProfileID: profileID, ApplicationID: appA, JobID: jobA, Status: aiRunSubmitted,
			ApplyURL: "https://jobs.example.test/apply", ATSProvider: "generic", SiteKey: "generic:jobs.example.test",
		})
		if err != nil {
			t.Fatal(err)
		}
		runs[i] = run
	}

	// Run answers: a changed answer clears its review.
	answers := []RunAnswer{
		{Key: "years of go", Label: "Years of Go?", Answer: "8", Source: "ai"},
		{Key: "your gpa", Label: "Your GPA", Source: "none"},
	}
	if err := repo.RecordRunAnswers(ctx, profileID, runs[0].ID, answers); err != nil {
		t.Fatal(err)
	}
	if n, err := repo.ReviewRunAnswers(ctx, profileID, runs[0].ID, "", "correct", ""); err != nil || n != 1 {
		t.Fatalf("mark all correct changed %d rows, err = %v", n, err)
	}
	answers[0].Answer = "9"
	if err := repo.RecordRunAnswers(ctx, profileID, runs[0].ID, answers); err != nil {
		t.Fatal(err)
	}
	listed, err := repo.ListRunAnswers(ctx, profileID, runs[0].ID)
	if err != nil || len(listed) != 2 || listed[0].Answer != "9" || listed[0].Review != "" {
		t.Fatalf("run answers = %+v, err = %v", listed, err)
	}
	if _, err := repo.ReviewRunAnswers(ctx, profileID, runs[0].ID, "years of go", "corrected", "10"); err != nil {
		t.Fatal(err)
	}
	listed, _ = repo.ListRunAnswers(ctx, profileID, runs[0].ID)
	if listed[0].Review != "corrected" || listed[0].CorrectedAnswer != "10" {
		t.Fatalf("corrected answer = %+v", listed[0])
	}

	// Answer requests count runs, not repeated asks within one run.
	q := []aiQuestion{{Label: "What is your GPA?", Type: "text"}}
	for _, runID := range []string{runs[0].ID, runs[0].ID, runs[1].ID} {
		if err := repo.RecordAnswerRequests(ctx, profileID, runID, "Senior Data Engineer", "Learning Co", q); err != nil {
			t.Fatal(err)
		}
	}
	requests, err := repo.ListAnswerRequests(ctx, profileID, 10)
	if err != nil || len(requests) != 1 || requests[0].SeenCount != 2 || requests[0].LastCompany != "Learning Co" {
		t.Fatalf("answer requests = %+v, err = %v", requests, err)
	}
	if ok, err := repo.DismissAnswerRequest(ctx, profileID, requests[0].Key); err != nil || !ok {
		t.Fatalf("dismiss = %v, %v", ok, err)
	}
	if requests, _ = repo.ListAnswerRequests(ctx, profileID, 10); len(requests) != 0 {
		t.Fatalf("dismissed request still listed: %+v", requests)
	}

	// Rejection patterns: hits drive learned patterns; manual ones stand alone.
	if err := repo.ReplaceRejectionHits(ctx, profileID, jobA, []rejectionHit{
		{Kind: "title", Norm: "data engineer", Label: "Data Engineer"},
		{Kind: "skill", Norm: "snowflake", Label: "Snowflake"},
	}); err != nil {
		t.Fatal(err)
	}
	patterns, err := repo.ListRejectionPatterns(ctx, profileID)
	if err != nil || len(patterns) != 2 || patterns[0].Rejected != 1 {
		t.Fatalf("patterns = %+v, err = %v", patterns, err)
	}
	if _, err := repo.UpsertManualRejectionPattern(ctx, profileID, "skill", "cobol", "COBOL"); err != nil {
		t.Fatal(err)
	}
	if removed, err := repo.RemoveRejectionPattern(ctx, profileID, "skill", "snowflake"); err != nil || !removed {
		t.Fatalf("mute learned = %v, %v", removed, err)
	}
	if removed, err := repo.RemoveRejectionPattern(ctx, profileID, "skill", "cobol"); err != nil || !removed {
		t.Fatalf("delete manual = %v, %v", removed, err)
	}
	patterns, _ = repo.ListRejectionPatterns(ctx, profileID)
	muted := map[string]bool{}
	for _, p := range patterns {
		muted[p.Key] = p.Muted
	}
	if len(patterns) != 2 || !muted["snowflake"] || muted["data engineer"] {
		t.Fatalf("after remove = %+v", patterns)
	}
	if err := repo.ReplaceRejectionHits(ctx, profileID, jobA, nil); err != nil {
		t.Fatal(err)
	}
	if patterns, _ = repo.ListRejectionPatterns(ctx, profileID); len(patterns) != 0 {
		t.Fatalf("learned patterns without hits still listed: %+v", patterns)
	}

	// Waiting for review: saved board jobs AI Apply never ran.
	if n, err := repo.CountAIApplyWaitingForReview(ctx, profileID); err != nil || n != 0 {
		t.Fatalf("waiting = %d, err = %v (application A has runs)", n, err)
	}
	var appB string
	if err := pool.QueryRow(ctx, `
insert into linear_job.jobtrace_applications (profile_id, job_id, status, job_title, job_company)
values ($1::uuid, $2::uuid, 'saved', 'Backend Engineer', 'Learning Co') returning id::text`, profileID, jobB).Scan(&appB); err != nil {
		t.Fatal(err)
	}
	if n, err := repo.CountAIApplyWaitingForReview(ctx, profileID); err != nil || n != 1 {
		t.Fatalf("waiting = %d, err = %v", n, err)
	}

	// A drafted letter never replaces one already attached.
	first, err := repo.CreateCoverLetter(ctx, profileID, &jobB, "First", "Backend Engineer", "Learning Co", "Body one", "professional", "ai", "test/model")
	if err != nil {
		t.Fatal(err)
	}
	second, err := repo.CreateCoverLetter(ctx, profileID, &jobB, "Second", "Backend Engineer", "Learning Co", "Body two", "professional", "ai", "test/model")
	if err != nil {
		t.Fatal(err)
	}
	for _, letter := range []CoverLetter{first, second} {
		if err := repo.AttachCoverLetterIfMissing(ctx, profileID, appB, letter.ID); err != nil {
			t.Fatal(err)
		}
	}
	var attached string
	if err := pool.QueryRow(ctx, `select cover_letter_id::text from linear_job.jobtrace_applications where id = $1::uuid`, appB).Scan(&attached); err != nil || attached != first.ID {
		t.Fatalf("attached letter = %q, want %q (err %v)", attached, first.ID, err)
	}

	// A decline teaches the title family; a salary reason takes it back.
	handler := NewHandler(repo, fakeAuth{p: &profile.Profile{ID: profileID}}, nil, nil, nil, nil)
	decide := func(body string) {
		t.Helper()
		rec := httptest.NewRecorder()
		handler.handleReviewDecision(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/review/decision", bytes.NewBufferString(body)))
		if rec.Code != http.StatusOK {
			t.Fatalf("decision %s returned %d: %s", body, rec.Code, rec.Body.String())
		}
	}
	decide(`{"jobId":"` + jobA + `","decision":"decline"}`)
	patterns, _ = repo.ListRejectionPatterns(ctx, profileID)
	if len(patterns) != 1 || patterns[0].Kind != "title" || patterns[0].Key != "data engineer" {
		t.Fatalf("learned from decline = %+v", patterns)
	}
	decide(`{"jobId":"` + jobA + `","decision":"decline","reason":"Salary"}`)
	if patterns, _ = repo.ListRejectionPatterns(ctx, profileID); len(patterns) != 0 {
		t.Fatalf("salary decline still teaches: %+v", patterns)
	}
}
