package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mail"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/LinearBits/linear-job/access/accesstest"
)

func newFeatureTestHandler(store Store, p *profile.Profile, resumes ResumeSource) *Handler {
	h := newTestHandler(store, featureTestAuth{p: p}, resumes, nil, nil, nil)
	h.SetEntitlementEngine(accesstest.Engine())
	return h
}

func featureProProfile() *profile.Profile {
	return &profile.Profile{
		ID:                 "profile-1",
		Email:              "alex@example.com",
		PlanID:             "pro",
		SubscriptionStatus: "active",
	}
}

type featureTestStore struct {
	Store
	aiApplyStore

	profile *ApplicantProfile
	job     *JobDetail
	app     *Application
	run     *AIApplyRun
	answers []Answer
}

// The fake holds 10 credits and no ledger, so preflight reads a real balance.
func (m *featureTestStore) GrantMonthlyCredits(context.Context, string, int, string) (bool, error) {
	return false, nil
}
func (m *featureTestStore) GetCreditBalance(context.Context, string, int) (int, error) {
	return 10, nil
}
func (m *featureTestStore) ListOpenAIApplyApplications(context.Context, string) ([]AIApplyOpenApplication, error) {
	return nil, nil
}
func (m *featureTestStore) ListCreditLedger(context.Context, string) ([]CreditLedgerEntry, error) {
	return nil, nil
}

func (m *featureTestStore) GetApplicantProfile(ctx context.Context, profileID string) (*ApplicantProfile, error) {
	if m.profile != nil {
		return m.profile, nil
	}
	needsSponsor := false
	return &ApplicantProfile{
		FullName:          "Alex Morgan",
		Email:             "alex@example.com",
		ApplyInboxAddress: "alex@careers.linearbits.com",
		ApplyInboxEnabled: true,
		Phone:             "+1-555-0199",
		Location:          "San Francisco, CA",
		City:              "San Francisco",
		LinkedInURL:       "https://linkedin.com/in/alexmorgan",
		WorkAuthorized:    boolValue(true),
		NeedsSponsorship:  &needsSponsor,
		SalaryExpectation: "$165,000",
		Extra:             json.RawMessage(`{"activeResumeId":"res-1"}`),
	}, nil
}

func (m *featureTestStore) GetAIApplySettings(ctx context.Context, profileID string) (AIApplySettings, error) {
	return AIApplySettings{
		Enabled: true,
		Mode:    "auto",
	}, nil
}

func (m *featureTestStore) GetJob(ctx context.Context, id string) (*JobDetail, error) {
	if m.job != nil {
		return m.job, nil
	}
	if id == "missing-job" {
		return nil, nil
	}
	return &JobDetail{
		JobSummary: JobSummary{
			ID:          id,
			Status:      "active",
			Title:       "Staff Distributed Systems Engineer",
			CompanyName: "CloudScale Systems",
			Source:      "greenhouse",
			ApplyURL:    "https://boards.greenhouse.io/cloudscale/jobs/123",
		},
		Description:        "Build Go and PostgreSQL distributed pipelines.",
		ScreeningQuestions: json.RawMessage(`[{"label":"Years of Go experience?","type":"text","required":true}]`),
	}, nil
}

func (m *featureTestStore) GetJobApplyEmail(ctx context.Context, jobID string) (string, string, error) {
	return "", "", nil
}

func (m *featureTestStore) ListApplicationsByIDs(ctx context.Context, profileID string, ids []string) ([]Application, error) {
	out := make([]Application, 0, len(ids))
	for _, id := range ids {
		app, err := m.GetApplication(ctx, id, profileID)
		if err != nil {
			return nil, err
		}
		if app != nil {
			out = append(out, *app)
		}
	}
	return out, nil
}

func (m *featureTestStore) GetApplication(ctx context.Context, id, profileID string) (*Application, error) {
	if m.app != nil {
		return m.app, nil
	}
	if id == "missing-app" {
		return nil, nil
	}
	return &Application{
		ID:          id,
		JobTitle:    "Staff Distributed Systems Engineer",
		JobCompany:  "CloudScale Systems",
		ATSProvider: "greenhouse",
		SourceURL:   "https://boards.greenhouse.io/cloudscale/jobs/123",
	}, nil
}

