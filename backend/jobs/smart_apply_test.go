package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

type smartApplyTestStore struct {
	fakeStore
	profile        *ApplicantProfile
	answers        []Answer
	apps           map[string]*Application
	submittedID    string
	createdManual  *Application
	prioritizedIDs []string
	activeRuns     []AIApplyRun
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
