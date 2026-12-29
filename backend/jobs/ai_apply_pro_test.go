package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5/pgtype"
)

type proGateStore struct {
	trial aiApplyTrial
	*featureTestStore
	extensionDataStore
	aiApplyLearningStore
	roleStore

	settings        AIApplySettings
	upserted        int
	canceled        bool
	queuedRuns      []AIApplyRun
	createdAppCount int
	createdRole     bool
	builtKit        bool
	extensionUserID string
}

func (s *proGateStore) readAIApplyTrial(context.Context, string, pgtype.UUID) (aiApplyTrial, error) {
	return s.trial, nil
}

func (s *proGateStore) GetAIApplySettings(context.Context, string) (AIApplySettings, error) {
	return s.settings, nil
}

func (s *proGateStore) UpsertAIApplySettings(_ context.Context, _ string, in AIApplySettings) (AIApplySettings, error) {
	s.settings = in
	s.upserted++
	return in, nil
}

func (s *proGateStore) ListAIApplyRuns(context.Context, string, int) ([]AIApplyRun, error) {
	return nil, nil
}

func (s *proGateStore) CountAIApplyRuns(context.Context, string) (map[string]int, error) {
	return map[string]int{}, nil
}

func (s *proGateStore) ListSiteAccounts(context.Context, string) ([]SiteAccount, error) {
	return nil, nil
}

func (s *proGateStore) EnsureAIApplySiteUsername(_ context.Context, _, candidate string) (string, error) {
	return candidate, nil
}

func (s *proGateStore) ReleaseExpiredAIApplyRuns(context.Context, string) error {
	return nil
}

func (s *proGateStore) FinishAIApplyRun(_ context.Context, _, id, status, reason, _ string, _ bool, _ []string, _ string) (*AIApplyRun, error) {
	s.canceled = status == aiRunCanceled
	return &AIApplyRun{ID: id, Status: status, Reason: reason}, nil
}

func (s *proGateStore) AuthenticateExtensionToken(_ context.Context, _ string) (string, []string, bool, error) {
	if s.extensionUserID == "" {
		return "", nil, false, nil
	}
	return s.extensionUserID, legacyExtensionScopes, true, nil
}

func (s *proGateStore) ListExtensionDevices(context.Context, string) ([]ExtensionDevice, error) {
	return nil, nil
}

func (s *proGateStore) GetApplicantProfile(ctx context.Context, profileID string) (*ApplicantProfile, error) {
	return s.featureTestStore.GetApplicantProfile(ctx, profileID)
}

func (s *proGateStore) EnableApplyInbox(ctx context.Context, profileID, _ string) (ApplicantProfile, error) {
	v, err := s.featureTestStore.GetApplicantProfile(ctx, profileID)
	if err != nil || v == nil {
		return ApplicantProfile{}, err
	}
	return *v, nil
}

func (s *proGateStore) GetApplyPreferences(context.Context, string) (ApplyPreferences, error) {
	return ApplyPreferences{DailyCap: 5, MatchFloor: 60}, nil
}

func (s *proGateStore) CreateApplication(_ context.Context, profileID, jobID, status, title, company string) (*Application, bool, error) {
	s.createdAppCount++
	return &Application{
		ID:         "11111111-1111-4111-8111-111111111111",
		JobID:      jobID,
		Status:     status,
		JobTitle:   title,
		JobCompany: company,
		SourceURL:  "https://boards.greenhouse.io/cloudscale/jobs/123",
	}, true, nil
}

func (s *proGateStore) GetApplication(_ context.Context, id, profileID string) (*Application, error) {
	return &Application{
		ID:         id,
		JobID:      "22222222-2222-4222-8222-222222222222",
		Status:     "saved",
		JobTitle:   "Staff Engineer",
		JobCompany: "CloudScale",
		SourceURL:  "https://boards.greenhouse.io/cloudscale/jobs/123",
		KitReady:   true,
	}, nil
}

func (s *proGateStore) GetOpenAIApplyRunForApplication(context.Context, string, string) (*AIApplyRun, error) {
	return nil, nil
}

func (s *proGateStore) GrantMonthlyCredits(_ context.Context, _ string, _ int, _ string) (bool, error) {
	return true, nil
}

