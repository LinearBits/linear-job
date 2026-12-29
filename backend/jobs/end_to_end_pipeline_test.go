package jobs

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	sharedcrypto "github.com/LinearBits/linear-bits/shared/crypto"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

type e2ePipelineStore struct {
	*proGateStore
	profileID      string
	credRec        AIApplyCredentialsRecord
	siteAccounts   map[string]SiteAccount
	roles          []SearchRole
	apps           map[string]*Application
	captures       map[string]*ExtensionCaptureRecord
	runs           []AIApplyRun
	queuedCanceled int
	withdrawnIDs   []string
	resumeStats    []ResumeApplicationStat
	authTokenHash  string
}

func newE2EPipelineStore(profileID, token string) *e2ePipelineStore {
	return &e2ePipelineStore{
		proGateStore: &proGateStore{
			featureTestStore: &featureTestStore{},
			settings:         AIApplySettings{Enabled: true, Mode: "manual"},
			extensionUserID:  profileID,
		},
		profileID:     profileID,
		siteAccounts:  map[string]SiteAccount{},
		apps:          map[string]*Application{},
		captures:      map[string]*ExtensionCaptureRecord{},
		authTokenHash: extensionTokenHash(token),
	}
}

func (s *e2ePipelineStore) GetApplicantProfile(_ context.Context, profileID string) (*ApplicantProfile, error) {
	return &ApplicantProfile{
		ProfileID:         profileID,
		FullName:          "Jordan Rivera",
		Email:             "jordan@example.com",
		ApplyInboxAddress: "jordan.rivera@careers.linearbits.com",
		ApplyInboxEnabled: true,
	}, nil
}

func (s *e2ePipelineStore) EnableApplyInbox(ctx context.Context, profileID, _ string) (ApplicantProfile, error) {
	p, err := s.GetApplicantProfile(ctx, profileID)
	if err != nil || p == nil {
		return ApplicantProfile{}, err
	}
	return *p, nil
}

func (s *e2ePipelineStore) GetAIApplyCredentials(_ context.Context, _ string) (AIApplyCredentialsRecord, error) {
	return s.credRec, nil
}

func (s *e2ePipelineStore) UpsertAIApplyCredentials(_ context.Context, _ string, username *string, passwordEnc []byte, clearPassword bool) error {
	if username != nil {
		s.credRec.Username = *username
	}
	if clearPassword {
		s.credRec.PasswordEnc = nil
		s.credRec.PasswordSetAt = nil
	} else if len(passwordEnc) > 0 {
		s.credRec.PasswordEnc = append([]byte(nil), passwordEnc...)
		now := time.Now().UTC()
		s.credRec.PasswordSetAt = &now
	}
	return nil
}

func (s *e2ePipelineStore) CancelOpenAIApplyRuns(_ context.Context, _, _ string) (int, error) {
	count := 0
	for i := range s.runs {
		if slices.Contains([]string{aiRunQueued, aiRunRunning, aiRunNeedsUser}, s.runs[i].Status) {
			s.runs[i].Status = aiRunCanceled
			count++
		}
	}
	s.queuedCanceled += count
	return count, nil
}

func (s *e2ePipelineStore) ListSiteAccounts(_ context.Context, _ string) ([]SiteAccount, error) {
	out := make([]SiteAccount, 0, len(s.siteAccounts))
	for _, a := range s.siteAccounts {
		out = append(out, a)
	}
	return out, nil
}

func (s *e2ePipelineStore) GetSiteAccount(_ context.Context, _, id string) (*SiteAccount, error) {
	for _, a := range s.siteAccounts {
		if a.ID == id {
			cp := a
			return &cp, nil
		}
	}
	return nil, nil
}

func (s *e2ePipelineStore) GetSiteAccountByKey(_ context.Context, _, siteKey string) (*SiteAccount, error) {
	if a, ok := s.siteAccounts[siteKey]; ok {
		cp := a
		return &cp, nil
	}
	return nil, nil
}

