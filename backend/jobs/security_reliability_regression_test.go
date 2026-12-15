package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
)

// --- F054: Cross-tenant private job IDOR protections across all 5 endpoints ---

type idorTestStore struct {
	*fakeFeatureStore
	jobsByID    map[string]*JobDetail
	matchByID   map[string]JobMatchData
	visibleIDs  map[string]bool
	priors      []priorSubmittedRow
	bookmarksIn []string
}

func (s *idorTestStore) GetJob(_ context.Context, id string) (*JobDetail, error) {
	return s.jobsByID[id], nil
}

func (s *idorTestStore) JobVisibleTo(_ context.Context, jobID, _ string) (bool, error) {
	return s.visibleIDs[jobID], nil
}

func (s *idorTestStore) ListJobsForMatch(_ context.Context, ids []string) ([]JobMatchData, error) {
	var out []JobMatchData
	for _, id := range ids {
		if m, ok := s.matchByID[id]; ok {
			out = append(out, m)
		}
	}
	return out, nil
}

func (s *idorTestStore) UpsertJobBookmark(ctx context.Context, pid, jobID, coll, note string, prio int) (JobBookmarkDTO, error) {
	s.bookmarksIn = append(s.bookmarksIn, jobID)
	return s.fakeFeatureStore.UpsertJobBookmark(ctx, pid, jobID, coll, note, prio)
}

func (s *idorTestStore) ListRecentSubmittedApplications(context.Context, string, time.Time) ([]priorSubmittedRow, error) {
	return s.priors, nil
}

func (s *idorTestStore) GetApplicantProfile(context.Context, string) (*ApplicantProfile, error) {
	return &ApplicantProfile{FullName: "Viewer", Email: "viewer@example.com"}, nil
}

func (s *idorTestStore) ListAnswers(context.Context, string) ([]Answer, error) {
	return nil, nil
}

func TestF054RejectsCrossTenantPrivateJobsAcrossAllFiveEndpoints(t *testing.T) {
	const (
		viewerID     = "11111111-1111-4111-8111-111111111111"
		otherOwnerID = "22222222-2222-4222-8222-222222222222"
		privateJobID = "33333333-3333-4333-8333-333333333333"
		publicJobID  = "44444444-4444-4444-8444-444444444444"
	)
	now := time.Now().UTC()
	store := &idorTestStore{
		fakeFeatureStore: &fakeFeatureStore{},
		jobsByID: map[string]*JobDetail{
			privateJobID: {
				JobSummary:     JobSummary{ID: privateJobID, Title: "Secret Stealth Staff Role", CompanyName: "StealthCorp", ApplyURL: "https://stealth.example/jobs/1"},
				Description:    "Top secret stealth project details",
				OwnerProfileID: otherOwnerID,
			},
			publicJobID: {
				JobSummary:  JobSummary{ID: publicJobID, Title: "Public Go Engineer", CompanyName: "PublicCo", ApplyURL: "https://public.example/jobs/1"},
				Description: "Build distributed Go services",
			},
		},
		matchByID: map[string]JobMatchData{
			privateJobID: {ID: privateJobID, Title: "Secret Stealth Staff Role", CompanyName: "StealthCorp", Description: "Top secret stealth project details"},
			publicJobID:  {ID: publicJobID, Title: "Public Go Engineer", CompanyName: "PublicCo", Description: "Build distributed Go services"},
		},
		visibleIDs: map[string]bool{
			publicJobID:  true,
			privateJobID: false,
		},
		priors: []priorSubmittedRow{
			{ID: "55555555-5555-4555-8555-555555555555", Company: "StealthCorp", Title: "Secret Stealth Staff Role", CanonicalURL: "https://stealth.example/jobs/1", AppliedAt: now, Status: "applied"},
			{ID: "55555555-5555-4555-8555-555555555556", Company: "PublicCo", Title: "Public Go Engineer", CanonicalURL: "https://public.example/jobs/1", AppliedAt: now, Status: "applied"},
		},
	}
	viewer := &profile.Profile{ID: viewerID, Email: "viewer@example.com", PlanID: "pro", SubscriptionStatus: "active"}
	mux := muxFor(store, viewer)

	// 1. handleUpsertBookmark must reject cross-tenant private job with 404.
	if rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/bookmarks", `{"jobId":"`+privateJobID+`"}`); rec.Code != http.StatusNotFound {
		t.Fatalf("bookmark private job: status %d (%s), want 404", rec.Code, rec.Body.String())
	}
	if len(store.bookmarksIn) != 0 {
		t.Fatalf("private job was bookmarked: %v", store.bookmarksIn)
	}

	// 2. handleAIApplySimulate must reject cross-tenant private job with 404.
	if rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/ai-apply/simulate", `{"jobId":"`+privateJobID+`"}`); rec.Code != http.StatusNotFound {
		t.Fatalf("simulate private job: status %d (%s), want 404", rec.Code, rec.Body.String())
	}

	// 3. handleMatch must exclude cross-tenant private job from match results.
	recMatch := doJSONReq(t, mux, http.MethodPost, "/api/jobs/match", `{"resumeId":"`+testResumeID+`","jobIds":["`+privateJobID+`","`+publicJobID+`"]}`)
	if recMatch.Code != http.StatusOK {
		t.Fatalf("match: status %d (%s)", recMatch.Code, recMatch.Body.String())
	}
	var matchResp struct {
		Matches map[string]MatchResult `json:"matches"`
	}
	if err := json.Unmarshal(recMatch.Body.Bytes(), &matchResp); err != nil {
		t.Fatalf("decode match: %v", err)
	}
	if _, leaked := matchResp.Matches[privateJobID]; leaked {
		t.Fatalf("cross-tenant private job leaked into /api/jobs/match: %+v", matchResp.Matches)
	}
	if _, found := matchResp.Matches[publicJobID]; !found {
		t.Fatalf("public job missing from /api/jobs/match: %+v", matchResp.Matches)
	}

	// 4. handleSuggestAnswer must not leak private job company/title into drafted text.
	recAns := doJSONReq(t, mux, http.MethodPost, "/api/jobs/answers/suggest", `{"question":"Why do you want to work here?","jobId":"`+privateJobID+`"}`)
	if recAns.Code != http.StatusOK {
		t.Fatalf("suggest-answer: status %d (%s)", recAns.Code, recAns.Body.String())
	}
	if strings.Contains(recAns.Body.String(), "StealthCorp") || strings.Contains(recAns.Body.String(), "Secret Stealth") {
		t.Fatalf("private job leaked into suggest-answer: %s", recAns.Body.String())
	}

	// 5. handleCheckReapplyConflicts must skip cross-tenant private job UUIDs while still flagging visible jobs.
	recCool := doJSONReq(t, mux, http.MethodPost, "/api/jobs/ai-apply/reapply-check", `{"jobIds":["`+privateJobID+`","`+publicJobID+`"]}`)
	if recCool.Code != http.StatusOK {
		t.Fatalf("reapply-check: status %d (%s)", recCool.Code, recCool.Body.String())
	}
	var coolResp struct {
		Conflicts []ReapplyConflict `json:"conflicts"`
	}
	if err := json.Unmarshal(recCool.Body.Bytes(), &coolResp); err != nil {
		t.Fatalf("decode reapply-check: %v", err)
	}
	if len(coolResp.Conflicts) != 1 || coolResp.Conflicts[0].TargetID != publicJobID {
		t.Fatalf("reapply-check conflicts = %+v, want only public job %s", coolResp.Conflicts, publicJobID)
	}
}