func (s *proGateStore) GetCreditBalance(_ context.Context, _ string, initial int) (int, error) {
	return initial, nil
}

func (s *proGateStore) ReserveAIApplyRun(_ context.Context, in AIApplyRunInput, _, _ int) (AIApplyRun, bool, error) {
	run := AIApplyRun{
		ID:            "33333333-3333-4333-8333-333333333333",
		ApplicationID: in.ApplicationID,
		JobID:         in.JobID,
		Channel:       in.Channel,
		Status:        in.Status,
		ApplyURL:      in.ApplyURL,
		ATSProvider:   in.ATSProvider,
	}
	s.queuedRuns = append(s.queuedRuns, run)
	return run, true, nil
}

func (s *proGateStore) ListReviewedJobIDs(context.Context, string) (map[string]bool, error) {
	return map[string]bool{}, nil
}

func (s *proGateStore) ListJobsForMatch(context.Context, []string) ([]JobMatchData, error) {
	return nil, nil
}

func (s *proGateStore) EnsureDefaultSearchRole(_ context.Context, _ string) (SearchRole, error) {
	return SearchRole{ID: "44444444-4444-4444-8444-444444444440", Name: defaultSearchRole, IsDefault: true}, nil
}

func (s *proGateStore) CreateSearchRole(_ context.Context, _, name, _ string, _ RoleTargeting) (SearchRole, error) {
	s.createdRole = true
	return SearchRole{ID: "44444444-4444-4444-8444-444444444444", Name: name}, nil
}

func (s *proGateStore) ListSearchRoles(context.Context, string) ([]SearchRole, error) {
	return nil, nil
}

func (s *proGateStore) SetApplicationKit(_ context.Context, _, _ string, _ *string, _ json.RawMessage) (bool, error) {
	s.builtKit = true
	return true, nil
}

func (s *proGateStore) ListKits(context.Context, string, int) ([]Kit, error) {
	return nil, nil
}

func (s *proGateStore) RecordReviewDecision(context.Context, string, string, string, string) error {
	return nil
}

func (s *proGateStore) ListRunAnswers(context.Context, string, string) ([]RunAnswer, error) {
	return nil, nil
}

func (s *proGateStore) ListAnswerRequests(context.Context, string, int, ...string) ([]AnswerRequest, error) {
	return nil, nil
}

type personalAIStore struct {
	p *profile.Profile
}

func (s personalAIStore) ProfileByID(context.Context, string) (*profile.Profile, error) {
	return s.p, nil
}

func (s personalAIStore) GetActiveAIProviderForProfile(context.Context, string) (string, string, string, bool, error) {
	return "openai", "sk-personal-test", "gpt-4o", true, nil
}

func (s personalAIStore) GetOpenAIKeyForProfile(context.Context, string) (string, bool, error) {
	return "sk-personal-test", true, nil
}

func (s personalAIStore) IsAIPlatformEligible(context.Context, string) (bool, error) {
	return false, nil
}