func (s *e2ePipelineStore) UpsertSiteAccount(_ context.Context, _ string, in SiteAccountInput) (SiteAccount, error) {
	existing, exists := s.siteAccounts[in.SiteKey]
	id := existing.ID
	if id == "" {
		id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1"
	}
	pwEnc := existing.passwordEnc
	if len(in.PasswordEnc) > 0 {
		pwEnc = append([]byte(nil), in.PasswordEnc...)
	}
	now := time.Now().UTC()
	acct := SiteAccount{
		ID:          id,
		SiteKey:     in.SiteKey,
		SiteLabel:   firstNonBlank(in.SiteLabel, existing.SiteLabel),
		LoginURL:    firstNonBlank(in.LoginURL, existing.LoginURL),
		Username:    in.Username,
		LoginEmail:  firstNonBlank(in.LoginEmail, existing.LoginEmail),
		Status:      firstNonBlank(in.Status, "created"),
		CreatedBy:   firstNonBlank(in.CreatedBy, "ai"),
		passwordEnc: pwEnc,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	if exists {
		acct.CreatedAt = existing.CreatedAt
	}
	s.siteAccounts[in.SiteKey] = acct
	return acct, nil
}

func (s *e2ePipelineStore) DeleteSiteAccount(_ context.Context, _, id string) (bool, error) {
	for k, a := range s.siteAccounts {
		if a.ID == id {
			delete(s.siteAccounts, k)
			return true, nil
		}
	}
	return false, nil
}

func (s *e2ePipelineStore) EnsureDefaultSearchRole(_ context.Context, _ string) (SearchRole, error) {
	if len(s.roles) > 0 {
		return s.roles[0], nil
	}
	return SearchRole{ID: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1", Name: "Main search", IsDefault: true}, nil
}
func (s *e2ePipelineStore) ListSearchRoles(_ context.Context, _ string) ([]SearchRole, error) {
	return s.roles, nil
}
func (s *e2ePipelineStore) GetSearchRole(_ context.Context, _, roleID string) (*SearchRole, error) {
	for i := range s.roles {
		if s.roles[i].ID == roleID {
			return &s.roles[i], nil
		}
	}
	return nil, nil
}
func (s *e2ePipelineStore) CreateSearchRole(_ context.Context, _, name, resumeID string, targeting RoleTargeting) (SearchRole, error) {
	return SearchRole{ID: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb9", Name: name, ResumeID: resumeID, Targeting: targeting}, nil
}
func (s *e2ePipelineStore) UpdateSearchRole(_ context.Context, _, _ string, _, _ *string, _ *bool, _ *RoleTargeting) (*SearchRole, error) {
	return nil, nil
}
func (s *e2ePipelineStore) DeleteSearchRole(_ context.Context, _, _ string) (bool, error) {
	return false, nil
}
func (s *e2ePipelineStore) SetApplicationRole(_ context.Context, _, _, _ string) error {
	return nil
}

func (s *e2ePipelineStore) AuthenticateExtensionToken(_ context.Context, tokenHash string) (string, []string, bool, error) {
	if tokenHash == s.authTokenHash {
		return s.profileID, legacyExtensionScopes, true, nil
	}
	return "", nil, false, nil
}
func (s *e2ePipelineStore) FindExtensionCapture(_ context.Context, _ string, lookup ExtensionCaptureLookup) (*ExtensionCaptureRecord, error) {
	if rec, ok := s.captures[lookup.CanonicalURL]; ok {
		return rec, nil
	}
	return nil, nil
}
func (s *e2ePipelineStore) UpsertExtensionCapture(_ context.Context, _ string, in ExtensionCaptureInput) (ExtensionCaptureRecord, bool, error) {
	if rec, ok := s.captures[in.CanonicalURL]; ok {
		return *rec, false, nil
	}
	appID := "cccccccc-cccc-4ccc-8ccc-ccccccccccc1"
	app := &Application{
		ID:           appID,
		Status:       in.Status,
		SourceURL:    in.SourceURL,
		CanonicalURL: in.CanonicalURL,
		ATSProvider:  in.ATSProvider,
		JobTitle:     in.Title,
		JobCompany:   in.Company,
		Job: &JobSummary{
			ApplyURL: in.CanonicalURL,
		},
		CreatedAt: time.Now().UTC(),
		UpdatedAt: time.Now().UTC(),
	}
	s.apps[appID] = app
	rec := ExtensionCaptureRecord{
		ApplicationID: appID,
		CanonicalURL:  in.CanonicalURL,
		ATSProvider:   in.ATSProvider,
		MatchedBy:     "new",
	}
	s.captures[in.CanonicalURL] = &rec
	return rec, true, nil
}

func (s *e2ePipelineStore) GetApplication(_ context.Context, id, _ string) (*Application, error) {
	if app, ok := s.apps[id]; ok {
		cp := *app
		return &cp, nil
	}
	return nil, nil
}

func (s *e2ePipelineStore) UpdateApplication(_ context.Context, id, _ string, in ApplicationUpdate) (*Application, error) {
	app, ok := s.apps[id]
	if !ok {
		return nil, nil
	}
	if in.Status != nil {
		app.Status = *in.Status
	}
	if in.Notes != nil {
		app.Notes = *in.Notes
	}
	if in.SetResume {
		app.ResumeID = in.ResumeID
	}
	if in.SetResumeVariant {
		app.ResumeVariantID = in.ResumeVariantID
	}
	cp := *app
	return &cp, nil
}

func (s *e2ePipelineStore) GetCreditBalance(_ context.Context, _ string, initialGrant int) (int, error) {
	return max(initialGrant, 25), nil
}

func (s *e2ePipelineStore) GetOpenAIApplyRunForApplication(_ context.Context, _, appID string) (*AIApplyRun, error) {
	for i := range s.runs {
		if s.runs[i].ApplicationID == appID && (s.runs[i].Status == aiRunQueued || s.runs[i].Status == aiRunRunning || s.runs[i].Status == aiRunNeedsUser) {
			cp := s.runs[i]
			return &cp, nil
		}
	}
	return nil, nil
}

func (s *e2ePipelineStore) ReserveAIApplyRun(_ context.Context, in AIApplyRunInput, _, _ int) (AIApplyRun, bool, error) {
	run := AIApplyRun{
		ID:            "dddddddd-dddd-4ddd-8ddd-ddddddddddd1",
		ApplicationID: in.ApplicationID,
		Status:        aiRunQueued,
		ApplyURL:      in.ApplyURL,
		ATSProvider:   in.ATSProvider,
		SiteKey:       in.SiteKey,
		Origin:        in.Origin,
		Channel:       "browser",
	}
	s.runs = append(s.runs, run)
	return run, true, nil
}

func (s *e2ePipelineStore) AcceptOffer(_ context.Context, _, applicationID string, _ time.Time, notes *string, withdrawOthers bool) (offerAcceptance, error) {
	out := offerAcceptance{Withdrawn: map[string][]string{}}
	if app, ok := s.apps[applicationID]; ok {
		out.PreviousStatus = app.Status
		app.Status = "accepted"
		if notes != nil {
			app.Notes = *notes
		}
	}
	if !withdrawOthers {
		return out, nil
	}
	for id, app := range s.apps {
		if id == applicationID {
			continue
		}
		if app.Status == "saved" || app.Status == "applied" || app.Status == "interviewing" {
			out.Withdrawn[app.Status] = append(out.Withdrawn[app.Status], id)
			app.Status = "withdrawn"
			s.withdrawnIDs = append(s.withdrawnIDs, id)
		}
	}
	return out, nil
}

func (s *e2ePipelineStore) ListResumeApplicationStats(_ context.Context, _ string) ([]ResumeApplicationStat, error) {
	return s.resumeStats, nil
}

type multiResumeMock struct {
	catalog  json.RawMessage
	mappings map[string]json.RawMessage
}

func (m *multiResumeMock) ExtensionResumeCatalog(_ context.Context, _ string) (json.RawMessage, error) {
	return m.catalog, nil
}
func (m *multiResumeMock) ResumeVariantMappingForOwner(_ context.Context, _, _ string) (json.RawMessage, bool, error) {
	return nil, false, nil
}
func (m *multiResumeMock) ResumeMappingForOwner(_ context.Context, resumeID, _ string) (json.RawMessage, bool, error) {
	raw, ok := m.mappings[resumeID]
	return raw, ok, nil
}
func (m *multiResumeMock) ResumeMappingForVariant(_ context.Context, _, _ string) (json.RawMessage, bool, error) {
	return nil, false, nil
}
func (m *multiResumeMock) ResumeVariantOwnedBy(_ context.Context, _, _ string) (bool, error) {
	return false, nil
}
func (m *multiResumeMock) LatestResumeIDForOwner(_ context.Context, _ string) (string, bool, error) {
	for id := range m.mappings {
		return id, true, nil
	}
	return "", false, nil
}
func (m *multiResumeMock) ResumeFileForOwner(_ context.Context, _, _ string) (string, string, []byte, bool, error) {
	return "resume.pdf", "application/pdf", []byte("%PDF-1.4"), true, nil
}
func (m *multiResumeMock) ResumeFileForVariant(_ context.Context, _, _ string) (string, string, []byte, bool, error) {
	return "", "", nil, false, nil
}
func (m *multiResumeMock) ResumeDocumentForVariant(_ context.Context, _, _, _ string) (string, string, []byte, bool, error) {
	return "", "", nil, false, nil
}

func TestEndToEndPipelineUniqueSitePasswords(t *testing.T) {
	t.Setenv("SECRETS_ENCRYPTION_KEY", base64.StdEncoding.EncodeToString(make([]byte, 32)))

	p := &profile.Profile{
		ID:                 testProfileID,
		DisplayName:        "Jordan Rivera",
		Email:              "jordan@example.com",
		PlanID:             "pro",
		SubscriptionStatus: "active",
	}
	store := newE2EPipelineStore(p.ID, "ljx_e2e_test_token")
	h := newTestHandler(store, fakeAuth{p: p}, nil, personalAIStore{p: p}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	// 1. Configure shared username & password via PUT /api/jobs/ai-apply/credentials.
	req := httptest.NewRequest(http.MethodPut, "/api/jobs/ai-apply/credentials", strings.NewReader(`{"username":"jordan.senior.swe","password":"Example-Portal-Pass-1"}`))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("PUT credentials status=%d body=%s", rec.Code, rec.Body.String())
	}
	var credResp struct {
		Identity aiApplyIdentity `json:"identity"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &credResp); err != nil {
		t.Fatalf("decode credentials response: %v", err)
	}
	if credResp.Identity.Username != "jordan.senior.swe" || !credResp.Identity.HasCustomPassword {
		t.Fatalf("unexpected identity: %+v", credResp.Identity)
	}

	// 2. Reveal shared password returns the exact saved password.
	revReq := httptest.NewRequest(http.MethodGet, "/api/jobs/ai-apply/credentials/password", nil)
	revRec := httptest.NewRecorder()
	mux.ServeHTTP(revRec, revReq)
	if revRec.Code != http.StatusOK {
		t.Fatalf("GET credentials password status=%d body=%s", revRec.Code, revRec.Body.String())
	}
	var revResp struct {
		Password string `json:"password"`
	}
	_ = json.Unmarshal(revRec.Body.Bytes(), &revResp)
	if revResp.Password != "Example-Portal-Pass-1" {
		t.Fatalf("revealed password = %q, want Example-Portal-Pass-1", revResp.Password)
	}

	// 3. Each new portal receives its own password even when a legacy password exists.
	run := &AIApplyRun{
		ID:          "22222222-2222-4222-8222-222222222222",
		SiteKey:     "workday:stripe.wd5.myworkdayjobs.com",
		ATSProvider: "workday",
	}
	acct, err := h.runnerAccount(context.Background(), store, p.ID, run, "jordan.rivera@careers.linearbits.com", "jordan.senior.swe", "Stripe")
	if err != nil {
		t.Fatalf("runnerAccount error: %v", err)
	}
	if acct.Password == "" || acct.Password == "Example-Portal-Pass-1" || acct.PasswordRef == "" {
		t.Fatal("expected a fresh site password and reference")
	}
	if acct.SiteUsername != "jordan.senior.swe" {
		t.Fatalf("runner siteUsername = %q, want jordan.senior.swe", acct.SiteUsername)
	}
	other := *run
	other.SiteKey = "workday:other.wd5.myworkdayjobs.com"
	other.ID = "22222222-2222-4222-8222-222222222223"
	next, err := h.runnerAccount(context.Background(), store, p.ID, &other, acct.Email, acct.SiteUsername, "Other")
	if err != nil || next.Password == "" || next.Password == acct.Password {
		t.Fatal("expected a different password for the second site")
	}
	raw, err := base64.StdEncoding.DecodeString(acct.PasswordRef)
	if err != nil {
		t.Fatalf("decode passwordRef: %v", err)
	}
	decoded, err := sharedcrypto.DecryptSecretScoped(raw, aiApplySignupScope(p.ID, run.ID))
	if err != nil || decoded != acct.Password {
		t.Fatal("password reference did not resolve to the generated password")
	}

	// 4. Pre-save a per-site portal override via POST /api/jobs/ai-apply/accounts.
	addReq := httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/accounts", strings.NewReader(`{
		"loginUrl": "https://stripe.wd5.myworkdayjobs.com/en-US/Stripe",
		"siteLabel": "Stripe (Workday)",
		"username": "jordan.stripe",
		"password": "StripeOverride99!"
	}`))
	addRec := httptest.NewRecorder()
	mux.ServeHTTP(addRec, addReq)
	if addRec.Code != http.StatusCreated {
		t.Fatalf("POST accounts status=%d body=%s", addRec.Code, addRec.Body.String())
	}
	// Now runnerAccount for Stripe uses the per-site override instead of the shared default.
	overrideAcct, err := h.runnerAccount(context.Background(), store, p.ID, run, "jordan.rivera@careers.linearbits.com", "jordan.senior.swe", "Stripe")
	if err != nil {
		t.Fatalf("runnerAccount override error: %v", err)
	}
	if !overrideAcct.Exists || overrideAcct.Username != "jordan.stripe" || overrideAcct.Password != "StripeOverride99!" {
		t.Fatalf("expected override account, got %+v", overrideAcct)
	}
}

func TestEndToEndPipelineResumeRecommendImportAndOfferAccept(t *testing.T) {
	t.Setenv("SECRETS_ENCRYPTION_KEY", base64.StdEncoding.EncodeToString(make([]byte, 32)))

	const token = "ljx_e2e_import_token"
	p := &profile.Profile{
		ID:                 testProfileID,
		DisplayName:        "Jordan Rivera",
		Email:              "jordan@example.com",
		PlanID:             "pro",
		SubscriptionStatus: "active",
	}
	backendResumeID := "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1"
	frontendResumeID := "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2"

	store := newE2EPipelineStore(p.ID, token)
	store.roles = []SearchRole{
		{
			ID:        "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
			Name:      "Backend Systems SWE",
			ResumeID:  backendResumeID,
			Targeting: RoleTargeting{Titles: []string{"Senior Backend Engineer", "Distributed Systems Engineer"}},
		},
		{
			ID:        "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2",
			Name:      "Full-Stack Frontend SWE",
			ResumeID:  frontendResumeID,
			Targeting: RoleTargeting{Titles: []string{"Senior Frontend Engineer", "React Engineer"}},
		},
	}

	catalogJSON, _ := json.Marshal([]catalogResumeEntry{
		{ID: backendResumeID, Title: "Senior Backend Engineer (Go & Distributed)"},
		{ID: frontendResumeID, Title: "Senior Frontend Engineer (React & TypeScript)"},
	})
	resumes := &multiResumeMock{
		catalog: catalogJSON,
		mappings: map[string]json.RawMessage{
			backendResumeID:  json.RawMessage(`{"contact":{"headline":"Senior Backend Systems Engineer"},"skills":["Go","PostgreSQL","Kafka","Kubernetes","gRPC","Distributed Systems"],"experience":[{"title":"Senior Backend Engineer","bullets":["Built Go microservices and Kafka event pipelines on Kubernetes with PostgreSQL"]}]}`),
			frontendResumeID: json.RawMessage(`{"contact":{"headline":"Senior Frontend Engineer"},"skills":["React","TypeScript","Next.js","CSS","GraphQL","Tailwind"],"experience":[{"title":"Senior Frontend Engineer","bullets":["Built React and TypeScript design systems with GraphQL"]}]}`),
		},
	}

	h := newTestHandler(store, fakeAuth{p: p}, resumes, personalAIStore{p: p}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	// 1. Smart resume recommendation picks the Backend resume for a Go/Kafka job.
	recBody := `{"title":"Senior Backend Engineer","company":"Datadog","description":"Looking for a Senior Backend Engineer with strong Go, PostgreSQL, Kafka, and Kubernetes distributed systems experience."}`
	recReq := httptest.NewRequest(http.MethodPost, "/api/jobs/resumes/recommend", strings.NewReader(recBody))
	recRes := httptest.NewRecorder()
	mux.ServeHTTP(recRes, recReq)
	if recRes.Code != http.StatusOK {
		t.Fatalf("POST resumes/recommend status=%d body=%s", recRes.Code, recRes.Body.String())
	}
	var recOut ResumeRecommendResult
	if err := json.Unmarshal(recRes.Body.Bytes(), &recOut); err != nil {
		t.Fatalf("decode recommend: %v", err)
	}
	if recOut.RecommendedResumeID != backendResumeID {
		t.Fatalf("recommendedResumeId = %q, want backend resume %q (recs=%+v)", recOut.RecommendedResumeID, backendResumeID, recOut.Recommendations)
	}

	// 2. 1-click Extension Import & AI Apply imports an external Greenhouse job, auto-attaches Backend resume, and queues AI Apply.
	impPayload := `{
		"url": "https://boards.greenhouse.io/datadog/jobs/554433",
		"ats": "greenhouse",
		"externalJobId": "554433",
		"title": "Senior Backend Engineer",
		"company": "Datadog",
		"location": "Remote",
		"description": "Build Go distributed systems with Kafka, PostgreSQL, and Kubernetes."
	}`
	impReq := httptest.NewRequest(http.MethodPost, "/api/extension/v1/ai-apply/import-and-queue", bytes.NewBufferString(impPayload))
	impReq.Header.Set("Authorization", "Bearer "+token)
	impRes := httptest.NewRecorder()
	mux.ServeHTTP(impRes, impReq)
	if impRes.Code != http.StatusOK {
		t.Fatalf("POST import-and-queue status=%d body=%s", impRes.Code, impRes.Body.String())
	}
	var impOut struct {
		Queued         bool        `json:"queued"`
		ChosenResumeID string      `json:"chosenResumeId"`
		Application    Application `json:"application"`
		Run            AIApplyRun  `json:"run"`
	}
	if err := json.Unmarshal(impRes.Body.Bytes(), &impOut); err != nil {
		t.Fatalf("decode import-and-queue: %v", err)
	}
	if !impOut.Queued || impOut.ChosenResumeID != backendResumeID || impOut.Run.Status != aiRunQueued {
		t.Fatalf("unexpected import-and-queue result: %+v", impOut)
	}

	// 3. Application portal lookup returns the portal info + default credentials summary.
	portalReq := httptest.NewRequest(http.MethodGet, "/api/jobs/applications/"+impOut.Application.ID+"/portal", nil)
	portalRes := httptest.NewRecorder()
	mux.ServeHTTP(portalRes, portalReq)
	if portalRes.Code != http.StatusOK {
		t.Fatalf("GET portal status=%d body=%s", portalRes.Code, portalRes.Body.String())
	}
	if !strings.Contains(portalRes.Body.String(), "jordan.rivera@careers.linearbits.com") {
		t.Fatalf("expected apply inbox address in portal response: %s", portalRes.Body.String())
	}

	// 4. Add a second open application, then accept the Datadog offer -> pauses AI Apply, cancels queued runs, withdraws other open role.
	otherAppID := "cccccccc-cccc-4ccc-8ccc-ccccccccccc2"
	store.apps[otherAppID] = &Application{ID: otherAppID, Status: "applied", JobTitle: "Staff Engineer", JobCompany: "OtherCo"}
	acceptReq := httptest.NewRequest(http.MethodPost, "/api/jobs/applications/"+impOut.Application.ID+"/accept-offer", strings.NewReader(`{"pauseAIApply":true,"withdrawOtherOpen":true,"notes":"Accepted $240k base + equity!"}`))
	acceptRes := httptest.NewRecorder()
	mux.ServeHTTP(acceptRes, acceptReq)
	if acceptRes.Code != http.StatusOK {
		t.Fatalf("POST accept-offer status=%d body=%s", acceptRes.Code, acceptRes.Body.String())
	}
	var acceptOut struct {
		Application    Application `json:"application"`
		AIApplyPaused  bool        `json:"aiApplyPaused"`
		CanceledRuns   int         `json:"canceledRuns"`
		WithdrawnCount int         `json:"withdrawnCount"`
	}
	if err := json.Unmarshal(acceptRes.Body.Bytes(), &acceptOut); err != nil {
		t.Fatalf("decode accept-offer: %v", err)
	}
	if acceptOut.Application.Status != "accepted" || !acceptOut.AIApplyPaused || acceptOut.CanceledRuns != 1 || acceptOut.WithdrawnCount != 1 {
		t.Fatalf("unexpected accept-offer result: %+v", acceptOut)
	}
	if store.apps[otherAppID].Status != "withdrawn" {
		t.Fatalf("expected other open app to be withdrawn, got %q", store.apps[otherAppID].Status)
	}
}