func (m *featureTestStore) ListAnswers(ctx context.Context, profileID string) ([]Answer, error) {
	if m.answers != nil {
		return m.answers, nil
	}
	return []Answer{
		{
			ID:       "ans-1",
			Category: "general",
			Question: "Years of Go experience?",
			Answer:   "7 years",
		},
	}, nil
}

func (m *featureTestStore) GetCoverLetter(ctx context.Context, id, profileID string) (*CoverLetter, error) {
	return nil, nil
}

func (m *featureTestStore) GetAIApplyRun(ctx context.Context, profileID, id string) (*AIApplyRun, error) {
	if m.run != nil {
		return m.run, nil
	}
	now := time.Now()
	return &AIApplyRun{
		ID:                  id,
		ApplicationID:       "app-uuid-1",
		Channel:             "browser",
		ATSProvider:         "greenhouse",
		Status:              "submitted",
		Confirmation:        "GH-CONF-98214",
		ConfirmationURL:     "https://boards.greenhouse.io/cloudscale/confirmation",
		ConfirmationSnippet: "Thank you for applying to CloudScale Systems.",
		Attempts:            1,
		TotalAttempts:       1,
		FinishedAt:          &now,
		JobTitle:            "Staff Distributed Systems Engineer",
		JobCompany:          "CloudScale Systems",
		Steps: []AIApplyStep{
			{At: now.Add(-10 * time.Second), Step: "open", Detail: "Opened greenhouse apply page"},
			{At: now, Step: "confirm", Detail: "Application submitted"},
		},
	}, nil
}

func (m *featureTestStore) ReleaseExpiredAIApplyRuns(ctx context.Context, profileID string) error {
	return nil
}

type featureTestAuth struct {
	p *profile.Profile
}

func (a featureTestAuth) ProfileFromRequest(context.Context, *http.Request) (*profile.Profile, int, string) {
	return a.p, 0, ""
}

func (a featureTestAuth) SessionsEnabled() bool {
	return true
}

func TestAIApplyPreflight(t *testing.T) {
	store := &featureTestStore{}
	handler := newFeatureTestHandler(store, featureProProfile(), &stubResumeSource{
		latestID: "resume-1", latestFound: true,
		ownerFile: func(string) (string, string, []byte, bool, error) {
			return "resume.pdf", "application/pdf", []byte("%PDF-1.7"), true, nil
		},
	})
	configureHealthyApplyInbox(handler)

	body := map[string]any{
		"jobIds": []string{"job-1", "job-2"},
	}
	raw, _ := json.Marshal(body)
	req := httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/preflight", bytes.NewReader(raw))
	rec := httptest.NewRecorder()

	handler.handleAIApplyPreflight(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}

	var res PreflightResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
		t.Fatalf("failed to parse response: %v", err)
	}

	if !res.Ready {
		t.Errorf("expected ready=true, got false; blockers: %v", res.Blockers)
	}
	if res.Score < 70 {
		t.Errorf("expected score >= 70, got %d", res.Score)
	}
	if res.TargetJobs != 2 {
		t.Errorf("expected targetJobs=2, got %d", res.TargetJobs)
	}
	if res.AtsCompatibility["greenhouse"] != 98 {
		t.Errorf("expected greenhouse compatibility 98, got %d", res.AtsCompatibility["greenhouse"])
	}
	if res.TargetSummary == nil || res.TargetSummary.BrowserCount != 2 {
		t.Errorf("expected browser target summary=2, got %+v", res.TargetSummary)
	}
}

func TestAIApplyPreflightCountsAJobAndItsApplicationOnce(t *testing.T) {
	store := &featureTestStore{app: &Application{
		ID: "app-1", JobID: "job-1", ATSProvider: "greenhouse",
		SourceURL: "https://boards.greenhouse.io/cloudscale/jobs/123",
	}}
	handler := newFeatureTestHandler(store, featureProProfile(), nil)
	body := `{"jobIds":["job-1","job-2"],"applicationIds":["app-1","app-1"]}`
	rec := httptest.NewRecorder()
	handler.handleAIApplyPreflight(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/preflight", strings.NewReader(body)))
	var res PreflightResponse
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &res) != nil {
		t.Fatalf("preflight: %d %s", rec.Code, rec.Body.String())
	}
	// app-1 covers job-1 and is named twice; job-2 is the only other target.
	if res.TargetJobs != 2 || res.TargetSummary == nil || res.TargetSummary.BrowserCount != 2 {
		t.Fatalf("targets = %d, summary = %+v; want 2", res.TargetJobs, res.TargetSummary)
	}
}