func TestAIApplyFreeTrial(t *testing.T) {
	free := &profile.Profile{ID: testProfileID, Email: "free@example.test", PlanID: "free"}
	store := &proGateStore{
		featureTestStore: &featureTestStore{},
		settings:         AIApplySettings{Enabled: false, Mode: "manual"},
		trial:            aiApplyTrial{Limit: 5, Balance: 5, Reserved: 2, AvailableBalance: 3},
	}
	h := newTestHandler(store, fakeAuth{p: free}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/jobs/ai-apply", nil))
	var overview struct {
		Entitled bool
		Credits  struct {
			Trial                         bool
			Balance, Reserved, TrialLimit int
			Monthly                       *int
		}
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &overview); err != nil {
		t.Fatal(err)
	}
	if !overview.Entitled || !overview.Credits.Trial || overview.Credits.Monthly != nil ||
		overview.Credits.Balance != 3 || overview.Credits.Reserved != 2 || overview.Credits.TrialLimit != 5 {
		t.Fatalf("overview = %+v", overview)
	}
	rec = httptest.NewRecorder()
	body := strings.NewReader(`{"jobIds":["66666666-6666-4666-8666-666666666666"]}`)
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/runs", body))
	if rec.Code != http.StatusOK || len(store.queuedRuns) != 1 {
		t.Fatalf("queue = %d, %s", rec.Code, rec.Body.String())
	}
}

func TestAIApplyExhaustedTrialRequiresProEvenWithBYOKeyAndPreservesSafetyActions(t *testing.T) {
	free := &profile.Profile{ID: testProfileID, Email: "free@example.test", PlanID: "free", SubscriptionStatus: "none"}
	store := &proGateStore{
		featureTestStore: &featureTestStore{},
		extensionUserID:  testProfileID,
	}
	h := newTestHandler(store, fakeAuth{p: free}, nil, personalAIStore{p: free}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	runUUID := "55555555-5555-4555-8555-555555555555"
	jobUUID := "66666666-6666-4666-8666-666666666666"
	appUUID := "11111111-1111-4111-8111-111111111111"

	// 1. An exhausted trial requires Pro even with a personal AI key.
	gatedCases := []struct {
		method, path, body string
	}{
		{"POST", "/api/jobs/ai-apply/runs", `{"jobIds":["` + jobUUID + `"]}`},
		{"PUT", "/api/jobs/ai-apply/settings", `{"enabled":true,"mode":"manual"}`},
		{"POST", "/api/jobs/ai-apply/preflight", `{}`},
		{"POST", "/api/jobs/ai-apply/simulate", `{"jobId":"` + jobUUID + `"}`},
		{"POST", "/api/jobs/ai-apply/runs/" + runUUID + "/retry", `{}`},
		{"POST", "/api/jobs/ai-apply/runs/" + runUUID + "/complete", `{}`},
		{"POST", "/api/jobs/ai-apply/runs/" + runUUID + "/answers/review", `{}`},
		{"POST", "/api/extension/v1/ai-apply/claim", `{"runnerId":"r1"}`},
		{"POST", "/api/extension/v1/ai-apply/runs/" + runUUID + "/events", `{"runnerId":"r1","step":"fill"}`},
	}
	for _, tc := range gatedCases {
		req := httptest.NewRequest(tc.method, tc.path, strings.NewReader(tc.body))
		if strings.HasPrefix(tc.path, "/api/extension/") {
			req.Header.Set("Authorization", "Bearer ljx_test_token")
		}
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, req)
		if res.Code != http.StatusPaymentRequired {
			t.Fatalf("%s %s = %d (%s), want 402", tc.method, tc.path, res.Code, res.Body.String())
		}
	}

	// 2. Overview & extension status report entitled=false (not bypassed by BYO key).
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/ai-apply", nil))
	if res.Code != http.StatusOK {
		t.Fatalf("GET /api/jobs/ai-apply = %d: %s", res.Code, res.Body.String())
	}
	var overview map[string]any
	_ = json.Unmarshal(res.Body.Bytes(), &overview)
	if overview["entitled"] != false {
		t.Fatalf("overview entitled = %v, want false for Free with BYO key", overview["entitled"])
	}

	extReq := httptest.NewRequest(http.MethodGet, "/api/extension/v1/ai-apply/status", nil)
	extReq.Header.Set("Authorization", "Bearer ljx_test_token")
	extRes := httptest.NewRecorder()
	mux.ServeHTTP(extRes, extReq)
	if extRes.Code != http.StatusOK {
		t.Fatalf("extension status = %d: %s", extRes.Code, extRes.Body.String())
	}
	var statusBody map[string]any
	_ = json.Unmarshal(extRes.Body.Bytes(), &statusBody)
	if statusBody["entitled"] != false || statusBody["enabled"] != false {
		t.Fatalf("extension status = %v, want entitled=false enabled=false", statusBody)
	}

	// 3. Access & onboarding endpoints report auto_apply as upgrade / unentitled on Free.
	accRes := httptest.NewRecorder()
	mux.ServeHTTP(accRes, httptest.NewRequest(http.MethodGet, "/api/jobs/access", nil))
	var accBody struct {
		Features map[string]FeatureAccess `json:"features"`
	}
	_ = json.Unmarshal(accRes.Body.Bytes(), &accBody)
	if f := accBody.Features["auto_apply"]; f.Allowed || f.State != featureUpgrade {
		t.Fatalf("auto_apply access = %+v, want upgrade", f)
	}

	onbRes := httptest.NewRecorder()
	mux.ServeHTTP(onbRes, httptest.NewRequest(http.MethodGet, "/api/jobs/setup-status", nil))
	var onbBody struct {
		Status map[string]any `json:"status"`
	}
	_ = json.Unmarshal(onbRes.Body.Bytes(), &onbBody)
	if onbBody.Status["aiApplyEntitled"] != false {
		t.Fatalf("onboarding aiApplyEntitled = %v, want false", onbBody.Status["aiApplyEntitled"])
	}

	// 4. Downgraded Free user keeps safety/read actions (cancel run, proof) and Free Apply Kit (kit, search roles).
	cancelRes := httptest.NewRecorder()
	mux.ServeHTTP(cancelRes, httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/runs/"+runUUID+"/cancel", nil))
	if cancelRes.Code != http.StatusOK || !store.canceled {
		t.Fatalf("cancel open run = %d (canceled=%v), want 200", cancelRes.Code, store.canceled)
	}

	proofRes := httptest.NewRecorder()
	mux.ServeHTTP(proofRes, httptest.NewRequest(http.MethodGet, "/api/jobs/ai-apply/runs/"+runUUID+"/proof", nil))
	if proofRes.Code != http.StatusOK {
		t.Fatalf("proof for downgraded run = %d, want 200", proofRes.Code)
	}

	kitRes := httptest.NewRecorder()
	mux.ServeHTTP(kitRes, httptest.NewRequest(http.MethodPost, "/api/jobs/applications/"+appUUID+"/kit", bytes.NewReader([]byte(`{}`))))
	if kitRes.Code != http.StatusOK || !store.builtKit {
		t.Fatalf("free kit build = %d (built=%v), want 200", kitRes.Code, store.builtKit)
	}

	roleRes := httptest.NewRecorder()
	mux.ServeHTTP(roleRes, httptest.NewRequest(http.MethodPost, "/api/jobs/roles", bytes.NewReader([]byte(`{"name":"Backend","titles":["Go Engineer"]}`))))
	if roleRes.Code != http.StatusCreated && roleRes.Code != http.StatusOK {
		t.Fatalf("free create search role = %d: %s", roleRes.Code, roleRes.Body.String())
	}
}

func TestAIApplyAutoEnablesOnExplicitProIntent(t *testing.T) {
	pro := proProfile()
	store := &proGateStore{
		featureTestStore: &featureTestStore{},
		settings:         AIApplySettings{Enabled: false, Mode: "manual"},
	}
	h := newTestHandler(store, fakeAuth{p: pro}, nil, personalAIStore{p: pro}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	jobUUID := "66666666-6666-4666-8666-666666666666"
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/runs", strings.NewReader(`{"jobIds":["`+jobUUID+`"]}`)))
	if res.Code != http.StatusOK {
		t.Fatalf("queue from paused = %d (%s), want 200 (auto-enable)", res.Code, res.Body.String())
	}
	if !store.settings.Enabled || store.upserted == 0 {
		t.Fatalf("expected settings.Enabled=true after explicit queue, got %+v", store.settings)
	}
	if len(store.queuedRuns) != 1 {
		t.Fatalf("queued runs = %d, want 1", len(store.queuedRuns))
	}
}

func TestSetupStatusReportsProEntitlement(t *testing.T) {
	pro := proProfile()
	store := &proGateStore{
		featureTestStore: &featureTestStore{},
		settings:         AIApplySettings{Enabled: true, Mode: "hybrid"},
	}
	h := newTestHandler(store, fakeAuth{p: pro}, nil, nil, nil, nil)
	status := h.setupStatus(context.Background(), pro)
	if status["aiApplyEntitled"] != true {
		t.Fatalf("pro aiApplyEntitled = %v, want true", status["aiApplyEntitled"])
	}
	if status["aiApplyMode"] != "hybrid" {
		t.Fatalf("aiApplyMode = %v, want hybrid", status["aiApplyMode"])
	}
}

var _ = time.Second