// --- F055: Auto-promotion allowlist for company suggestions ---

func TestF055CanAutoPromoteCompanySuggestionRestrictsArbitraryHostProviders(t *testing.T) {
	allowed := []struct{ provider, token string }{
		{"greenhouse", "stripe"},
		{"lever", "linear"},
		{"ashby", "openai"},
		{"workday", "nvidia.wd5/NVIDIAExternalCareerSite"},
		{"smartrecruiters", "Visa"},
	}
	for _, tc := range allowed {
		if !canAutoPromoteCompanySuggestion(tc.provider, tc.token, 5) {
			t.Errorf("expected %s/%s with live jobs to auto-promote", tc.provider, tc.token)
		}
		if canAutoPromoteCompanySuggestion(tc.provider, tc.token, 0) {
			t.Errorf("expected %s/%s with 0 live jobs NOT to auto-promote", tc.provider, tc.token)
		}
	}

	blocked := []struct{ provider, token string }{
		{"career_jsonld", "https://attacker.example/careers"},
		{"phenom", "https://attacker.example/jobs"},
		{"phenom", "careers.attacker.example"},
		{"successfactors", "jobs.attacker.example/search"},
		{"bullhorn", "https://attacker.example/portal"},
		{"taleo", "https://attacker.taleo.net/careersection/ex/jobsearch.ftl"},
		{"icims", "careers-attacker.icims.com"},
		{"greenhouse", "https://attacker.example/board"},
	}
	for _, tc := range blocked {
		if canAutoPromoteCompanySuggestion(tc.provider, tc.token, 10) {
			t.Errorf("arbitrary-host / URL-token provider %s/%s MUST NOT auto-promote", tc.provider, tc.token)
		}
	}
}

// --- F056 (Go): Contact linkedinUrl scheme validation ---