// countingFeatureStore counts the targets preflight reads.
type countingFeatureStore struct {
	*featureTestStore
	appLookups, appReads, jobReads int
}

func (m *countingFeatureStore) ListApplicationsByIDs(ctx context.Context, profileID string, ids []string) ([]Application, error) {
	m.appLookups++
	m.appReads += len(ids)
	return m.featureTestStore.ListApplicationsByIDs(ctx, profileID, ids)
}

func (m *countingFeatureStore) GetJob(ctx context.Context, id string) (*JobDetail, error) {
	m.jobReads++
	return m.featureTestStore.GetJob(ctx, id)
}

func TestAIApplyPreflightCountsALongQueueWithBoundedReads(t *testing.T) {
	store := &countingFeatureStore{featureTestStore: &featureTestStore{}}
	handler := newFeatureTestHandler(store, featureProProfile(), nil)
	appIDs := make([]string, 0, 45)
	for i := range 40 {
		appIDs = append(appIDs, fmt.Sprintf("app-%02d", i))
	}
	appIDs = append(appIDs, "app-00", "app-39", " ", "", "app-07")
	jobIDs := make([]string, 0, 30)
	for i := range 30 {
		jobIDs = append(jobIDs, fmt.Sprintf("job-%02d", i))
	}
	raw, _ := json.Marshal(map[string]any{"applicationIds": appIDs, "jobIds": jobIDs})
	rec := httptest.NewRecorder()
	handler.handleAIApplyPreflight(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/preflight", bytes.NewReader(raw)))
	var res PreflightResponse
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &res) != nil {
		t.Fatalf("preflight: %d %s", rec.Code, rec.Body.String())
	}
	// 40 distinct applications and 30 jobs: every one counts, only 25 of each are read.
	if res.TargetJobs != 70 || res.TargetSummary == nil || res.TargetSummary.Total != 70 || res.TargetSummary.Inspected != 50 {
		t.Fatalf("targets = %d, summary = %+v; want 70 counted, 50 inspected", res.TargetJobs, res.TargetSummary)
	}
	if res.TargetSummary.BrowserCount != 50 {
		t.Fatalf("browser breakdown = %d, want the 50 inspected", res.TargetSummary.BrowserCount)
	}
	if store.appReads != maxPreflightInspected || store.jobReads != maxPreflightInspected {
		t.Fatalf("reads: applications %d, jobs %d; want %d each", store.appReads, store.jobReads, maxPreflightInspected)
	}
	if store.appLookups != 1 {
		t.Fatalf("application lookups = %d, want 1", store.appLookups)
	}
}

