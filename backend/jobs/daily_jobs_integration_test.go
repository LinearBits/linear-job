//go:build integration

package jobs

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-job/access/accesstest"
	"github.com/google/uuid"
)

type dailyJobsSession struct {
	repo      *Repository
	h         *Handler
	profile   *jobcontract.Profile
	token     string
	remaining func() int
}

func newDailyJobsSession(t *testing.T, limit int) dailyJobsSession {
	t.Helper()
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	p := &jobcontract.Profile{ID: syncTestProfile(t, repo), PlanID: "free"}
	token := "ljx_daily-" + uuid.NewString()
	if _, err := repo.CreateExtensionDevice(ctx, p.ID, "Daily jobs", extensionTokenHash(token), token[:12], legacyExtensionScopes, time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	engine := accesstest.Engine()
	engine.SetTrackedJobsLimit("free", limit)
	h := NewHandler(repo, fakeAuth{p: p}, nil, aiApplyProfiles{p: p}, nil, nil)
	h.SetEntitlementEngine(engine)
	return dailyJobsSession{repo: repo, h: h, profile: p, token: token, remaining: func() int {
		t.Helper()
		a, known, err := engine.AllowanceFor(ctx, jobcontract.ResolveOptions{ProfileID: p.ID, PlanID: "free"}, jobcontract.MeterTrackedJobs, time.Now())
		if err != nil || !known {
			t.Fatalf("allowance: %v %v", known, err)
		}
		return a.Remaining
	}}
}

func (s dailyJobsSession) catalogJob(t *testing.T, title string) string {
	t.Helper()
	ctx := context.Background()
	id := uuid.NewString()
	pool := s.repo.db.Pool()
	if _, err := pool.Exec(ctx, `
		insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token)
		values ($1::uuid, 'Acme', 'daily-' || $1, 'manual', '')`, id); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `delete from linear_job.jobtrace_companies where id = $1::uuid`, id)
	})
	if _, err := pool.Exec(ctx, `
		insert into linear_job.jobtrace_jobs (id, company_id, external_id, title)
		values ($1::uuid, $1::uuid, 'daily', $2)`, id, title); err != nil {
		t.Fatal(err)
	}
	return id
}

func (s dailyJobsSession) backdate(t *testing.T, applicationID string) {
	t.Helper()
	if _, err := s.repo.db.Pool().Exec(context.Background(), `update linear_job.jobtrace_applications set created_at = now() - interval '3 days' where id = $1::uuid`, applicationID); err != nil {
		t.Fatal(err)
	}
}

// Every way of adding a job shares one count, and refusals leave no trace.
func TestDailyJobLimitAcrossSurfacesPostgres(t *testing.T) {
	s := newDailyJobsSession(t, 3)
	jobID := s.catalogJob(t, "Catalog engineer")

	for range 2 {
		if code, body := syncTestCall(t, s.h, http.MethodPost, "/api/jobs/applications", "", map[string]any{"jobId": jobID, "status": "saved"}); code >= 300 {
			t.Fatalf("save catalog job: %d %v", code, body)
		}
	}
	if got := s.remaining(); got != 2 {
		t.Fatalf("remaining after saving one job twice = %d, want 2", got)
	}
	code, manual := syncTestCall(t, s.h, http.MethodPost, "/api/jobs/applications/manual", "", map[string]any{"title": "Manual engineer", "company": "Globex"})
	if code != http.StatusCreated {
		t.Fatalf("manual add: %d %v", code, manual)
	}
	capture := map[string]any{"url": "https://careers.initech.example/jobs/1", "title": "Captured engineer", "company": "Initech", "status": "saved"}
	for range 2 {
		if code, body := syncTestCall(t, s.h, http.MethodPut, byURLPath, s.token, capture); code != http.StatusOK {
			t.Fatalf("capture: %d %v", code, body)
		}
	}
	if got := s.remaining(); got != 0 {
		t.Fatalf("remaining = %d, want 0", got)
	}

	for name, call := range map[string]func() (int, map[string]any){
		"catalog": func() (int, map[string]any) {
			return syncTestCall(t, s.h, http.MethodPost, "/api/jobs/applications", "", map[string]any{"jobId": s.catalogJob(t, "Another engineer"), "status": "saved"})
		},
		"manual": func() (int, map[string]any) {
			return syncTestCall(t, s.h, http.MethodPost, "/api/jobs/applications/manual", "", map[string]any{"title": "Fourth engineer", "company": "Umbrella"})
		},
		"capture": func() (int, map[string]any) {
			return syncTestCall(t, s.h, http.MethodPut, byURLPath, s.token, map[string]any{"url": "https://careers.umbrella.example/jobs/9", "title": "Ninth engineer", "company": "Umbrella", "status": "applied"})
		},
	} {
		if code, body := call(); code != http.StatusPaymentRequired || body["error"] == "" {
			t.Errorf("%s past the limit: %d %v", name, code, body)
		}
	}
	if count := countApplications(t, s.repo, s.profile.ID); count != 3 {
		t.Fatalf("applications = %d, want 3", count)
	}

	// Jobs already added keep moving through the pipeline.
	if code, body := syncTestCall(t, s.h, http.MethodPatch, "/api/jobs/applications/"+applicationIDOf(manual), "", map[string]any{"status": "applied"}); code != http.StatusOK {
		t.Fatalf("apply to a job added today: %d %v", code, body)
	}
}