func TestF056ContactLinkedInURLRejectsUnsafeSchemes(t *testing.T) {
	store := &fakeContactStore{existing: &Contact{
		ID: "11111111-1111-4111-8111-111111111111", FullName: "Ada", LinkedInURL: "https://linkedin.com/in/ada",
	}}
	h := newTestHandler(store, fakeAuthAllowing(testProfileID), nil, &recordingProfiles{profile: proProfile()}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	badURLs := []string{
		"javascript:alert(1)",
		"JAVASCRIPT:alert(document.cookie)",
		"data:text/html,<script>alert(1)</script>",
		"vbscript:msgbox(1)",
		"//evil.example/in/ada",
		"linkedin.com/in/ada",
	}
	for _, bad := range badURLs {
		rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/contacts", `{"fullName":"Mallory","linkedinUrl":`+jsonQuote(bad)+`}`)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("create contact with %q: status %d, want 400", bad, rec.Code)
		}
		recPatch := doJSONReq(t, mux, http.MethodPatch, "/api/jobs/contacts/11111111-1111-4111-8111-111111111111", `{"linkedinUrl":`+jsonQuote(bad)+`}`)
		if recPatch.Code != http.StatusBadRequest {
			t.Fatalf("patch contact with %q: status %d, want 400", bad, recPatch.Code)
		}
	}

	// Empty and https URLs are accepted.
	if rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/contacts", `{"fullName":"Grace","linkedinUrl":""}`); rec.Code != http.StatusCreated {
		t.Fatalf("create contact with empty linkedinUrl: status %d (%s)", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/contacts", `{"fullName":"Linus","linkedinUrl":"https://www.linkedin.com/in/linus"}`); rec.Code != http.StatusCreated {
		t.Fatalf("create contact with https linkedinUrl: status %d (%s)", rec.Code, rec.Body.String())
	}

	// Extension create contact also rejects javascript: URLs.
	const extToken = "ljx_contact_xss"
	extStore := &extensionCompanionTestStore{extensionTestStore: extensionTestStore{authTokenHash: extensionTokenHash(extToken)}}
	extMux := extensionTestMux(extStore)
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/contacts", strings.NewReader(`{"fullName":"Mallory","linkedinUrl":"javascript:alert(1)"}`))
	req.Header.Set("Authorization", "Bearer "+extToken)
	rec := httptest.NewRecorder()
	extMux.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("extension create contact with javascript URL: status %d (%s), want 400", rec.Code, rec.Body.String())
	}
}

