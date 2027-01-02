package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"

	"github.com/LinearBits/linear-job/access/accesstest"
)

type smartApplyTestStore struct {
	fakeStore
	profile          *ApplicantProfile
	answers          []Answer
	apps             map[string]*Application
	jobs             map[string]*JobDetail
	visibleIDs       map[string]bool
	submittedID      string
	createdManual    *Application
	forceSubmitFalse bool
}

func (s *smartApplyTestStore) JobVisibleTo(_ context.Context, jobID, _ string) (bool, error) {
	if s.visibleIDs == nil {
		return true, nil
	}
	return s.visibleIDs[jobID], nil
}

func (s *smartApplyTestStore) GetJob(_ context.Context, id string) (*JobDetail, error) {
	if s.jobs == nil {
		return nil, nil
	}
	return s.jobs[id], nil
}

func (s *smartApplyTestStore) GetApplicantProfile(_ context.Context, _ string) (*ApplicantProfile, error) {
	return s.profile, nil
}

func (s *smartApplyTestStore) ListAnswers(_ context.Context, _ string) ([]Answer, error) {
	return s.answers, nil
}

func (s *smartApplyTestStore) GetApplication(_ context.Context, id, _ string) (*Application, error) {
	return s.apps[id], nil
}

func (s *smartApplyTestStore) ListApplicationsByIDs(_ context.Context, _ string, ids []string) ([]Application, error) {
	out := []Application{}
	for _, id := range ids {
		if a, ok := s.apps[id]; ok {
			out = append(out, *a)
		}
	}
	return out, nil
}

func (s *smartApplyTestStore) CreateManualApplication(_ context.Context, _ string, in ManualApplicationInput) (*Application, error) {
	app := &Application{
		ID:         "11111111-1111-1111-1111-111111111111",
		JobTitle:   in.Title,
		JobCompany: in.Company,
		SourceURL:  in.URL,
		Status:     in.Status,
		Priority:   in.Priority,
		CreatedAt:  time.Now().UTC(),
		UpdatedAt:  time.Now().UTC(),
	}
	if s.apps == nil {
		s.apps = map[string]*Application{}
	}
	s.apps[app.ID] = app
	s.createdManual = app
	return app, nil
}

func (s *smartApplyTestStore) SubmitApplication(_ context.Context, id, _, _ string) (bool, error) {
	s.submittedID = id
	if s.forceSubmitFalse {
		return false, nil
	}
	if a, ok := s.apps[id]; ok {
		a.Status = "applied"
		return true, nil
	}
	return false, nil
}

func (s *smartApplyTestStore) UpdateApplication(_ context.Context, id, _ string, upd ApplicationUpdate) (*Application, error) {
	if a, ok := s.apps[id]; ok {
		if upd.NextFollowUpAt != nil {
			a.NextFollowUpAt = upd.NextFollowUpAt
		}
		return a, nil
	}
	return nil, nil
}

func TestSmartApplyPlanAndExpressApply(t *testing.T) {
	t.Parallel()
	yes, no := true, false
	store := &smartApplyTestStore{
		profile: &ApplicantProfile{
			FullName:          "Ada Lovelace",
			Phone:             "+1-555-0100",
			Location:          "Chicago, IL",
			LinkedInURL:       "https://linkedin.com/in/ada",
			WorkAuthorized:    &yes,
			NeedsSponsorship:  &no,
			ApplyInboxEnabled: true,
			ApplyInboxAddress: "ada@careers.linearbits.com",
		},
		answers: []Answer{
			{ID: "a1", Question: "How did you hear about us?", Answer: "Company careers page"},
		},
	}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.registerElasticModules(mux)

	// 1. Plan an application on Greenhouse.
	planBody := bytes.NewBufferString(`{"title":"Staff Go Engineer","company":"Acme","url":"https://boards.greenhouse.io/acme/jobs/42","description":"Go PostgreSQL Kubernetes"}`)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/apply/plan", planBody))
	if rec.Code != http.StatusOK {
		t.Fatalf("plan status = %d body=%s", rec.Code, rec.Body.String())
	}
	var plan SmartApplyPlan
	if err := json.Unmarshal(rec.Body.Bytes(), &plan); err != nil {
		t.Fatalf("decode plan: %v", err)
	}
	if plan.ATS.ID != "greenhouse" || plan.RecommendedChannel != "ai_apply" || len(plan.MissingVaultFields) != 0 {
		t.Fatalf("unexpected smart apply plan: %+v", plan)
	}

	// 2. Plan a direct email application.
	emailBody := bytes.NewBufferString(`{"title":"Backend Engineer","company":"MailCo","applyEmail":"jobs@mailco.example"}`)
	rec2 := httptest.NewRecorder()
	mux.ServeHTTP(rec2, httptest.NewRequest(http.MethodPost, "/api/jobs/apply/plan", emailBody))
	var emailPlan SmartApplyPlan
	_ = json.Unmarshal(rec2.Body.Bytes(), &emailPlan)
	if emailPlan.RecommendedChannel != "email" || emailPlan.ApplyEmail != "jobs@mailco.example" {
		t.Fatalf("expected email channel, got %+v", emailPlan)
	}

	// 3. Express Apply (assisted) creates the manual application, marks it applied, and schedules follow-up.
	expressBody := bytes.NewBufferString(`{"title":"Platform Engineer","company":"LinearCo","url":"https://boards.greenhouse.io/linearco/jobs/99","channel":"assisted","followUpDays":5}`)
	rec3 := httptest.NewRecorder()
	mux.ServeHTTP(rec3, httptest.NewRequest(http.MethodPost, "/api/jobs/apply/express", expressBody))
	if rec3.Code != http.StatusOK {
		t.Fatalf("express status = %d body=%s", rec3.Code, rec3.Body.String())
	}
	var expResp ExpressApplyResponse
	if err := json.Unmarshal(rec3.Body.Bytes(), &expResp); err != nil {
		t.Fatalf("decode express: %v", err)
	}
	if expResp.Status != "applied" || !expResp.CreatedApp || expResp.FollowUpSetAt == nil || store.submittedID == "" {
		t.Fatalf("unexpected express response: %+v", expResp)
	}
}

