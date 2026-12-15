package jobs

import (
	"context"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"
)

// AI Apply credits: an assisted apply cannot spend a credit an open AI Apply
// run holds, and a runner submit is charged exactly once, inside its own
// transaction.
func TestAIApplyCreditChargedOnceWithSubmitIntegration(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	repo := NewRepository(db)
	profileID := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into public.profiles (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		bg := context.Background()
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_ai_apply_runs where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_credit_ledger where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_applications where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_apply_credits where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(bg, `delete from public.profiles where id=$1::uuid`, profileID)
	}()
	appIDs := make([]string, 2)
	for i := range appIDs {
		if err := db.Pool().QueryRow(ctx, `insert into linear_job.jobtrace_applications
      (profile_id, status, job_title, job_company, source_url, kit_ready)
      values ($1::uuid, 'saved', 'Engineer', 'Example', $2, true) returning id::text`,
			profileID, "https://jobs.example.test/review-fixes/"+uuid.NewString()).Scan(&appIDs[i]); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_apply_credits (profile_id, balance) values ($1::uuid, 1)`, profileID); err != nil {
		t.Fatal(err)
	}
	run, created, err := repo.CreateAIApplyRun(ctx, AIApplyRunInput{
		ProfileID: profileID, ApplicationID: appIDs[0], Origin: "manual", Channel: "browser",
		Status: aiRunQueued, ApplyURL: "https://jobs.example.test/apply",
	})
	if err != nil || !created {
		t.Fatalf("queue run: created=%t error=%v", created, err)
	}

	if _, err := db.Pool().Exec(ctx, `update linear_job.jobtrace_ai_apply_runs
      set status='running', runner_id='runner-1', lease_expires_at=now()+interval '1 minute'
      where id=$1::uuid`, run.ID); err != nil {
		t.Fatal(err)
	}
	submitted, claimed, err := repo.SubmitRunnerAIApplyRun(ctx, profileID, run.ID, "runner-1", "Thanks for applying")
	if err != nil || submitted == nil || !claimed {
		t.Fatalf("submit = (%+v, %t, %v)", submitted, claimed, err)
	}
	if !submitted.CreditCharged {
		t.Fatalf("submitted run was not charged: %+v", submitted)
	}
	assertCredits := func(wantBalance, wantRunCharges int) {
		t.Helper()
		var balance, charges int
		if err := db.Pool().QueryRow(ctx, `
select (select balance from linear_job.jobtrace_apply_credits where profile_id=$1::uuid),
       (select count(*)::int from linear_job.jobtrace_credit_ledger
         where profile_id=$1::uuid and reason='ai_apply' and ref_id=$2)`, profileID, run.ID).Scan(&balance, &charges); err != nil {
			t.Fatal(err)
		}
		if balance != wantBalance || charges != wantRunCharges {
			t.Fatalf("balance=%d run charges=%d, want %d and %d", balance, charges, wantBalance, wantRunCharges)
		}
	}
	assertCredits(0, 1)

	// Charging the same run again is a no-op, and the ledger key refuses a
	// second spend row outright.
	pid, _ := database.ParseUUID(profileID)
	rid, _ := database.ParseUUID(run.ID)
	tx, err := db.Pool().Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if charged, err := chargeAIApplyCreditTx(ctx, tx, pid, rid); err != nil || !charged {
		_ = tx.Rollback(ctx)
		t.Fatalf("re-charge = (%t, %v), want already charged", charged, err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	assertCredits(0, 1)
	_, err = db.Pool().Exec(ctx, `insert into linear_job.jobtrace_credit_ledger (profile_id, delta, reason, ref_id)
values ($1::uuid, -1, 'ai_apply', $2)`, profileID, run.ID)
	if !database.IsUniqueViolation(err) {
		t.Fatalf("duplicate ai_apply ledger row error = %v, want unique violation", err)
	}
}

type reviewFixesCatalog struct {
	ownerID, otherID           string
	publicCompany, extCompany  string
	publicJob, privateJob      string
	londonJob, usRemoteJob     string
	nationwideRemoteJob        string
	canonicalURL, privateTitle string
}

func seedReviewFixesCatalog(t *testing.T, ctx context.Context, db *database.DB) reviewFixesCatalog {
	t.Helper()
	c := reviewFixesCatalog{
		ownerID:             "e7100000-0000-4000-8000-000000000001",
		otherID:             "e7100000-0000-4000-8000-000000000002",
		publicCompany:       "e7200000-0000-4000-8000-000000000001",
		extCompany:          "e7200000-0000-4000-8000-000000000002",
		publicJob:           "e7300000-0000-4000-8000-000000000001",
		privateJob:          "e7300000-0000-4000-8000-000000000002",
		londonJob:           "e7300000-0000-4000-8000-000000000003",
		usRemoteJob:         "e7300000-0000-4000-8000-000000000004",
		nationwideRemoteJob: "e7300000-0000-4000-8000-000000000005",
		canonicalURL:        "weworkremotely.com/remote-jobs/quillfeather-review-fixes-1",
		privateTitle:        "Quillfeather Staff Ledger Engineer",
	}
	cleanup := func() {
		bg := context.Background()
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_applications where profile_id in ($1::uuid, $2::uuid)`, c.ownerID, c.otherID)
		_, _ = db.Pool().Exec(bg, `delete from linear_job.resumes where owner_profile_id in ($1::uuid, $2::uuid)`, c.ownerID, c.otherID)
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_jobs where company_id in ($1::uuid, $2::uuid)`, c.publicCompany, c.extCompany)
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_companies where id in ($1::uuid, $2::uuid)`, c.publicCompany, c.extCompany)
		_, _ = db.Pool().Exec(bg, `delete from public.profiles where id in ($1::uuid, $2::uuid)`, c.ownerID, c.otherID)
	}
	cleanup()
	t.Cleanup(cleanup)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%v\n%s", err, sql)
		}
	}
	exec(`insert into public.profiles (id) values ($1::uuid), ($2::uuid)`, c.ownerID, c.otherID)
	exec(`insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token) values
		($1::uuid, 'Quillfeather Review Fixes', 'weworkremotely-quillfeather-review-fixes', 'weworkremotely', 'weworkremotely:quillfeather-review-fixes'),
		($2::uuid, 'Quillfeather Review Fixes', 'ext-quillfeather-review-fixes', 'extension', '')`, c.publicCompany, c.extCompany)
	exec(`insert into linear_job.jobtrace_jobs
		(id, company_id, external_id, title, location, remote, work_mode, description, apply_url,
		 canonical_apply_url, source_priority, owner_profile_id)
	values
		($1::uuid, $3::uuid, 'wwr-review-fixes-1', $6, 'Remote', true, 'remote',
		 'Ledger services in Go.', 'https://weworkremotely.com/remote-jobs/quillfeather-review-fixes-1', $5, 30, null),
		($2::uuid, $4::uuid, 'ext-review-fixes-1', $6, 'Remote', true, 'remote',
		 'Ledger services in Go, clipped.', 'https://weworkremotely.com/remote-jobs/quillfeather-review-fixes-1', $5, 60, $7::uuid)`,
		c.publicJob, c.privateJob, c.publicCompany, c.extCompany, c.canonicalURL, c.privateTitle, c.ownerID)
	exec(`insert into linear_job.jobtrace_jobs
		(id, company_id, external_id, title, location, remote, work_mode, description, apply_url)
	values
		($1::uuid, $3::uuid, 'wwr-review-fixes-london', 'Quillfeather Review Fixes London Engineer', 'London, United Kingdom', false, 'on_site',
		 'On-site in London.', 'https://weworkremotely.com/remote-jobs/quillfeather-review-fixes-london'),
		($2::uuid, $3::uuid, 'wwr-review-fixes-us', 'Quillfeather Review Fixes US Remote Engineer', 'Remote - US', true, 'remote',
		 'US only remote.', 'https://weworkremotely.com/remote-jobs/quillfeather-review-fixes-us'),
		($4::uuid, $3::uuid, 'wwr-review-fixes-nationwide', 'Quillfeather Review Fixes Nationwide Engineer', 'United States', true, 'remote',
		 'Remote anywhere in the US.', 'https://weworkremotely.com/remote-jobs/quillfeather-review-fixes-nationwide')`,
		c.londonJob, c.usRemoteJob, c.publicCompany, c.nationwideRemoteJob)
	return c
}