func jsonQuote(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

// --- F057 (Jobs): polish_ai enforces takeUsage + RecordAIUsageEvent ---

type polishUsageStore struct {
	*fakeFeatureStore
	allowUsage bool
	usageCalls int
}

func (s *polishUsageStore) TakeUsage(_ context.Context, _, _ string, _ int, _ time.Time) (int64, bool, error) {
	s.usageCalls++
	return int64(s.usageCalls), s.allowUsage, nil
}

type recordingProfiles struct {
	profile *profile.Profile
	events  []profile.AIUsageEvent
}

func (p *recordingProfiles) ProfileByID(context.Context, string) (*profile.Profile, error) {
	return p.profile, nil
}
func (p *recordingProfiles) GetOpenAIKeyForProfile(context.Context, string) (string, bool, error) {
	return "", false, nil
}
func (p *recordingProfiles) IsAIPlatformEligible(context.Context, string) (bool, error) {
	return true, nil
}
func (p *recordingProfiles) RecordAIUsageEvent(_ context.Context, ev profile.AIUsageEvent) error {
	p.events = append(p.events, ev)
	return nil
}

func TestF057PolishOutreachEnforcesUsageLimitAndRecordsEvent(t *testing.T) {
	owner := &profile.Profile{ID: testProfileID, Email: "owner@example.com", IsAdmin: true}
	llmSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"{\"subject\":\"Quick check-in\",\"body\":\"Following up concisely on my application.\"}"}}]}`))
	}))
	defer llmSrv.Close()
	t.Setenv("OPENAI_BASE_URL", llmSrv.URL)
	aiClient := resumeopenai.NewServerClientWithModel("test-key", "gpt-4o-mini")

	// 1. Denied by usage quota -> 429 and zero AI usage events.
	deniedStore := &polishUsageStore{fakeFeatureStore: &fakeFeatureStore{}, allowUsage: false}
	profiles := &recordingProfiles{profile: owner}
	hDenied := newTestHandler(deniedStore, fakeAuth{p: owner}, nil, profiles, aiClient, nil)
	recDenied := httptest.NewRecorder()
	hDenied.handleFollowUpAction(recDenied, httptest.NewRequest(http.MethodPost, "/api/jobs/follow-ups/act",
		strings.NewReader(`{"action":"polish_ai","subject":"Hi","body":"Checking in on my application."}`)))
	if recDenied.Code != http.StatusTooManyRequests {
		t.Fatalf("over-quota polish_ai = %d (%s), want 429", recDenied.Code, recDenied.Body.String())
	}
	if deniedStore.usageCalls != 1 || len(profiles.events) != 0 {
		t.Fatalf("usageCalls=%d events=%d, want 1 and 0", deniedStore.usageCalls, len(profiles.events))
	}

	// 2. Allowed by quota -> 200 and records AI usage event.
	allowedStore := &polishUsageStore{fakeFeatureStore: &fakeFeatureStore{}, allowUsage: true}
	hAllowed := newTestHandler(allowedStore, fakeAuth{p: owner}, nil, profiles, aiClient, nil)
	recOK := httptest.NewRecorder()
	hAllowed.handleFollowUpAction(recOK, httptest.NewRequest(http.MethodPost, "/api/jobs/follow-ups/act",
		strings.NewReader(`{"action":"polish_ai","subject":"Hi","body":"Checking in on my application."}`)))
	if recOK.Code != http.StatusOK {
		t.Fatalf("allowed polish_ai = %d (%s), want 200", recOK.Code, recOK.Body.String())
	}
	if len(profiles.events) != 1 || profiles.events[0].Status != "ok" {
		t.Fatalf("expected 1 ok AI usage event, got %+v", profiles.events)
	}
}

// --- F059: runningHold SQL ignores expired leases ---

func TestF059RunningHoldSQLIgnoresExpiredLeases(t *testing.T) {
	for name, query := range map[string]string{
		"site":     aiApplySiteRunningCountSQL,
		"provider": aiApplyProviderRunningCountSQL,
	} {
		if !strings.Contains(query, "lease_expires_at is null or lease_expires_at > now()") {
			t.Fatalf("%s running count SQL must filter expired leases: %s", name, query)
		}
	}
}

// --- F060: Serialized/coalesced resume enrichment & bounded deduped auto-tailor ---

type slowEnrichStore struct {
	*fakeFeatureStore
	mu          sync.Mutex
	calls       int
	inFlight    int
	maxInFlight int
	startedCh   chan struct{}
	releaseCh   chan struct{}
	seenNames   []string
}

func (s *slowEnrichStore) GetApplicantProfile(ctx context.Context, _ string) (*ApplicantProfile, error) {
	s.mu.Lock()
	callIdx := s.calls
	s.calls++
	s.inFlight++
	if s.inFlight > s.maxInFlight {
		s.maxInFlight = s.inFlight
	}
	s.mu.Unlock()

	if callIdx == 0 {
		select {
		case s.startedCh <- struct{}{}:
		default:
		}
		select {
		case <-ctx.Done():
			s.mu.Lock()
			s.inFlight--
			s.mu.Unlock()
			return nil, ctx.Err()
		case <-s.releaseCh:
		}
	}
	return &ApplicantProfile{}, nil
}

func (s *slowEnrichStore) UpsertApplicantProfile(_ context.Context, _ string, in ApplicantProfile) (ApplicantProfile, error) {
	s.mu.Lock()
	s.seenNames = append(s.seenNames, in.FullName)
	s.inFlight--
	s.mu.Unlock()
	return in, nil
}

func (s *slowEnrichStore) ListAnswers(context.Context, string) ([]Answer, error) { return nil, nil }
func (s *slowEnrichStore) CreateAnswer(_ context.Context, _, category, question, answer string, isDefault bool) (Answer, error) {
	return Answer{Category: category, Question: question, Answer: answer, IsDefault: isDefault}, nil
}
func (s *slowEnrichStore) GetApplyPreferences(context.Context, string) (ApplyPreferences, error) {
	return ApplyPreferences{}, nil
}
func (s *slowEnrichStore) UpsertApplyPreferences(_ context.Context, _ string, in ApplyPreferences) (ApplyPreferences, error) {
	return in, nil
}

func TestF060ResumeEnrichmentCoalescesAndSerializesPerProfile(t *testing.T) {
	store := &slowEnrichStore{
		fakeFeatureStore: &fakeFeatureStore{},
		startedCh:        make(chan struct{}, 1),
		releaseCh:        make(chan struct{}),
	}
	h := newTestHandler(store, fakeAuthAllowing(testProfileID), nil, &recordingProfiles{profile: proProfile()}, nil, nil)
	pid := "66666666-6666-4666-8666-666666666666"

	h.EnrichFromResumeMappingDetached(context.Background(), pid, "r1", json.RawMessage(`{"contact":{"name":"First Stale"}}`))
	<-store.startedCh
	// Rapidly supersede twice while the first pass is running.
	h.EnrichFromResumeMappingDetached(context.Background(), pid, "r2", json.RawMessage(`{"contact":{"name":"Middle Dropped"}}`))
	h.EnrichFromResumeMappingDetached(context.Background(), pid, "r3", json.RawMessage(`{"contact":{"name":"Final Winner"}}`))

	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		store.mu.Lock()
		done := len(store.seenNames) > 0 && store.seenNames[len(store.seenNames)-1] == "Final Winner"
		store.mu.Unlock()
		if done {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	close(store.releaseCh)

	store.mu.Lock()
	defer store.mu.Unlock()
	if store.maxInFlight > 1 {
		t.Fatalf("concurrent per-profile enrichment executions = %d, want 1", store.maxInFlight)
	}
	if len(store.seenNames) != 1 || store.seenNames[0] != "Final Winner" {
		t.Fatalf("expected only Final Winner persisted after superseding stale runs, got %v", store.seenNames)
	}
}

func TestF060AutoTailorSlotDeduplicatesPerApplication(t *testing.T) {
	rel1, ok1 := claimAutoTailorLetterSlot("app-dedup-1")
	if !ok1 || rel1 == nil {
		t.Fatal("first claim should succeed")
	}
	if _, ok2 := claimAutoTailorLetterSlot("app-dedup-1"); ok2 {
		t.Fatal("duplicate claim for same application must be rejected")
	}
	rel1()
	rel3, ok3 := claimAutoTailorLetterSlot("app-dedup-1")
	if !ok3 || rel3 == nil {
		t.Fatal("claim after release should succeed")
	}
	rel3()
}

// --- F061: queueMax passed into ReserveAIApplyRun ---

type queueMaxSpyStore struct {
	*commercialTestStore
	capturedQueueMax int
	reserveErr       error
}

func (s *queueMaxSpyStore) LoadAIApplyPacing(context.Context) (AIApplyPacingConfig, error) {
	cfg := defaultAIApplyPacing()
	manual := cfg.Modes["manual"]
	manual.QueueMax = 7
	cfg.Modes["manual"] = manual
	return cfg, nil
}
func (s *queueMaxSpyStore) ClaimPacedAIApplyRun(context.Context, string, string, time.Duration, int, *aiApplyClaimPacing) (*AIApplyRun, *AIApplyHold, error) {
	return nil, nil, nil
}
func (s *queueMaxSpyStore) StrikeAIApplySite(context.Context, string, string, AIApplySitePolicy) (time.Time, error) {
	return time.Time{}, nil
}
func (s *queueMaxSpyStore) RequeueBlockedAIApplyRun(context.Context, string, string, string, AIApplyHold) (*AIApplyRun, error) {
	return nil, nil
}
func (s *queueMaxSpyStore) EaseAIApplySite(context.Context, string) error { return nil }
func (s *queueMaxSpyStore) AIApplyUsageSummary(context.Context, string) (aiApplyUsage, error) {
	return aiApplyUsage{}, nil
}

func (s *queueMaxSpyStore) ReserveAIApplyRun(_ context.Context, in AIApplyRunInput, _, queueMax int) (AIApplyRun, bool, error) {
	s.capturedQueueMax = queueMax
	if s.reserveErr != nil {
		return AIApplyRun{}, false, s.reserveErr
	}
	return AIApplyRun{ID: "run-1", ApplicationID: in.ApplicationID, Status: aiRunQueued, Channel: in.Channel}, true, nil
}

func TestF061QueueAIApplyPassesQueueMaxToAtomicReservation(t *testing.T) {
	app := &Application{
		ID: "77777777-7777-4777-8777-777777777777", Status: "saved",
		JobTitle: "Staff Go Engineer", JobCompany: "Acme",
		SourceURL: "https://boards.greenhouse.io/acme/jobs/1", KitReady: true,
	}
	store := &queueMaxSpyStore{
		commercialTestStore: &commercialTestStore{
			fakeFeatureStore: &fakeFeatureStore{appByID: app},
			applicantProfile: &ApplicantProfile{FullName: "Ada", Email: "ada@example.com"},
		},
		reserveErr: errAIApplyQueueFull,
	}
	p := &profile.Profile{ID: testProfileID, Email: "ada@example.com", IsAdmin: true}
	h := newTestHandler(store, fakeAuth{p: p}, nil, nil, nil, nil)
	_, _, skip, err := h.queueAIApplyForApplication(context.Background(), store, p, app.ID, "manual", nil)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if store.capturedQueueMax != 7 {
		t.Fatalf("captured queueMax = %d, want 7", store.capturedQueueMax)
	}
	if skip == nil || skip.Reason != aiApplyQueueFullMessage {
		t.Fatalf("expected queue full skip %q, got %+v", aiApplyQueueFullMessage, skip)
	}
}

// --- F062: Autopilot persisted pause & finished-entry eviction ---

type persistedAutopilotTestStore struct {
	*autopilotPrefsStore
	run        AutopilotRun
	startCalls int
	endCalls   int
}

func (s *persistedAutopilotTestStore) StartAutopilotRun(context.Context, string) error {
	s.startCalls++
	return nil
}
func (s *persistedAutopilotTestStore) FinishAutopilotRun(context.Context, string, error) error {
	s.endCalls++
	return nil
}
func (s *persistedAutopilotTestStore) SetAutopilotRunPaused(_ context.Context, _ string, paused bool) error {
	if paused {
		s.run.State = "paused"
	} else {
		s.run.State = "idle"
	}
	return nil
}
func (s *persistedAutopilotTestStore) GetAutopilotRun(context.Context, string) (AutopilotRun, error) {
	return s.run, nil
}

func TestF062AutopilotConsultsPersistedPauseAndReturnsPersistedRun(t *testing.T) {
	const pid = "88888888-8888-4888-8888-888888888881"
	store := &persistedAutopilotTestStore{
		autopilotPrefsStore: &autopilotPrefsStore{prefs: ApplyPreferences{AutopilotEnabled: true}},
		run:                 AutopilotRun{State: "paused", Runs: 4, IntervalSec: 900},
	}
	h := &Handler{repo: store, auth: fakeAuthAllowing(pid)}

	// The saved paused state stops the batch.
	runAutopilotBatch(context.Background(), h, []string{pid})
	if store.startCalls != 0 {
		t.Fatalf("paused persisted profile ran %d times, want 0", store.startCalls)
	}

	// handleAutopilotPause returns persisted run snapshot (Runs: 4, State: paused).
	recPause := httptest.NewRecorder()
	h.handleAutopilotPause(recPause, httptest.NewRequest(http.MethodPost, "/api/jobs/autopilot/pause", nil))
	if recPause.Code != http.StatusOK {
		t.Fatalf("pause status %d: %s", recPause.Code, recPause.Body.String())
	}
	var pauseBody struct {
		Run AutopilotRun `json:"run"`
	}
	if err := json.Unmarshal(recPause.Body.Bytes(), &pauseBody); err != nil {
		t.Fatalf("decode pause: %v", err)
	}
	if pauseBody.Run.State != "paused" || pauseBody.Run.Runs != 4 {
		t.Fatalf("pause did not return persisted run: %+v", pauseBody.Run)
	}
}

// --- F068 (Jobs): Batch-insert withdrawal stage events ---

type batchWithdrawStore struct {
	*fakeFeatureStore
	withdrawnIDs     []string
	batchCalls       int
	batchIDs         []string
	singleToStatuses []string
}

func (s *batchWithdrawStore) AcceptOffer(context.Context, string, string, time.Time, *string, bool) (offerAcceptance, error) {
	return offerAcceptance{PreviousStatus: "offer", Withdrawn: map[string][]string{"applied": s.withdrawnIDs}}, nil
}
func (s *batchWithdrawStore) CancelOpenAIApplyRunsExcept(context.Context, string, string, string) (int, error) {
	return 0, nil
}
func (s *batchWithdrawStore) ListResumeApplicationStats(context.Context, string) ([]ResumeApplicationStat, error) {
	return nil, nil
}
func (s *batchWithdrawStore) InsertApplicationEventsBatch(_ context.Context, ids []string, _, _, _, _, _ string) error {
	s.batchCalls++
	s.batchIDs = append([]string(nil), ids...)
	return nil
}
func (s *batchWithdrawStore) InsertApplicationEvent(_ context.Context, _, _, _, _, toStatus, _ string, _ *time.Time) (ApplicationEventDTO, error) {
	s.singleToStatuses = append(s.singleToStatuses, toStatus)
	return ApplicationEventDTO{}, nil
}

func TestF068AcceptOfferBatchInsertsWithdrawalEvents(t *testing.T) {
	const appID = "99999999-9999-4999-8999-999999999991"
	store := &batchWithdrawStore{
		fakeFeatureStore: &fakeFeatureStore{
			appByID: &Application{ID: appID, Status: "offer", JobCompany: "LinearBits"},
		},
		withdrawnIDs: []string{
			"99999999-9999-4999-8999-999999999992",
			"99999999-9999-4999-8999-999999999993",
			"99999999-9999-4999-8999-999999999994",
		},
	}
	mux := muxFor(store, proProfile())
	rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/applications/"+appID+"/accept-offer", `{"withdrawOtherOpen":true,"pauseAiApply":false}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("accept-offer status %d: %s", rec.Code, rec.Body.String())
	}
	if store.batchCalls != 1 || len(store.batchIDs) != 3 {
		t.Fatalf("expected 1 batch insert of 3 ids, got batchCalls=%d ids=%v", store.batchCalls, store.batchIDs)
	}
	for _, st := range store.singleToStatuses {
		if st == "withdrawn" {
			t.Fatalf("expected 0 per-row withdrawal inserts, got singleToStatuses=%v", store.singleToStatuses)
		}
	}
}