func TestQuestionPredictorAndQueueOptimizer(t *testing.T) {
	t.Parallel()
	yes, no := true, false
	store := &smartApplyTestStore{
		profile: &ApplicantProfile{
			FullName:         "Ada Lovelace",
			Phone:            "+1-555-0100",
			Location:         "Chicago, IL",
			WorkAuthorized:   &yes,
			NeedsSponsorship: &no,
		},
		answers: []Answer{
			{ID: "a1", Question: "How did you hear about us?", Answer: "Careers page"},
		},
	}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.registerElasticModules(mux)

	body := bytes.NewBufferString(`{"url":"https://acme.wd5.myworkdayjobs.com/en-US/jobs/1","title":"Senior Go Engineer","company":"Acme","description":"Requires active security clearance"}`)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/predict-questions", body))
	if rec.Code != http.StatusOK {
		t.Fatalf("predict status = %d body=%s", rec.Code, rec.Body.String())
	}
	var pred PredictQuestionsResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &pred); err != nil {
		t.Fatalf("decode predict: %v", err)
	}
	if pred.ATS.ID != "workday" || pred.ResolvedCount < 4 || pred.ManualOnly < 1 || pred.GapCount < 1 {
		t.Fatalf("unexpected prediction: %+v", pred)
	}

	// Verify pure queue ranking prioritizes high-fit Greenhouse + warm company over cooled-down Workday.
	now := time.Now().UTC()
	future := now.Add(30 * time.Minute)
	queued := []AIApplyRun{
		{ID: "r1", ApplicationID: "app1", JobTitle: "Eng", JobCompany: "SlowCorp", ATSProvider: "workday", Status: aiRunQueued, HoldUntil: &future},
		{ID: "r2", ApplicationID: "app2", JobTitle: "Staff Eng", JobCompany: "WarmCorp", ATSProvider: "greenhouse", Status: aiRunQueued},
	}
	apps := map[string]Application{
		"app1": {ID: "app1", Fit: &ApplicationFit{Score: 50}, CreatedAt: now.Add(-10 * 24 * time.Hour)},
		"app2": {ID: "app2", Priority: "high", Fit: &ApplicationFit{Score: 92}, CreatedAt: now.Add(-4 * time.Hour)},
	}
	ranked := rankQueuedRuns(queued, apps, map[string]bool{normalizeEmployerKey("WarmCorp"): true}, now)
	if len(ranked) != 2 || ranked[0].RunID != "r2" || ranked[0].PriorityScore <= ranked[1].PriorityScore {
		t.Fatalf("expected WarmCorp r2 ranked first, got %+v", ranked)
	}
}