func TestApplyingToAnEarlierJobUsesTheDailyLimitPostgres(t *testing.T) {
	s := newDailyJobsSession(t, 2)
	ids := []string{}
	for _, title := range []string{"First engineer", "Second engineer"} {
		code, body := syncTestCall(t, s.h, http.MethodPost, "/api/jobs/applications/manual", "", map[string]any{"title": title, "company": "Globex"})
		if code != http.StatusCreated {
			t.Fatalf("add: %d %v", code, body)
		}
		ids = append(ids, applicationIDOf(body))
		s.backdate(t, applicationIDOf(body))
	}
	path := "/api/jobs/applications/" + ids[0]
	if code, body := syncTestCall(t, s.h, http.MethodPatch, path, "", map[string]any{"status": "applied"}); code != http.StatusPaymentRequired {
		t.Fatalf("apply past the limit: %d %v", code, body)
	}
	if code, body := syncTestCall(t, s.h, http.MethodPatch, "/api/extension/v1/applications/"+ids[0], s.token, map[string]any{"status": "applied"}); code != http.StatusPaymentRequired {
		t.Fatalf("Companion apply past the limit: %d %v", code, body)
	}
	if code, body := syncTestCall(t, s.h, http.MethodPatch, path, "", map[string]any{"status": "in_progress", "notes": "Started"}); code != http.StatusOK {
		t.Fatalf("other edits stay open: %d %v", code, body)
	}
}

// A refused capture must not write the page's edits onto the saved job.
func TestRefusedApplyCaptureKeepsTheSavedJobPostgres(t *testing.T) {
	s := newDailyJobsSession(t, 1)
	capture := map[string]any{"url": "https://careers.initech.example/jobs/2", "title": "Captured engineer", "company": "Initech", "status": "saved", "notes": "Mine"}
	code, saved := syncTestCall(t, s.h, http.MethodPost, "/api/jobs/applications/manual", "", capture)
	if code != http.StatusCreated {
		t.Fatalf("add: %d %v", code, saved)
	}
	id := applicationIDOf(saved)
	s.backdate(t, id)
	capture["status"], capture["notes"] = "applied", "Changed"
	if code, body := syncTestCall(t, s.h, http.MethodPut, byURLPath, s.token, capture); code != http.StatusPaymentRequired {
		t.Fatalf("apply capture past the limit: %d %v", code, body)
	}
	app, err := s.repo.GetApplication(context.Background(), id, s.profile.ID)
	if err != nil || app == nil || app.Status != "saved" || app.Notes != "Mine" {
		t.Fatalf("saved job after a refusal = %+v, %v", app, err)
	}
	capture["status"] = "saved"
	if code, body := syncTestCall(t, s.h, http.MethodPut, byURLPath, s.token, capture); code != http.StatusOK {
		t.Fatalf("saving it again: %d %v", code, body)
	}
}

func TestUndoneCaptureReturnsItsPlacePostgres(t *testing.T) {
	s := newDailyJobsSession(t, 1)
	code, saved := syncTestCall(t, s.h, http.MethodPut, byURLPath, s.token, map[string]any{"url": "https://careers.initech.example/jobs/3", "title": "Mistake", "company": "Initech", "status": "saved"})
	if code != http.StatusOK || s.remaining() != 0 {
		t.Fatalf("capture: %d %v, remaining %d", code, saved, s.remaining())
	}
	if code, body := syncTestCall(t, s.h, http.MethodPatch, "/api/extension/v1/applications/"+applicationIDOf(saved), s.token, map[string]any{"undoCapture": true}); code != http.StatusOK {
		t.Fatalf("undo: %d %v", code, body)
	}
	if got := s.remaining(); got != 1 {
		t.Fatalf("remaining after undo = %d, want 1", got)
	}
}

func TestApplicationForJobFollowsMergedPostingsPostgres(t *testing.T) {
	s := newDailyJobsSession(t, 5)
	ctx := context.Background()
	canonical, duplicate := s.catalogJob(t, "Merged engineer"), s.catalogJob(t, "Merged engineer copy")
	if _, err := s.repo.db.Pool().Exec(ctx, `update linear_job.jobtrace_jobs set canonical_job_id = $2::uuid where id = $1::uuid`, duplicate, canonical); err != nil {
		t.Fatal(err)
	}
	if code, body := syncTestCall(t, s.h, http.MethodPost, "/api/jobs/applications", "", map[string]any{"jobId": canonical, "status": "saved"}); code >= 300 {
		t.Fatalf("save: %d %v", code, body)
	}
	for _, id := range []string{canonical, duplicate} {
		tracked, err := s.repo.TracksJob(ctx, s.profile.ID, id)
		if err != nil || !tracked {
			t.Fatalf("TracksJob(%s) = %v, %v", id, tracked, err)
		}
		app, err := s.repo.ApplicationForJob(ctx, s.profile.ID, id)
		if err != nil || app == nil {
			t.Fatalf("ApplicationForJob(%s) = %v, %v", id, app, err)
		}
	}
	other := s.catalogJob(t, "Untracked engineer")
	if tracked, err := s.repo.TracksJob(ctx, s.profile.ID, other); err != nil || tracked {
		t.Fatalf("untracked job = %v, %v", tracked, err)
	}
	if refusal, err := s.h.ApplyLimit(ctx, s.profile, other); err != nil || refusal != nil || s.remaining() != 3 {
		t.Fatalf("first-party apply = %v, %v, remaining %d", refusal, err, s.remaining())
	}
}