func TestAIApplyPreflightBlocksUnavailableOrDegradedInbox(t *testing.T) {
	for _, tc := range []struct {
		name       string
		breakInbox func(*Handler)
	}{
		{"no provider", func(h *Handler) { h.mail = nil }},
		{"missing webhook", func(h *Handler) {
			h.mail = mail.NewService(&fakeDeliverer{}, mail.Config{ApplyMailDomain: "careers.linearbits.com"})
		}},
		{"missing mx", func(h *Handler) {
			h.applyInboxMXHealthy = func(context.Context, string) bool { return false }
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newFeatureTestHandler(&featureTestStore{}, featureProProfile(), nil)
			configureHealthyApplyInbox(h)
			tc.breakInbox(h)
			res := httptest.NewRecorder()
			h.handleAIApplyPreflight(res, httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/preflight", strings.NewReader(`{}`)))
			var result PreflightResponse
			if res.Code != http.StatusOK || json.Unmarshal(res.Body.Bytes(), &result) != nil || result.Ready {
				t.Fatalf("unhealthy inbox passed preflight: status=%d ready=%v", res.Code, result.Ready)
			}
			for _, check := range result.Checks {
				if check.ID == "profile-email" && check.Passed {
					t.Fatal("inbox availability was reported as ready")
				}
			}
		})
	}
}

func TestAIApplyPreflightMissingProfileBlockers(t *testing.T) {
	store := &featureTestStore{
		profile: &ApplicantProfile{},
	}
	handler := newFeatureTestHandler(store, featureProProfile(), nil)

	req := httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/preflight", bytes.NewReader([]byte(`{}`)))
	rec := httptest.NewRecorder()

	handler.handleAIApplyPreflight(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
	var res PreflightResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
		t.Fatalf("failed to parse response: %v", err)
	}
	if res.Ready {
		t.Fatalf("expected ready=false when profile is empty")
	}
	if len(res.Blockers) < 2 {
		t.Fatalf("expected blockers for name/email/resume, got %v", res.Blockers)
	}
	// A profile-only check (nothing queued) reports no jobs and no time estimate.
	if res.TargetJobs != 0 || res.EstimatedMinutes != 0 {
		t.Fatalf("profile-only preflight targets = %d, minutes = %d; want 0 and 0", res.TargetJobs, res.EstimatedMinutes)
	}
}

func TestAIApplySimulateFlagsMissingAIWhenAsked(t *testing.T) {
	handler := newFeatureTestHandler(&featureTestStore{}, featureProProfile(), nil)
	for _, tc := range []struct {
		body string
		want bool
	}{
		{`{"jobId":"job-1","useAi":true}`, true},
		{`{"jobId":"job-1"}`, false},
	} {
		rec := httptest.NewRecorder()
		handler.handleAIApplySimulate(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/simulate", strings.NewReader(tc.body)))
		var res SimulateResponse
		if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &res) != nil {
			t.Fatalf("simulate %s: status %d %s", tc.body, rec.Code, rec.Body.String())
		}
		if res.AIUnavailable != tc.want {
			t.Fatalf("simulate %s: aiUnavailable = %v, want %v", tc.body, res.AIUnavailable, tc.want)
		}
		if _, ok := res.ContactMapping["Work authorized"]; !ok {
			t.Fatalf("contact labels are not sentence case: %v", res.ContactMapping)
		}
	}
}

func TestAIApplySimulate(t *testing.T) {
	store := &featureTestStore{}
	handler := newFeatureTestHandler(store, featureProProfile(), nil)

	body := map[string]any{
		"jobId": "job-1",
	}
	raw, _ := json.Marshal(body)
	req := httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/simulate", bytes.NewReader(raw))
	rec := httptest.NewRecorder()

	handler.handleAIApplySimulate(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}

	var res SimulateResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
		t.Fatalf("failed to parse response: %v", err)
	}

	if res.RoleTitle != "Staff Distributed Systems Engineer" {
		t.Errorf("unexpected role title: %s", res.RoleTitle)
	}
	if res.Company != "CloudScale Systems" {
		t.Errorf("unexpected company: %s", res.Company)
	}
	if res.ContactMapping["Apply email"] != "alex@careers.linearbits.com" {
		t.Errorf("expected real apply inbox in contactMapping, got %+v", res.ContactMapping)
	}
	foundLibraryAnswer := false
	for _, a := range res.SimulatedAnswers {
		if a.Question == "Years of Go experience?" && a.Answer == "7 years" && a.Source == "saved" {
			foundLibraryAnswer = true
		}
	}
	if !foundLibraryAnswer {
		t.Errorf("expected screening question answered from saved Answer Library, got %+v", res.SimulatedAnswers)
	}
	if res.ConfidenceScore < 0.6 {
		t.Errorf("expected confidence score >= 0.6, got %f", res.ConfidenceScore)
	}
}

func TestAIApplySimulateOnlyShowsAnswersTheFieldTakes(t *testing.T) {
	simulate := func(options string) SimulatedAnswer {
		t.Helper()
		store := &featureTestStore{}
		job, _ := store.GetJob(context.Background(), "job-1")
		job.ScreeningQuestions = json.RawMessage(`[{"label":"Years of Go experience?","type":"select","options":` + options + `}]`)
		store.job = job
		rec := httptest.NewRecorder()
		newFeatureTestHandler(store, featureProProfile(), nil).handleAIApplySimulate(rec,
			httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/simulate", strings.NewReader(`{"jobId":"job-1"}`)))
		var res SimulateResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
			t.Fatalf("simulate: %v %s", err, rec.Body.String())
		}
		for _, a := range res.SimulatedAnswers {
			if a.Question == "Years of Go experience?" {
				return a
			}
		}
		t.Fatalf("question missing: %s", rec.Body.String())
		return SimulatedAnswer{}
	}
	if got := simulate(`["2 years","7 years"]`); got.Answer != "7 years" || got.Source != "saved" {
		t.Fatalf("matching option = %+v", got)
	}
	if got := simulate(`["Red","Blue"]`); got.AutoFill || got.Source != "none" {
		t.Fatalf("no matching option = %+v, want it left to the candidate", got)
	}
}