func TestExpressApplyAndSmartPlanVisibilityEligibilityQuotaAndStatusGuards(t *testing.T) {
	t.Parallel()
	const (
		hiddenJobID  = "22222222-2222-4222-8222-222222222222"
		expiredJobID = "33333333-3333-4333-8333-333333333333"
		activeJobID  = "44444444-4444-4444-8444-444444444444"
		savedOldID   = "55555555-5555-4555-8555-555555555555"
		savedExpID   = "66666666-6666-4666-8666-666666666666"
		rejectedID   = "77777777-7777-4777-8777-777777777777"
		withdrawnID  = "88888888-8888-4888-8888-888888888888"
		inProgID     = "99999999-9999-4999-8999-999999999999"
	)
	now := time.Now().UTC()
	oldPosted := now.Add(-60 * 24 * time.Hour)
	store := &smartApplyTestStore{
		jobs: map[string]*JobDetail{
			hiddenJobID: {
				JobSummary:  JobSummary{ID: hiddenJobID, Title: "Hidden Role", CompanyName: "SecretCo", Status: "active"},
				Description: "Secret description",
			},
			expiredJobID: {
				JobSummary: JobSummary{ID: expiredJobID, Title: "Closed Role", CompanyName: "OldCo", Status: "expired", PostedAt: &oldPosted},
			},
			activeJobID: {
				JobSummary: JobSummary{ID: activeJobID, Title: "Open Role", CompanyName: "GoodCo", Status: "active", PostedAt: &now},
			},
		},
		visibleIDs: map[string]bool{
			hiddenJobID:  false,
			expiredJobID: true,
			activeJobID:  true,
		},
		apps: map[string]*Application{
			savedOldID: {
				ID: savedOldID, JobID: activeJobID, JobTitle: "Open Role", JobCompany: "GoodCo",
				Status: "saved", CreatedAt: now.Add(-48 * time.Hour), UpdatedAt: now.Add(-48 * time.Hour),
			},
			savedExpID: {
				ID: savedExpID, JobID: expiredJobID, JobTitle: "Closed Role", JobCompany: "OldCo",
				Status: "saved", CreatedAt: now.Add(-2 * time.Hour), UpdatedAt: now.Add(-2 * time.Hour),
			},
			rejectedID:  {ID: rejectedID, JobTitle: "Old", JobCompany: "Co", Status: "rejected", CreatedAt: now},
			withdrawnID: {ID: withdrawnID, JobTitle: "Old", JobCompany: "Co", Status: "withdrawn", CreatedAt: now},
			inProgID:    {ID: inProgID, JobTitle: "Running", JobCompany: "Co", Status: "in_progress", CreatedAt: now},
		},
	}

	engine := accesstest.Engine()
	engine.SetTrackedJobsLimit("free", 0)
	h := newTestHandler(store, fakeAuth{p: &jobcontract.Profile{ID: testProfileID, PlanID: "free"}}, nil, nil, nil, nil)
	h.SetEntitlementEngine(engine)
	mux := http.NewServeMux()
	h.registerElasticModules(mux)

	postJSON := func(path, body string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, path, bytes.NewBufferString(body)))
		return rec
	}

	// 1. Hidden catalog job is rejected with 404 in both smart-apply plan and express-apply.
	if rec := postJSON("/api/jobs/apply/plan", `{"jobId":"`+hiddenJobID+`"}`); rec.Code != http.StatusNotFound {
		t.Fatalf("plan hidden job status = %d body=%s, want 404", rec.Code, rec.Body.String())
	}
	if rec := postJSON("/api/jobs/apply/express", `{"jobId":"`+hiddenJobID+`","channel":"save_only"}`); rec.Code != http.StatusNotFound {
		t.Fatalf("express hidden job status = %d body=%s, want 404", rec.Code, rec.Body.String())
	}

	// 2. Expired posting eligibility enforced on channel=assisted.
	if rec := postJSON("/api/jobs/apply/express", `{"applicationId":"`+savedExpID+`","channel":"assisted"}`); rec.Code != http.StatusConflict {
		t.Fatalf("expired assisted express status = %d body=%s, want 409", rec.Code, rec.Body.String())
	}

	// 3. Daily apply limit enforced on channel=assisted when free limit is 0.
	if rec := postJSON("/api/jobs/apply/express", `{"applicationId":"`+savedOldID+`","channel":"assisted"}`); rec.Code != http.StatusPaymentRequired {
		t.Fatalf("daily limit assisted express status = %d body=%s, want 402", rec.Code, rec.Body.String())
	}

	// 4. Non-saved statuses never misreport "applied".
	for _, appID := range []string{rejectedID, withdrawnID, inProgID} {
		rec := postJSON("/api/jobs/apply/express", `{"applicationId":"`+appID+`","channel":"assisted"}`)
		if rec.Code != http.StatusConflict {
			t.Fatalf("non-saved status (%s) = %d body=%s, want 409", appID, rec.Code, rec.Body.String())
		}
	}

	// 5. SubmitApplication returning false (active email-apply op) does not return "applied".
	engine.SetTrackedJobsLimit("free", 5)
	store.forceSubmitFalse = true
	if rec := postJSON("/api/jobs/apply/express", `{"applicationId":"`+savedOldID+`","channel":"assisted"}`); rec.Code != http.StatusConflict {
		t.Fatalf("submit false status = %d body=%s, want 409", rec.Code, rec.Body.String())
	}
}