// A member's private extension clip must never become the canonical parent of
// a public posting, and migration 418 repairs clusters where it did.
func TestPrivateClipNeverParentsPublicPostingIntegration(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	// Not defer: the seed's t.Cleanup must run while the pool is still open.
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	c := seedReviewFixesCatalog(t, ctx, db)
	pubUID, _ := database.ParseUUID(c.publicJob)

	if _, err := db.Q.FindCanonicalDuplicateCandidate(ctx, postgres.FindCanonicalDuplicateCandidateParams{
		JobID: pubUID, CanonicalApplyUrl: c.canonicalURL,
	}); !database.IsNoRows(err) {
		t.Fatalf("dedupe offered the private clip as a canonical parent (err=%v)", err)
	}

	// With the clip as a child of the public posting, a gone public posting
	// must not hand its cluster to the clip.
	if _, err := db.Pool().Exec(ctx, `update linear_job.jobtrace_jobs set is_canonical=false, canonical_job_id=$1::uuid where id=$2::uuid`, c.publicJob, c.privateJob); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Q.FindReplacementCanonicalSibling(ctx, pubUID); !database.IsNoRows(err) {
		t.Fatalf("a private clip was offered as the replacement canonical (err=%v)", err)
	}
	after, err := repo.ListJobs(ctx, JobFilter{Q: c.privateTitle, ViewerProfileID: c.otherID, Limit: 20})
	if err != nil {
		t.Fatal(err)
	}
	if !hasJobID(after.Jobs, c.publicJob) {
		t.Fatalf("other member cannot find the public posting: %v", jobIDs(after.Jobs))
	}
}