func TestAIApplySimulateNotFound(t *testing.T) {
	store := &featureTestStore{}
	handler := newFeatureTestHandler(store, featureProProfile(), nil)

	req := httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/simulate", bytes.NewReader([]byte(`{"jobId":"missing-job"}`)))
	rec := httptest.NewRecorder()
	handler.handleAIApplySimulate(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for unknown jobId, got %d", rec.Code)
	}
}

func TestAIApplySubmissionProof(t *testing.T) {
	store := &featureTestStore{}
	user := &profile.Profile{ID: "profile-1", Email: "alex@example.com"}
	handler := &Handler{
		repo: store,
		auth: featureTestAuth{p: user},
	}

	req := httptest.NewRequest(http.MethodGet, "/api/jobs/ai-apply/runs/run-1/proof", nil)
	req.SetPathValue("id", "run-1")
	rec := httptest.NewRecorder()

	handler.handleAIApplySubmissionProof(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}

	var res SubmissionProofResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
		t.Fatalf("failed to parse response: %v", err)
	}

	if res.RunID != "run-1" {
		t.Errorf("expected runId=run-1, got %s", res.RunID)
	}
	if res.ConfirmationCode != "GH-CONF-98214" {
		t.Errorf("unexpected confirmation code: %s", res.ConfirmationCode)
	}
	if res.ConfirmationURL != "https://boards.greenhouse.io/cloudscale/confirmation" {
		t.Errorf("unexpected confirmation url: %s", res.ConfirmationURL)
	}
	if !res.Verified || res.ProofHash == "" || res.VerificationToken == "" {
		t.Errorf("missing verified proof hash or verification token")
	}
	if res.StepCount != 2 {
		t.Errorf("expected stepCount=2, got %d", res.StepCount)
	}
	if strings.Contains(res.AuditDigest, "anti-bot") {
		t.Errorf("auditDigest must be factual, got %q", res.AuditDigest)
	}
}

func TestAIApplySubmissionProofRejectsNonSubmittedRun(t *testing.T) {
	store := &featureTestStore{
		run: &AIApplyRun{
			ID:     "run-queued",
			Status: "queued",
		},
	}
	user := &profile.Profile{ID: "profile-1", Email: "alex@example.com"}
	handler := &Handler{
		repo: store,
		auth: featureTestAuth{p: user},
	}

	req := httptest.NewRequest(http.MethodGet, "/api/jobs/ai-apply/runs/run-queued/proof", nil)
	req.SetPathValue("id", "run-queued")
	rec := httptest.NewRecorder()

	handler.handleAIApplySubmissionProof(rec, req)
	if rec.Code != http.StatusConflict {
		t.Fatalf("expected 409 for non-submitted run, got %d", rec.Code)
	}
}

type resumeUpdateCountingStore struct {
	*featureTestStore
	updates int
}

func (s *resumeUpdateCountingStore) UpdateApplication(_ context.Context, _, _ string, _ ApplicationUpdate) (*Application, error) {
	s.updates++
	return s.app, nil
}

// A queue request that is refused for an application leaves that
// application's résumé as it was.
func TestRefusedQueueKeepsTheApplicationResume(t *testing.T) {
	appID := "33333333-3333-4333-8333-333333333333"
	store := &resumeUpdateCountingStore{featureTestStore: &featureTestStore{app: &Application{
		ID: appID, JobID: "job-1", Status: "applied", JobTitle: "Go Engineer",
	}}}
	h := newFeatureTestHandler(store, featureProProfile(), &stubResumeSource{})
	configureHealthyApplyInbox(h)
	body := `{"applicationIds":["` + appID + `"],"resumeVariantId":"44444444-4444-4444-8444-444444444444"}`
	rec := httptest.NewRecorder()
	h.handleQueueAIApply(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/runs", strings.NewReader(body)))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "already applied") {
		t.Fatalf("queue = %d %s", rec.Code, rec.Body.String())
	}
	if store.updates != 0 {
		t.Fatalf("a refused queue changed the application's résumé (%d updates)", store.updates)
	}
}

