package jobs

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/LinearBits/linear-job/internal/applymail"
	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestPipelineLifecycleAndForwardImport(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)
	owner := uuid.NewString()
	other := uuid.NewString()
	for _, id := range []string{owner, other} {
		if _, err := db.Pool().Exec(ctx, `insert into identity.users(id) values($1::uuid)`, id); err != nil {
			t.Fatal(err)
		}
		defer func(id string) {
			_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), id)
			_, _ = db.Pool().Exec(context.Background(), `delete from identity.users where id=$1::uuid`, id)
		}(id)
	}
	now := time.Now().UTC().Truncate(time.Microsecond)
	old := now.Add(-61 * 24 * time.Hour)
	insertAt := func(status string, applied *time.Time, activity time.Time) string {
		t.Helper()
		id := uuid.NewString()
		_, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_applications(id,profile_id,status,job_title,applied_at,pipeline_activity_at,created_at,updated_at) values($1::uuid,$2::uuid,$3,'Role',$4,$5,$5,now())`, id, owner, status, applied, activity)
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	insert := func(status string, applied *time.Time) string { return insertAt(status, applied, old) }
	daysAgo := func(days int) time.Time { return now.Add(-time.Duration(days) * 24 * time.Hour) }
	stale := insert("applied", &old)
	notesOnly := insert("applied", &old)
	recentAt := now.Add(-59 * 24 * time.Hour)
	recent := insert("applied", &recentAt)
	missing := insert("applied", nil)
	reminder := insert("applied", &old)
	if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_application_events(application_id,profile_id,kind,due_at) values($1::uuid,$2::uuid,'reminder',$3)`, reminder, owner, now.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	// Interviewing closes after half the window (30 days by default), counted
	// from its last stage move, meaningful email or interview slot — not from
	// updated_at, which notes and drafts bump.
	silentLoop := insert("interviewing", &old)
	activeLoop := insertAt("interviewing", &old, daysAgo(29))
	recentInterview := insertAt("interviewing", &old, daysAgo(40))
	inviteThread, invite, err := repo.AppendEmailMessage(ctx, owner, &recentInterview, nil, "recruiter@example.test", "Onsite", "inbound", uuid.NewString(), "recruiter@example.test", []string{"apply@example.test"}, "See you onsite", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_interview_events(profile_id,source_message_id,thread_id,application_id,status,title,starts_at,ends_at,confidence) values($1::uuid,$2,$3::uuid,$4::uuid,'completed','Onsite',$5,$5::timestamptz+interval '1 hour',100)`, owner, invite.ID, inviteThread.ID, recentInterview, daysAgo(5)); err != nil {
		t.Fatal(err)
	}
	legacyLoop := insert("interviewing", &old)
	if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_applications set pipeline_activity_at=null where id=$1::uuid`, legacyLoop); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_application_events(application_id,profile_id,kind,from_status,to_status,created_at) values($1::uuid,$2::uuid,'stage_change','applied','interviewing',$3)`, legacyLoop, owner, daysAgo(10)); err != nil {
		t.Fatal(err)
	}
	protected := []string{recent, missing, reminder, activeLoop, recentInterview, legacyLoop}
	for _, status := range []string{"tentative", "saved", "offer", "rejected", "withdrawn"} {
		protected = append(protected, insert(status, &old))
	}
	policy, err := repo.PipelinePolicy(ctx, owner)
	if err != nil || !policy.AutoClose || policy.NoResponseDays != 60 {
		t.Fatalf("default policy %+v: %v", policy, err)
	}
	count, err := repo.CloseUnansweredApplications(ctx, now)
	if err != nil || count != 3 {
		t.Fatalf("close pass count=%d err=%v", count, err)
	}
	var note string
	if err := db.Pool().QueryRow(ctx, `select from_status||':'||note from jobs.jobtrace_application_events where application_id=$1::uuid and to_status='no_response'`, silentLoop).Scan(&note); err != nil || note != "interviewing:Closed after 30 days with no word since the last interview step. This is not a rejection." {
		t.Fatalf("interviewing closure event %q %v", note, err)
	}
	if err := repo.RecordRecruiterActivity(ctx, owner, silentLoop, "recruiter", now); err != nil {
		t.Fatal(err)
	}
	if app, err := repo.GetApplication(ctx, silentLoop, owner); err != nil || app.Status != "no_response" {
		t.Fatalf("a late recruiter reply reopened a closed interview %+v %v", app, err)
	}
	for _, id := range []string{stale, notesOnly} {
		app, err := repo.GetApplication(ctx, id, owner)
		if err != nil || app.Status != "no_response" || !app.AppliedAt.Equal(old) {
			t.Fatalf("closure %+v %v", app, err)
		}
	}
	for _, id := range protected {
		app, err := repo.GetApplication(ctx, id, owner)
		if err != nil || app.Status == "no_response" {
			t.Fatalf("protected row %+v %v", app, err)
		}
	}
	count, err = repo.CloseUnansweredApplications(ctx, now)
	if err != nil || count != 0 {
		t.Fatalf("repeat pass=%d %v", count, err)
	}
	if err := repo.RecordRecruiterActivity(ctx, owner, stale, "application_confirmation", now); err != nil {
		t.Fatal(err)
	}
	app, _ := repo.GetApplication(ctx, stale, owner)
	if app.Status != "no_response" {
		t.Fatal("confirmation reopened application")
	}
	if err := repo.RecordRecruiterActivity(ctx, other, stale, "interview", now); err != nil {
		t.Fatal(err)
	}
	app, _ = repo.GetApplication(ctx, stale, owner)
	if app.Status != "no_response" {
		t.Fatal("cross-owner reply reopened application")
	}
	if err := repo.RecordRecruiterActivity(ctx, owner, stale, "interview", now); err != nil {
		t.Fatal(err)
	}
	app, _ = repo.GetApplication(ctx, stale, owner)
	if app.Status != "no_response" || !app.AppliedAt.Equal(old) {
		t.Fatalf("late interview %+v", app)
	}
	if err := repo.RecordRecruiterActivity(ctx, owner, recent, "rejection", old); err != nil {
		t.Fatal(err)
	}
	if err := repo.AdvanceApplicationStatusFromMail(ctx, recent, owner, "rejected", old); err != nil {
		t.Fatal(err)
	}
	if app, err := repo.GetApplication(ctx, recent, owner); err != nil || app.Status != "applied" {
		t.Fatalf("stale mail changed an active job: %+v, %v", app, err)
	}
	reopened := "applied"
	if _, err := repo.UpdateApplication(ctx, notesOnly, owner, ApplicationUpdate{Status: &reopened}); err != nil {
		t.Fatal(err)
	}
	count, err = repo.CloseUnansweredApplications(ctx, now)
	if err != nil || count != 0 {
		t.Fatalf("manual reopening did not restart clock %d %v", count, err)
	}
	if err := repo.SavePipelinePolicy(ctx, owner, PipelinePolicy{AutoClose: false, NoResponseDays: 14}); err != nil {
		t.Fatal(err)
	}
	insert("applied", &old)
	count, err = repo.CloseUnansweredApplications(ctx, now)
	if err != nil || count != 0 {
		t.Fatalf("disabled policy %d %v", count, err)
	}

	candidate, ok := applymail.ParseForwardedApplication("Fwd: Recruiter reply", "---------- Forwarded message ---------\nFrom: Recruiter <recruiter@example.test>\nDate: Tue, 17 Nov 2026 10:00:00 -0600\nSubject: Interview for Backend Engineer at Example\n\nPlease reply with your availability.")
	if !ok {
		t.Fatal("forward not detected")
	}
	createThread := func(owner string) EmailThread {
		thread, _, err := repo.AppendEmailMessage(ctx, owner, nil, nil, "personal@example.test", "Fwd: Recruiter reply", "inbound", uuid.NewString(), "personal@example.test", []string{"apply@example.test"}, "Forwarded message", "", nil)
		if err != nil {
			t.Fatal(err)
		}
		return thread
	}
	thread := createThread(owner)
	id, err := repo.ImportForwardedApplication(ctx, owner, thread.ID, 1, candidate)
	if err != nil {
		t.Fatal(err)
	}
	app, err = repo.GetApplication(ctx, id, owner)
	if err != nil || app.Status != "tentative" || app.AppliedAt != nil || app.JobTitle != "Backend Engineer" {
		t.Fatalf("tentative %+v %v", app, err)
	}
	again := createThread(owner)
	duplicate, err := repo.ImportForwardedApplication(ctx, owner, again.ID, 2, candidate)
	if err != nil || duplicate != id {
		t.Fatalf("duplicate=%s expected %s: %v", duplicate, id, err)
	}
	linked, err := repo.GetEmailThread(ctx, again.ID, owner)
	if err != nil || linked.ApplicationID != id {
		t.Fatalf("linked %+v %v", linked, err)
	}
	otherThread := createThread(other)
	otherID, err := repo.ImportForwardedApplication(ctx, other, otherThread.ID, 3, candidate)
	if err != nil || otherID == id {
		t.Fatalf("owner isolation %s %v", otherID, err)
	}
	reviewed, err := repo.ReviewTentativeApplication(ctx, other, id, "Wrong owner", "Other", "saved", nil)
	if err != nil || reviewed != nil {
		t.Fatalf("cross-owner review %+v %v", reviewed, err)
	}
	reviewed, err = repo.ReviewTentativeApplication(ctx, owner, id, "Backend Engineer", "Example", "applied", &old)
	if err != nil || reviewed.Status != "applied" || !reviewed.AppliedAt.Equal(old) {
		t.Fatalf("review %+v %v", reviewed, err)
	}
	reviewed, err = repo.ReviewTentativeApplication(ctx, owner, id, "Second edit", "Example", "saved", nil)
	if err != nil || reviewed != nil {
		t.Fatalf("review replay %+v %v", reviewed, err)
	}
	companyID, jobID := uuid.NewString(), uuid.NewString()
	postingURL := "https://jobs.example.test/jobs/" + jobID
	if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_companies(id,name,slug,ats_provider,board_token) values($1::uuid,'Catalog Company',$2,'greenhouse',$2)`, companyID, "pipeline-"+companyID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_, _ = db.Pool().Exec(context.Background(), `delete from jobs.jobtrace_companies where id=$1::uuid`, companyID)
	}()
	if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_jobs(id,company_id,external_id,title,location,description,apply_url,canonical_apply_url,owner_profile_id) values($1::uuid,$2::uuid,$1,'Catalog Engineer','Chicago','Build reliable systems.',$3,$4,$5::uuid)`, jobID, companyID, postingURL, "jobs.example.test/jobs/"+jobID, owner); err != nil {
		t.Fatal(err)
	}
	catalogCandidate := candidate
	catalogCandidate.Fingerprint, catalogCandidate.URL = uuid.NewString(), postingURL
	catalogCandidate.Title, catalogCandidate.Company = "Unverified title", "Unverified company"
	catalogAppID, err := repo.ImportForwardedApplication(ctx, owner, createThread(owner).ID, 4, catalogCandidate)
	if err != nil {
		t.Fatal(err)
	}
	catalogApp, err := repo.GetApplication(ctx, catalogAppID, owner)
	if err != nil || catalogApp.JobID != jobID || catalogApp.JobTitle != "Catalog Engineer" || catalogApp.CapturedLocation != "Chicago" || catalogApp.CapturedDescription != "Build reliable systems." || catalogApp.CaptureSource != "forwarded_email" || len(catalogApp.ForwardedEmail) == 0 {
		t.Fatalf("catalog enrichment %+v %v", catalogApp, err)
	}
	catalogCandidate.Fingerprint = uuid.NewString()
	duplicateCatalog, err := repo.ImportForwardedApplication(ctx, owner, createThread(owner).ID, 5, catalogCandidate)
	if err != nil || duplicateCatalog != catalogAppID {
		t.Fatalf("posting duplicate %s %v", duplicateCatalog, err)
	}
	privateID, err := repo.ImportForwardedApplication(ctx, other, createThread(other).ID, 6, catalogCandidate)
	if err != nil {
		t.Fatal(err)
	}
	privateApp, err := repo.GetApplication(ctx, privateID, other)
	if err != nil || privateApp.JobID != "" || privateApp.JobTitle != "Unverified title" {
		t.Fatalf("private catalog leaked %+v %v", privateApp, err)
	}
	corrected, err := repo.ReviewTentativeApplication(ctx, owner, catalogAppID, "Corrected role", "Other company", "saved", nil)
	if err != nil || corrected.JobID != "" || corrected.JobTitle != "Corrected role" || corrected.CapturedDescription != "" || len(corrected.ForwardedEmail) == 0 {
		t.Fatalf("corrected catalog review %+v %v", corrected, err)
	}
	stats, err := repo.ApplicationStats(ctx, owner)
	if err != nil || stats.Tentative != 1 {
		t.Fatalf("stats %+v %v", stats, err)
	}
}