// Board-wide matching and tracking only ever see the shared catalog plus the
// member's own clips.
func TestPrivateClipsStayOutOfSharedMatchingIntegration(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	// Not defer: the seed's t.Cleanup must run while the pool is still open.
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	c := seedReviewFixesCatalog(t, ctx, db)

	candidates, err := repo.ListActiveJobsForMatch(ctx, c.otherID, "", 100000)
	if err != nil {
		t.Fatal(err)
	}
	var sawPublic, sawPrivate bool
	for _, j := range candidates {
		sawPublic = sawPublic || j.ID == c.publicJob
		sawPrivate = sawPrivate || j.ID == c.privateJob
	}
	if !sawPublic || sawPrivate {
		t.Fatalf("board scoring candidates: public=%t private=%t", sawPublic, sawPrivate)
	}

	for _, tc := range []struct {
		job, viewer string
		want        bool
	}{
		{c.privateJob, c.otherID, false},
		{c.privateJob, "", false},
		{c.privateJob, c.ownerID, true},
		{c.publicJob, c.otherID, true},
		{c.publicJob, "", true},
	} {
		if got, err := repo.JobVisibleTo(ctx, tc.job, tc.viewer); err != nil || got != tc.want {
			t.Errorf("JobVisibleTo(%s, %q) = %t, %v; want %t", tc.job, tc.viewer, got, err, tc.want)
		}
	}

	other := newTestHandler(repo, fakeAuth{p: &profile.Profile{ID: c.otherID}}, nil, nil, nil, nil)
	res := httptest.NewRecorder()
	other.handleCreateApplication(res, httptest.NewRequest(http.MethodPost, "/api/jobs/applications",
		strings.NewReader(`{"jobId":"`+c.privateJob+`"}`)))
	if res.Code != http.StatusNotFound {
		t.Fatalf("tracking another member's clip = %d (%s), want 404", res.Code, res.Body.String())
	}
}