// --- F071: Extension contacts company & q filters + pickOption word boundaries ---

func TestF071ExtensionListContactsAppliesCompanyAndQueryFiltersAndCap(t *testing.T) {
	const extToken = "ljx_contacts_filter"
	contacts := make([]Contact, 0, 60)
	contacts = append(contacts,
		Contact{ID: "c-1", FullName: "Alice Recruiter", CompanyName: "Stripe", Role: "Recruiter", Email: "alice@stripe.com"},
		Contact{ID: "c-2", FullName: "Bob Manager", CompanyName: "Linear", Role: "Engineering Manager", Email: "bob@linear.app"},
	)
	for i := 0; i < 55; i++ {
		contacts = append(contacts, Contact{ID: "bulk", FullName: "Bulk Contact", CompanyName: "BulkCo"})
	}
	store := &extensionCompanionTestStore{
		extensionTestStore: extensionTestStore{authTokenHash: extensionTokenHash(extToken)},
		contacts:           contacts,
	}
	mux := extensionTestMux(store)

	get := func(path string) []Contact {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.Header.Set("Authorization", "Bearer "+extToken)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s = %d: %s", path, rec.Code, rec.Body.String())
		}
		var out struct {
			Contacts []Contact `json:"contacts"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("decode: %v", err)
		}
		return out.Contacts
	}

	if got := get("/api/extension/v1/contacts?company=stripe"); len(got) != 1 || got[0].ID != "c-1" {
		t.Fatalf("company filter = %+v, want only c-1", got)
	}
	if got := get("/api/extension/v1/contacts?q=manager"); len(got) != 1 || got[0].ID != "c-2" {
		t.Fatalf("q filter = %+v, want only c-2", got)
	}
	if got := get("/api/extension/v1/contacts"); len(got) != 50 {
		t.Fatalf("unfiltered extension contacts len = %d, want cap 50", len(got))
	}
}

func TestF071PickOptionWordBoundariesAndAmbiguity(t *testing.T) {
	if got := pickOption("no", []string{"Not applicable", "Yes"}); got != "" {
		t.Fatalf(`pickOption("no", ["Not applicable", "Yes"]) = %q, want ""`, got)
	}
	if got := pickOption("no", []string{"Not authorized", "None", "Yes"}); got != "" {
		t.Fatalf(`pickOption("no", ["Not authorized", "None", "Yes"]) = %q, want ""`, got)
	}
	if got := pickOption("no", []string{"No, I will not require sponsorship", "No, I am not authorized"}); got != "" {
		t.Fatalf("ambiguous multi-option prefix match must return empty, got %q", got)
	}
	if got := pickOption("no", []string{"No, I will not require sponsorship", "Yes, I will require sponsorship"}); got != "No, I will not require sponsorship" {
		t.Fatalf("unambiguous word-boundary match = %q", got)
	}
	if got := pickOption("No, thank you", []string{"No, I decline", "Not applicable"}); got != "No, I decline" {
		t.Fatalf("leading-word match = %q, want %q", got, "No, I decline")
	}
}

// --- F072: buildRunnerPacket uses metadata-only resume lookup (no DOCX render) ---

type metaOnlyResumeSpy struct {
	metaCalls   atomic.Int32
	renderCalls atomic.Int32
}

func (s *metaOnlyResumeSpy) ResumeMappingForOwner(context.Context, string, string) (json.RawMessage, bool, error) {
	return nil, false, nil
}
func (s *metaOnlyResumeSpy) ResumeMappingForVariant(context.Context, string, string) (json.RawMessage, bool, error) {
	return nil, false, nil
}
func (s *metaOnlyResumeSpy) ResumeVariantOwnedBy(context.Context, string, string) (bool, error) {
	return true, nil
}
func (s *metaOnlyResumeSpy) LatestResumeIDForOwner(context.Context, string) (string, bool, error) {
	return "r-1", true, nil
}
func (s *metaOnlyResumeSpy) ResumeFileForOwner(context.Context, string, string) (string, string, []byte, bool, error) {
	s.renderCalls.Add(1)
	return "", "", nil, false, nil
}
func (s *metaOnlyResumeSpy) ResumeFileForVariant(context.Context, string, string) (string, string, []byte, bool, error) {
	s.renderCalls.Add(1)
	return "", "", nil, false, nil
}
func (s *metaOnlyResumeSpy) ResumeDocumentForVariant(context.Context, string, string, string) (string, string, []byte, bool, error) {
	s.renderCalls.Add(1)
	return "", "", nil, false, nil
}
func (s *metaOnlyResumeSpy) ResumeDocumentForOwner(context.Context, string, string, string) (string, string, []byte, bool, error) {
	s.renderCalls.Add(1)
	return "", "", nil, false, nil
}
func (s *metaOnlyResumeSpy) ResumeDocumentMetaForOwner(context.Context, string, string, string) (string, string, bool, error) {
	s.metaCalls.Add(1)
	return "Ada_Resume.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", true, nil
}
func (s *metaOnlyResumeSpy) ResumeDocumentMetaForVariant(context.Context, string, string, string) (string, string, bool, error) {
	s.metaCalls.Add(1)
	return "Ada_Tailored.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", true, nil
}

func TestF072ResolveResumeAttachmentMetaSkipsBinaryRender(t *testing.T) {
	spy := &metaOnlyResumeSpy{}
	h := newTestHandler(&fakeFeatureStore{}, fakeAuthAllowing(testProfileID), spy, nil, nil, nil)
	rid := "r-1"
	vid := "v-1"

	name, ct, ok := h.resolveResumeAttachmentMeta(context.Background(), testProfileID, &Application{ID: "a1", ResumeID: &rid})
	if !ok || name != "Ada_Resume.docx" || !strings.Contains(ct, "wordprocessingml") {
		t.Fatalf("meta for resume = (%q, %q, %v)", name, ct, ok)
	}
	vname, _, vok := h.resolveResumeAttachmentMeta(context.Background(), testProfileID, &Application{ID: "a2", ResumeVariantID: &vid})
	if !vok || vname != "Ada_Tailored.docx" {
		t.Fatalf("meta for variant = (%q, %v)", vname, vok)
	}
	if spy.metaCalls.Load() != 2 || spy.renderCalls.Load() != 0 {
		t.Fatalf("metaCalls=%d renderCalls=%d, want 2 and 0", spy.metaCalls.Load(), spy.renderCalls.Load())
	}
}

// --- F091 (be): safeApplyURL SSRF & scheme hardening ---

func TestF091SafeApplyURLBlocksNonHTTPSAndPrivateHosts(t *testing.T) {
	blocked := []string{
		"http://boards.greenhouse.io/acme/jobs/1",
		"javascript:alert(1)",
		"file:///etc/passwd",
		"https://user:pass@boards.greenhouse.io/acme/jobs/1",
		"https://localhost/apply",
		"https://sub.localhost/apply",
		"https://printer.local/apply",
		"https://metadata.google.internal/computeMetadata/v1/",
		"https://127.0.0.1/apply",
		"https://[::1]/apply",
		"https://10.0.0.1/apply",
		"https://172.16.0.1/apply",
		"https://192.168.1.1/apply",
		"https://169.254.169.254/latest/meta-data/",
		"https://[::ffff:169.254.169.254]/latest/meta-data/",
		"https://198.18.0.1/apply",
		"https://127.1/apply",
		"https://0177.0.0.1/apply",
		"https://intranet/apply",
	}
	for _, raw := range blocked {
		if got := safeApplyURL(raw); got != "" {
			t.Errorf("safeApplyURL(%q) = %q, want empty", raw, got)
		}
	}
	allowed := []string{
		"https://boards.greenhouse.io/acme/jobs/123",
		"https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/1",
		"https://jobs.acme.co.uk/careers/42",
	}
	for _, raw := range allowed {
		if got := safeApplyURL(raw); got == "" {
			t.Errorf("safeApplyURL(%q) rejected valid public HTTPS URL", raw)
		}
	}
}

// --- F098 (be): Verification email correlation ---

func TestF098ExtractVerificationForRunCorrelatesDomainAndBlocksHijack(t *testing.T) {
	workdayRun := &AIApplyRun{
		ApplyURL:    "https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite/job/1",
		SiteKey:     "workday:nvidia.wd5.myworkdayjobs.com",
		ATSProvider: "workday",
	}
	// Legitimate Workday email matches ATS mail domain.
	legit := inboundApplyMail{
		From:           "Workday <noreply@myworkday.com>",
		Subject:        "Your verification code",
		BodyText:       "Use 482913 or https://nvidia.wd5.myworkdayjobs.com/verify?token=ok",
		SenderVerified: true,
	}
	code, link := extractVerificationForRun(legit, workdayRun)
	if code != "482913" || link != "https://nvidia.wd5.myworkdayjobs.com/verify?token=ok" {
		t.Fatalf("legit workday mail = (%q, %q)", code, link)
	}

	// Attacker email from unrelated domain is completely ignored.
	attacker := inboundApplyMail{
		From:     "noreply@evil-phish.example",
		Subject:  "Verify your Workday account",
		BodyText: "Code 999999 or click https://evil-phish.example/verify?token=pwn",
	}
	if ac, al := extractVerificationForRun(attacker, workdayRun); ac != "" || al != "" {
		t.Fatalf("attacker email must be ignored, got (%q, %q)", ac, al)
	}

	// Email from allowed domain containing a phishing link to an unrelated domain strips the link.
	mixedLink := inboundApplyMail{
		From:           "noreply@myworkday.com",
		Subject:        "Confirm your account",
		BodyText:       "Click https://evil-phish.example/verify?token=pwn",
		SenderVerified: true,
	}
	if _, ml := extractVerificationForRun(mixedLink, workdayRun); ml != "" {
		t.Fatalf("unrelated link must not be returned, got %q", ml)
	}
}

// --- F099 (be): Interrupted runner finish after submit converts to needs_user/uncertain-submit ---

type finishRunSpyStore struct {
	*commercialTestStore
	run            *AIApplyRun
	finishedStatus string
	finishedReason string
}

func (s *finishRunSpyStore) GetAIApplyRun(context.Context, string, string) (*AIApplyRun, error) {
	return s.run, nil
}
func (s *finishRunSpyStore) FinishAIApplyRun(_ context.Context, _, _, status, reason, _ string, _ bool, _ []string, _ string) (*AIApplyRun, error) {
	s.finishedStatus = status
	s.finishedReason = reason
	cp := *s.run
	cp.Status = status
	cp.Reason = reason
	return &cp, nil
}
func (s *finishRunSpyStore) CreateNotification(context.Context, string, string, string, string, *string, *string) (Notification, error) {
	return Notification{}, nil
}

func TestF099InterruptedFinishAfterSubmitConvertsToUncertainSubmit(t *testing.T) {
	const (
		extToken = "ljx_finish_interrupted"
		runID    = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1"
	)
	future := time.Now().Add(5 * time.Minute)
	store := &finishRunSpyStore{
		commercialTestStore: &commercialTestStore{
			fakeFeatureStore: &fakeFeatureStore{},
			extTokenHash:     extensionTokenHash(extToken),
		},
		run: &AIApplyRun{
			ID:             runID,
			Status:         aiRunRunning,
			runnerID:       "runner-1",
			LeaseExpiresAt: &future,
			JobTitle:       "Staff Engineer",
			JobCompany:     "Acme",
			Steps: []AIApplyStep{
				{Step: "fill"},
				{Step: "submit"},
			},
		},
	}
	h := newTestHandler(store, fakeAuthAllowing(testProfileID), nil, &recordingProfiles{profile: proProfile()}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/ai-apply/runs/"+runID+"/finish",
		strings.NewReader(`{"runnerId":"runner-1","outcome":"failed","reason":"interrupted"}`))
	req.Header.Set("Authorization", "Bearer "+extToken)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("finish status %d: %s", rec.Code, rec.Body.String())
	}
	if store.finishedStatus != aiRunNeedsUser || store.finishedReason != "uncertain-submit" {
		t.Fatalf("got (%q, %q), want (needs_user, uncertain-submit)", store.finishedStatus, store.finishedReason)
	}

	// If a retry occurred AFTER the earlier submit, an interruption stays failed.
	store.run.Steps = []AIApplyStep{{Step: "submit"}, {Step: "retry"}, {Step: "fill"}}
	req2 := httptest.NewRequest(http.MethodPost, "/api/extension/v1/ai-apply/runs/"+runID+"/finish",
		strings.NewReader(`{"runnerId":"runner-1","outcome":"failed","reason":"interrupted"}`))
	req2.Header.Set("Authorization", "Bearer "+extToken)
	rec2 := httptest.NewRecorder()
	mux.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("finish after retry status %d: %s", rec2.Code, rec2.Body.String())
	}
	if store.finishedStatus != aiRunFailed || store.finishedReason != "interrupted" {
		t.Fatalf("after retry got (%q, %q), want (failed, interrupted)", store.finishedStatus, store.finishedReason)
	}
}