// heldCreditsStore has open runs holding credits.
type heldCreditsStore struct {
	*featureTestStore
	balance int
	open    []string
}

func (s *heldCreditsStore) readCreditSnapshot(context.Context, string, pgtype.UUID, int) (creditSnapshot, error) {
	return creditSnapshot{balance: s.balance, reserved: len(s.open)}, nil
}

func (s *heldCreditsStore) ListOpenAIApplyApplications(context.Context, string) ([]AIApplyOpenApplication, error) {
	out := make([]AIApplyOpenApplication, 0, len(s.open))
	for _, id := range s.open {
		out = append(out, AIApplyOpenApplication{ApplicationID: id, RunID: "run-" + id, Status: aiRunQueued})
	}
	return out, nil
}

func TestAIApplyPreflightCountsHeldCreditsOnce(t *testing.T) {
	for _, tc := range []struct {
		name    string
		balance int
		open    []string
		targets string
		passed  bool
		detail  string
		blocker string
		warning string
	}{
		{"queued runs hold every credit", 2, []string{"app-1", "app-2"}, `["app-1","app-2"]`, true, "already held", "", ""},
		{"a new target with every credit held", 2, []string{"app-1", "app-2"}, `["app-1","app-3"]`, false, "No free credits", creditsHeldMessage, ""},
		{"no credits at all", 0, nil, `["app-1"]`, false, "No credits left", "You are out of application credits", ""},
		{"too few for the new targets", 3, []string{"app-1", "app-2"}, `["app-1","app-2","app-3","app-4"]`, false, "1 credit left", "", "1 credit left for 2 jobs"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := &heldCreditsStore{featureTestStore: &featureTestStore{}, balance: tc.balance, open: tc.open}
			h := newFeatureTestHandler(store, featureProProfile(), nil)
			rec := httptest.NewRecorder()
			h.handleAIApplyPreflight(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/preflight", strings.NewReader(`{"applicationIds":`+tc.targets+`}`)))
			var res PreflightResponse
			if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &res) != nil {
				t.Fatalf("preflight: %d %s", rec.Code, rec.Body.String())
			}
			for _, check := range res.Checks {
				if check.ID == "credits-balance" && (check.Passed != tc.passed || !strings.Contains(check.Detail, tc.detail)) {
					t.Fatalf("credits check = %+v, want passed %v with %q", check, tc.passed, tc.detail)
				}
			}
			blockers, warnings := strings.Join(res.Blockers, "\n"), strings.Join(res.Warnings, "\n")
			if !strings.Contains(blockers, tc.blocker) || tc.blocker == "" && strings.Contains(blockers, "credits") {
				t.Fatalf("blockers = %q, want %q", res.Blockers, tc.blocker)
			}
			if !strings.Contains(warnings, tc.warning) || tc.warning == "" && strings.Contains(warnings, "credit") {
				t.Fatalf("warnings = %q, want %q", res.Warnings, tc.warning)
			}
		})
	}
}

func TestAIApplyReadinessWarnsWhenOpenRunsHoldTheCredits(t *testing.T) {
	h := newFeatureTestHandler(&featureTestStore{}, featureProProfile(), nil)
	for _, tc := range []struct {
		credits        creditSnapshot
		status, detail string
	}{
		{creditSnapshot{balance: 2, reserved: 2}, "warn", creditsHeldMessage},
		{creditSnapshot{}, "blocker", "0 spendable credits left"},
		{creditSnapshot{balance: 5, reserved: 2}, "ok", "3 available"},
	} {
		got := h.buildAIApplyReadiness(context.Background(), "profile-1", nil, aiApplyIdentity{}, aiApplyRunner{}, &tc.credits, true)
		item := got.Items[len(got.Items)-1]
		if item.ID != "credits" || item.Status != tc.status || item.Detail != tc.detail {
			t.Fatalf("credits %+v: item = %+v, want %s %q", tc.credits, item, tc.status, tc.detail)
		}
	}
}