// A bare city that resolves to no country keeps remote roles out; before,
// "London" matched every remote job in the catalog.
func TestUnresolvedCityLocationKeepsRemoteOutIntegration(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	// Not defer: the seed's t.Cleanup must run while the pool is still open.
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	c := seedReviewFixesCatalog(t, ctx, db)

	page, err := repo.ListJobs(ctx, JobFilter{Location: "London", Q: "Quillfeather", Limit: 50})
	if err != nil {
		t.Fatal(err)
	}
	if !hasJobID(page.Jobs, c.londonJob) || hasJobID(page.Jobs, c.usRemoteJob) ||
		hasJobID(page.Jobs, c.nationwideRemoteJob) || hasJobID(page.Jobs, c.publicJob) {
		t.Fatalf("London search = %v, want the London job without remote roles", jobIDs(page.Jobs))
	}
	if page.Total != int64(len(page.Jobs)) {
		t.Fatalf("London total=%d rows=%d", page.Total, len(page.Jobs))
	}

	// "Remote" names remote work, not a place: every remote role stays,
	// including one listed only as "United States".
	for _, location := range []string{"Remote", "remote", "Anywhere"} {
		remote, err := repo.ListJobs(ctx, JobFilter{Location: location, Q: "Quillfeather", Limit: 50})
		if err != nil {
			t.Fatal(err)
		}
		if !hasJobID(remote.Jobs, c.usRemoteJob) || !hasJobID(remote.Jobs, c.nationwideRemoteJob) || hasJobID(remote.Jobs, c.londonJob) {
			t.Fatalf("%q search = %v, want the remote roles only", location, jobIDs(remote.Jobs))
		}
	}
}

// POST /applications on a job already tracked only ever moves the stage
// forward; an import cannot drag Interviewing back to Applied or reopen a
// rejection.
func TestRetrackingAJobOnlyPromotesItsStageIntegration(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	// Not defer: the seed's t.Cleanup must run while the pool is still open.
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	c := seedReviewFixesCatalog(t, ctx, db)
	h := newTestHandler(repo, fakeAuth{p: &profile.Profile{ID: c.otherID}}, nil, nil, nil, nil)

	track := func(status string) string {
		t.Helper()
		res := httptest.NewRecorder()
		h.handleCreateApplication(res, httptest.NewRequest(http.MethodPost, "/api/jobs/applications",
			strings.NewReader(`{"jobId":"`+c.londonJob+`","status":"`+status+`"}`)))
		if res.Code != http.StatusCreated && res.Code != http.StatusOK {
			t.Fatalf("track %s = %d (%s)", status, res.Code, res.Body.String())
		}
		var got string
		if err := db.Pool().QueryRow(ctx, `select status from linear_job.jobtrace_applications
where profile_id=$1::uuid and job_id=$2::uuid`, c.otherID, c.londonJob).Scan(&got); err != nil {
			t.Fatal(err)
		}
		return got
	}
	for _, step := range []struct{ send, want string }{
		{"interviewing", "interviewing"},
		{"applied", "interviewing"},
		{"saved", "interviewing"},
		{"offer", "offer"},
		{"rejected", "rejected"},
		{"applied", "rejected"},
		{"offer", "rejected"},
	} {
		if got := track(step.send); got != step.want {
			t.Fatalf("after sending %q the stage is %q, want %q", step.send, got, step.want)
		}
	}
}

// A member's own clips are scored, embedded and matched for their résumé;
// another member's résumé never sees them, even with a stale stored score.
func TestOwnClipsStillMatchForTheirOwnerIntegration(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	c := seedReviewFixesCatalog(t, ctx, db)
	const ownerResume = "e7400000-0000-4000-8000-000000000001"
	const otherResume = "e7400000-0000-4000-8000-000000000002"
	if _, err := db.Pool().Exec(ctx, `insert into linear_job.resumes (id, owner_profile_id, title) values
		($1::uuid, $3::uuid, 'Owner résumé'), ($2::uuid, $4::uuid, 'Other résumé')`, ownerResume, otherResume, c.ownerID, c.otherID); err != nil {
		t.Fatal(err)
	}

	ownerCandidates, err := repo.ListActiveJobsForMatch(ctx, c.ownerID, "", 100000)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.ContainsFunc(ownerCandidates, func(j JobMatchData) bool { return j.ID == c.privateJob }) {
		t.Fatal("the owner's résumé is not scored against their own clip")
	}
	pending, err := repo.ListJobsNeedingEmbedding(ctx, 100000, "review-fixes-model")
	if err != nil {
		t.Fatal(err)
	}
	if !slices.ContainsFunc(pending, func(j jobEmbedSource) bool { return j.ID == c.privateJob }) {
		t.Fatal("the owner's clip is never embedded")
	}

	for _, resumeID := range []string{ownerResume, otherResume} {
		for _, jobID := range []string{c.publicJob, c.privateJob} {
			if err := repo.UpsertMatchScore(ctx, resumeID, jobID, MatchResult{Score: 90, Verdict: "Strong match"}); err != nil {
				t.Fatal(err)
			}
		}
	}
	for _, tc := range []struct {
		resumeID string
		want     int
		private  bool
	}{
		{ownerResume, 2, true},
		{otherResume, 1, false},
	} {
		if n, err := repo.CountMatchesAtOrAbove(ctx, tc.resumeID, 50); err != nil || n != tc.want {
			t.Errorf("CountMatchesAtOrAbove(%s) = %d, %v; want %d", tc.resumeID, n, err, tc.want)
		}
		if n, err := repo.CountMatchScoresForResume(ctx, tc.resumeID); err != nil || n != tc.want {
			t.Errorf("CountMatchScoresForResume(%s) = %d, %v; want %d", tc.resumeID, n, err, tc.want)
		}
		top, err := repo.ListTopMatchesForResume(ctx, tc.resumeID, "", 50, 50)
		if err != nil {
			t.Fatal(err)
		}
		hasPrivate := slices.ContainsFunc(top, func(m ResumeJobMatch) bool { return m.Job.ID == c.privateJob })
		if hasPrivate != tc.private || len(top) != tc.want {
			t.Errorf("ListTopMatchesForResume(%s): %d matches, private=%t; want %d, private=%t", tc.resumeID, len(top), hasPrivate, tc.want, tc.private)
		}
	}
}

// An assisted apply cancels the application's own open AI Apply runs, so a
// run left waiting on the candidate stops holding a credit against later
// applications.
func TestAssistedApplyReleasesItsOwnRunReservationIntegration(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	repo := NewRepository(db)
	profileID := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into public.profiles (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		bg := context.Background()
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_ai_apply_runs where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_credit_ledger where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_applications where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_apply_credits where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(bg, `delete from public.profiles where id=$1::uuid`, profileID)
	}()
	appIDs := make([]string, 2)
	for i := range appIDs {
		if err := db.Pool().QueryRow(ctx, `insert into linear_job.jobtrace_applications
      (profile_id, status, job_title, job_company, source_url, kit_ready)
      values ($1::uuid, 'saved', 'Engineer', 'Example', $2, true) returning id::text`,
			profileID, "https://jobs.example.test/review-fixes/"+uuid.NewString()).Scan(&appIDs[i]); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_apply_credits (profile_id, balance) values ($1::uuid, 2)`, profileID); err != nil {
		t.Fatal(err)
	}
	run, created, err := repo.CreateAIApplyRun(ctx, AIApplyRunInput{
		ProfileID: profileID, ApplicationID: appIDs[0], Origin: "manual", Channel: "browser",
		Status: aiRunQueued, ApplyURL: "https://jobs.example.test/apply",
	})
	if err != nil || !created {
		t.Fatalf("queue run: created=%t error=%v", created, err)
	}
	if _, err := db.Pool().Exec(ctx, `update linear_job.jobtrace_ai_apply_runs set status='needs_user', reason='captcha' where id=$1::uuid`, run.ID); err != nil {
		t.Fatal(err)
	}

	// Assisted apply on A: the claim cancels A's waiting run in the same step.
	if claimed, err := repo.SubmitApplication(ctx, appIDs[0], profileID, "assisted"); err != nil || !claimed {
		t.Fatalf("claim A = (%t, %v)", claimed, err)
	}
	if current, err := repo.GetAIApplyRun(ctx, profileID, run.ID); err != nil || current == nil || current.Status != aiRunCanceled {
		t.Fatalf("A's run after assisted apply = %+v (%v), want canceled", current, err)
	}
	// B no longer competes with A's dead reservation.
	if claimed, err := repo.SubmitApplication(ctx, appIDs[1], profileID, "assisted"); err != nil || !claimed {
		t.Fatalf("claim B = (%t, %v)", claimed, err)
	}
	// A second claim of an applied application is refused and touches nothing.
	if claimed, err := repo.SubmitApplication(ctx, appIDs[0], profileID, "assisted"); err != nil || claimed {
		t.Fatalf("re-claim A = (%t, %v), want (false, nil)", claimed, err)
	}
}
