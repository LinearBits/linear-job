package jobs

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	sharedcrypto "github.com/LinearBits/linear-bits/shared/crypto"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

type portalMailTestStore struct {
	*e2ePipelineStore
	threads         []EmailThread
	threadOwners    map[string]string
	messages        map[string][]EmailMessage
	lastFilter      MailThreadFilter
	markedReadID    string
	scopes          []string
	getAppErr       error
	listAccountsHit int
}

func newPortalMailTestStore(profileID, token string, scopes []string) *portalMailTestStore {
	base := newE2EPipelineStore(profileID, token)
	return &portalMailTestStore{
		e2ePipelineStore: base,
		threadOwners:     map[string]string{},
		messages:         map[string][]EmailMessage{},
		scopes:           scopes,
	}
}

func (s *portalMailTestStore) GetApplication(ctx context.Context, id, profileID string) (*Application, error) {
	if s.getAppErr != nil {
		return nil, s.getAppErr
	}
	return s.e2ePipelineStore.GetApplication(ctx, id, profileID)
}

func (s *portalMailTestStore) ListSiteAccounts(ctx context.Context, profileID string) ([]SiteAccount, error) {
	s.listAccountsHit++
	return s.e2ePipelineStore.ListSiteAccounts(ctx, profileID)
}

func (s *portalMailTestStore) AuthenticateExtensionToken(_ context.Context, hash string) (string, []string, bool, error) {
	if hash != s.authTokenHash {
		return "", nil, false, nil
	}
	return s.profileID, s.scopes, true, nil
}

func (s *portalMailTestStore) ListEmailThreads(_ context.Context, profileID string, filter MailThreadFilter, _, _ int32) ([]EmailThread, int, error) {
	s.lastFilter = filter
	var out []EmailThread
	for _, t := range s.threads {
		if owner, ok := s.threadOwners[t.ID]; ok && owner != profileID {
			continue
		}
		if filter.ApplicationID != "" && t.ApplicationID != filter.ApplicationID {
			continue
		}
		if filter.UnreadOnly && t.UnreadCount == 0 {
			continue
		}
		if filter.Q != "" && !strings.Contains(strings.ToLower(t.Subject+" "+t.Counterpart), strings.ToLower(filter.Q)) {
			continue
		}
		out = append(out, t)
	}
	return out, len(out), nil
}

func (s *portalMailTestStore) GetEmailThread(_ context.Context, id, profileID string) (*EmailThread, error) {
	for i := range s.threads {
		if s.threads[i].ID == id {
			if owner, ok := s.threadOwners[id]; ok && owner != profileID {
				return nil, nil
			}
			cp := s.threads[i]
			return &cp, nil
		}
	}
	return nil, nil
}

func (s *portalMailTestStore) ListEmailMessages(_ context.Context, threadID, profileID string) ([]EmailMessage, error) {
	if owner, ok := s.threadOwners[threadID]; ok && owner != profileID {
		return nil, nil
	}
	return s.messages[threadID], nil
}

func (s *portalMailTestStore) MarkEmailThreadRead(_ context.Context, threadID, profileID string) (int, error) {
	for i := range s.threads {
		if s.threads[i].ID == threadID {
			if owner, ok := s.threadOwners[threadID]; ok && owner != profileID {
				return 0, nil
			}
			s.markedReadID = threadID
			s.threads[i].UnreadCount = 0
			return 1, nil
		}
	}
	return 0, nil
}

func (s *portalMailTestStore) CountEmailUnread(_ context.Context, profileID string) (int, error) {
	n := 0
	for _, t := range s.threads {
		if owner, ok := s.threadOwners[t.ID]; ok && owner != profileID {
			continue
		}
		n += t.UnreadCount
	}
	return n, nil
}

func setTestSecretsKey(t *testing.T) {
	t.Helper()
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		t.Fatal(err)
	}
	t.Setenv("SECRETS_ENCRYPTION_KEY", base64.StdEncoding.EncodeToString(key))
}

func TestPortalIdentityUngatedForSignedInMember(t *testing.T) {
	setTestSecretsKey(t)
	profileID := "11111111-1111-4111-8111-111111111111"
	token := "ljx_portal_test_token"
	store := newPortalMailTestStore(profileID, token, baseExtensionScopes)
	user := &profile.Profile{ID: profileID, Email: "jordan@example.com", DisplayName: "Jordan Rivera", PlanID: "free"}
	h := newTestHandler(store, fakeAuth{p: user}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	req := httptest.NewRequest(http.MethodGet, "/api/jobs/portal-identity", nil)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/jobs/portal-identity = %d: %s", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Errorf("Cache-Control = %q; want no-store", got)
	}
	var payload struct {
		Identity aiApplyIdentity `json:"identity"`
		Accounts []SiteAccount   `json:"accounts"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if payload.Identity.Email != "jordan.rivera@careers.linearbits.com" {
		t.Errorf("identity.email = %q", payload.Identity.Email)
	}
	if !payload.Identity.SecretsReady {
		t.Errorf("expected secretsReady=true")
	}
}

func TestExtensionPortalCredentialsAndAccounts(t *testing.T) {
	setTestSecretsKey(t)
	profileID := "11111111-1111-4111-8111-111111111111"
	token := "ljx_portal_ext_token"
	store := newPortalMailTestStore(profileID, token, baseExtensionScopes)
	// Save a strong shared portal password first.
	sharedPW := "Cobalt+Lantern+Harbor9"
	enc, err := sharedcrypto.EncryptSecretScoped(sharedPW, AIApplySitePasswordScope(profileID))
	if err != nil {
		t.Fatal(err)
	}
	store.credRec = AIApplyCredentialsRecord{Username: "jordan.r", PasswordEnc: enc}

	h := NewHandler(store, nil, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	extReq := func(method, target, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, target, bytes.NewBufferString(body))
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec
	}

	// 1. Save a new portal login using the shared password.
	saveRec := extReq(http.MethodPost, "/api/extension/v1/accounts", `{
		"loginUrl": "https://acme.wd5.myworkdayjobs.com/en-US/careers?ref=123",
		"siteLabel": "Acme (Workday)",
		"username": "jordan.rivera@careers.linearbits.com",
		"useSharedPassword": true
	}`)
	if saveRec.Code != http.StatusCreated {
		t.Fatalf("POST /accounts = %d: %s", saveRec.Code, saveRec.Body.String())
	}
	if strings.Contains(saveRec.Body.String(), sharedPW) {
		t.Fatalf("POST /accounts leaked password in response")
	}
	var saveResp struct {
		Account SiteAccount `json:"account"`
	}
	if err := json.Unmarshal(saveRec.Body.Bytes(), &saveResp); err != nil {
		t.Fatal(err)
	}
	if saveResp.Account.LoginEmail != "jordan.rivera@careers.linearbits.com" {
		t.Errorf("loginEmail = %q; want apply alias", saveResp.Account.LoginEmail)
	}
	if strings.Contains(saveResp.Account.LoginURL, "ref=123") {
		t.Errorf("loginUrl should strip query string, got %q", saveResp.Account.LoginURL)
	}

	// 2. GET /credentials matches the active Workday tab and never returns password or personal email.
	credRec := extReq(http.MethodGet, "/api/extension/v1/credentials?url=https://acme.wd5.myworkdayjobs.com/en-US/careers/job/1&ats=workday&company=Acme", "")
	if credRec.Code != http.StatusOK {
		t.Fatalf("GET /credentials = %d: %s", credRec.Code, credRec.Body.String())
	}
	body := credRec.Body.String()
	if strings.Contains(body, sharedPW) || strings.Contains(body, "jordan@example.com") {
		t.Fatalf("GET /credentials leaked secret or personal email: %s", body)
	}
	if got := credRec.Header().Get("Cache-Control"); got != "no-store" {
		t.Errorf("Cache-Control = %q; want no-store", got)
	}
	var credResp struct {
		Identity      aiApplyIdentity `json:"identity"`
		PortalAccount *SiteAccount    `json:"portalAccount"`
		AccountsCount int             `json:"accountsCount"`
	}
	if err := json.Unmarshal(credRec.Body.Bytes(), &credResp); err != nil {
		t.Fatal(err)
	}
	if credResp.PortalAccount == nil || credResp.PortalAccount.ID != saveResp.Account.ID {
		t.Fatalf("expected matched portal account, got %+v", credResp.PortalAccount)
	}
	if credResp.AccountsCount != 1 {
		t.Errorf("accountsCount = %d; want 1", credResp.AccountsCount)
	}

	// 3. Explicit reveal returns the encrypted shared and site account passwords.
	revealShared := extReq(http.MethodPost, "/api/extension/v1/credentials/reveal", `{"target":"shared"}`)
	if revealShared.Code != http.StatusOK || !strings.Contains(revealShared.Body.String(), sharedPW) {
		t.Fatalf("reveal shared = %d: %s", revealShared.Code, revealShared.Body.String())
	}
	revealAcct := extReq(http.MethodPost, "/api/extension/v1/credentials/reveal", `{"target":"account","accountId":"`+saveResp.Account.ID+`"}`)
	if revealAcct.Code != http.StatusOK || !strings.Contains(revealAcct.Body.String(), sharedPW) {
		t.Fatalf("reveal account = %d: %s", revealAcct.Code, revealAcct.Body.String())
	}

	// 4. Token missing vault:read is denied 403 insufficient_scope.
	noVaultToken := "ljx_no_vault_token"
	store.authTokenHash = extensionTokenHash(noVaultToken)
	store.scopes = []string{scopeApplicationsRead}
	deniedReq := httptest.NewRequest(http.MethodGet, "/api/extension/v1/credentials", nil)
	deniedReq.Header.Set("Authorization", "Bearer "+noVaultToken)
	deniedRec := httptest.NewRecorder()
	mux.ServeHTTP(deniedRec, deniedReq)
	if deniedRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 without vault:read, got %d", deniedRec.Code)
	}
}

func TestExtensionInboxThreadsStripsHTMLAndMarksRead(t *testing.T) {
	profileID := "11111111-1111-4111-8111-111111111111"
	appID := "22222222-2222-4222-8222-222222222222"
	threadID := "33333333-3333-4333-8333-333333333333"
	otherThreadID := "44444444-4444-4444-8444-444444444444"
	token := "ljx_mail_ext_token"
	store := newPortalMailTestStore(profileID, token, baseExtensionScopes)
	now := time.Now().UTC()
	store.threads = []EmailThread{
		{ID: threadID, ApplicationID: appID, Subject: "Interview invite at Acme", Counterpart: "recruiter@acme.com", UnreadCount: 1, LastMessageAt: now, Label: "interview"},
		{ID: otherThreadID, Subject: "General newsletter", Counterpart: "news@other.com", UnreadCount: 0, LastMessageAt: now.Add(-time.Hour)},
	}
	store.messages[threadID] = []EmailMessage{
		{ID: 1, ThreadID: threadID, Direction: "inbound", FromAddress: "recruiter@acme.com", Subject: "Interview invite at Acme", BodyText: "Can we chat Tuesday?", BodyHTML: "<script>alert(1)</script><p>Can we chat Tuesday?</p>", ReceivedAt: now},
	}

	h := NewHandler(store, nil, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	extReq := func(method, target string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, target, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec
	}

	listRec := extReq(http.MethodGet, "/api/extension/v1/inbox/threads?application="+appID)
	if listRec.Code != http.StatusOK {
		t.Fatalf("GET /inbox/threads = %d: %s", listRec.Code, listRec.Body.String())
	}
	var listResp struct {
		Address     string        `json:"address"`
		UnreadCount int           `json:"unreadCount"`
		Total       int           `json:"total"`
		Threads     []EmailThread `json:"threads"`
	}
	if err := json.Unmarshal(listRec.Body.Bytes(), &listResp); err != nil {
		t.Fatal(err)
	}
	if listResp.Total != 1 || len(listResp.Threads) != 1 || listResp.Threads[0].ID != threadID {
		t.Fatalf("unexpected filtered threads: %+v", listResp)
	}
	if listResp.UnreadCount != 1 {
		t.Errorf("unreadCount = %d; want 1", listResp.UnreadCount)
	}

	detailRec := extReq(http.MethodGet, "/api/extension/v1/inbox/threads/"+threadID)
	if detailRec.Code != http.StatusOK {
		t.Fatalf("GET /inbox/threads/{id} = %d: %s", detailRec.Code, detailRec.Body.String())
	}
	if strings.Contains(detailRec.Body.String(), "<script>") {
		t.Fatalf("expected bodyHtml cleared on extension thread detail: %s", detailRec.Body.String())
	}

	readRec := extReq(http.MethodPost, "/api/extension/v1/inbox/threads/"+threadID+"/read")
	if readRec.Code != http.StatusOK {
		t.Fatalf("POST /inbox/threads/{id}/read = %d: %s", readRec.Code, readRec.Body.String())
	}
	if store.markedReadID != threadID {
		t.Errorf("markedReadID = %q; want %q", store.markedReadID, threadID)
	}
}

func TestUseSharedPasswordRejectsWeakAndApplicationPortalExposesWeakFlag(t *testing.T) {
	setTestSecretsKey(t)
	profileID := "11111111-1111-4111-8111-111111111111"
	token := "ljx_weak_pw_token"
	store := newPortalMailTestStore(profileID, token, baseExtensionScopes)
	// Store a short weak shared password.
	enc, err := sharedcrypto.EncryptSecretScoped("shortpw", AIApplySitePasswordScope(profileID))
	if err != nil {
		t.Fatal(err)
	}
	store.credRec = AIApplyCredentialsRecord{Username: "jordan.r", PasswordEnc: enc}

	user := &profile.Profile{ID: profileID, Email: "jordan@example.com", DisplayName: "Jordan Rivera", PlanID: "free"}
	h := newTestHandler(store, fakeAuth{p: user}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	// Extension POST /accounts with useSharedPassword must reject weak shared password.
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/accounts", bytes.NewBufferString(`{
		"loginUrl": "https://acme.wd5.myworkdayjobs.com/login",
		"username": "jordan.rivera@careers.linearbits.com",
		"useSharedPassword": true
	}`))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for weak shared password, got %d: %s", rec.Code, rec.Body.String())
	}

	// GET /api/jobs/applications/{id}/portal must surface sharedPasswordWeak=true.
	appID := "55555555-5555-4555-8555-555555555555"
	store.apps[appID] = &Application{ID: appID, JobCompany: "Acme", SourceURL: "https://acme.wd5.myworkdayjobs.com/en-US/careers/job/1"}
	portalReq := httptest.NewRequest(http.MethodGet, "/api/jobs/applications/"+appID+"/portal", nil)
	portalRec := httptest.NewRecorder()
	mux.ServeHTTP(portalRec, portalReq)
	if portalRec.Code != http.StatusOK {
		t.Fatalf("GET /portal = %d: %s", portalRec.Code, portalRec.Body.String())
	}
	var portalResp struct {
		DefaultCredentials struct {
			HasCustomPassword  bool `json:"hasCustomPassword"`
			SharedPasswordWeak bool `json:"sharedPasswordWeak"`
		} `json:"defaultCredentials"`
	}
	if err := json.Unmarshal(portalRec.Body.Bytes(), &portalResp); err != nil {
		t.Fatal(err)
	}
	if !portalResp.DefaultCredentials.HasCustomPassword || !portalResp.DefaultCredentials.SharedPasswordWeak {
		t.Fatalf("expected hasCustomPassword=true and sharedPasswordWeak=true, got %+v", portalResp.DefaultCredentials)
	}
}

type unauthPortalAuth struct{ fakeAuth }

func (unauthPortalAuth) ProfileFromRequest(context.Context, *http.Request) (*profile.Profile, int, string) {
	return nil, http.StatusUnauthorized, "unauthorized"
}

func TestPortalIdentityAuthAndImpersonation(t *testing.T) {
	setTestSecretsKey(t)
	profileID := "11111111-1111-4111-8111-111111111111"
	store := newPortalMailTestStore(profileID, "ljx_auth_check", baseExtensionScopes)

	// Unauthenticated -> 401.
	hAnon := newTestHandler(store, unauthPortalAuth{}, nil, nil, nil, nil)
	muxAnon := http.NewServeMux()
	hAnon.Register(muxAnon)
	rec := httptest.NewRecorder()
	muxAnon.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/jobs/portal-identity", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated GET /portal-identity = %d; want 401", rec.Code)
	}

	// Impersonating -> 403.
	user := &profile.Profile{ID: profileID, Email: "jordan@example.com", DisplayName: "Jordan Rivera", PlanID: "free"}
	hImp := newTestHandler(store, impersonatingConnectionAuth{fakeAuth{p: user}}, nil, nil, nil, nil)
	muxImp := http.NewServeMux()
	hImp.Register(muxImp)
	rec = httptest.NewRecorder()
	muxImp.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/jobs/portal-identity", nil))
	if rec.Code != http.StatusForbidden {
		t.Fatalf("impersonating GET /portal-identity = %d; want 403", rec.Code)
	}
}

func TestExtensionRevealAndAccountsValidationAndRateLimit(t *testing.T) {
	setTestSecretsKey(t)
	profileID := "99999999-9999-4999-8999-999999999999"
	token := "ljx_reveal_accounts_test"
	store := newPortalMailTestStore(profileID, token, baseExtensionScopes)
	h := NewHandler(store, nil, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	extReq := func(method, target, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, target, bytes.NewBufferString(body))
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec
	}

	// POST /accounts validation cases.
	for _, tc := range []struct {
		name string
		body string
		code int
	}{
		{"reserved shared-default", `{"siteKey":"shared-default","username":"ada","password":"strongpassword1"}`, http.StatusBadRequest},
		{"missing siteKey and loginUrl", `{"username":"ada","password":"strongpassword1"}`, http.StatusBadRequest},
		{"siteKey with leading slash", `{"siteKey":"/bad","username":"ada","password":"strongpassword1"}`, http.StatusBadRequest},
		{"siteKey with whitespace", `{"siteKey":"bad key","username":"ada","password":"strongpassword1"}`, http.StatusBadRequest},
		{"siteKey with control char", `{"siteKey":"bad\u0007key","username":"ada","password":"strongpassword1"}`, http.StatusBadRequest},
		{"useSharedPassword with none configured", `{"loginUrl":"https://acme.wd5.myworkdayjobs.com/login","username":"ada","useSharedPassword":true}`, http.StatusBadRequest},
		{"multibyte short password (<6 runes, >6 bytes)", `{"loginUrl":"https://acme.wd5.myworkdayjobs.com/login","username":"ada","password":"€€€"}`, http.StatusBadRequest},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := extReq(http.MethodPost, "/api/extension/v1/accounts", tc.body)
			if rec.Code != tc.code {
				t.Fatalf("%s: got %d (%s), want %d", tc.name, rec.Code, rec.Body.String(), tc.code)
			}
		})
	}

	// POST /accounts without applications:write -> 403.
	store.scopes = []string{scopeApplicationsRead, scopeVaultRead}
	if rec := extReq(http.MethodPost, "/api/extension/v1/accounts", `{"loginUrl":"https://acme.wd5.myworkdayjobs.com/login","username":"ada","password":"strongpassword1"}`); rec.Code != http.StatusForbidden {
		t.Fatalf("POST /accounts without applications:write = %d; want 403", rec.Code)
	}

	// POST /accounts with useSharedPassword but without vault:read -> 403 insufficient_scope vault:read.
	store.scopes = []string{scopeApplicationsRead, scopeApplicationsWrite}
	rec := extReq(http.MethodPost, "/api/extension/v1/accounts", `{"loginUrl":"https://acme.wd5.myworkdayjobs.com/login","username":"ada","useSharedPassword":true}`)
	if body, refused := decodeInsufficientScope(rec); !refused || body.Fields.Scope != scopeVaultRead {
		t.Fatalf("useSharedPassword without vault:read = %d %s; want 403 vault:read", rec.Code, rec.Body.String())
	}

	// credentials/reveal without vault:read -> 403.
	store.scopes = []string{scopeApplicationsRead, scopeApplicationsWrite}
	rec = extReq(http.MethodPost, "/api/extension/v1/credentials/reveal", `{"target":"shared"}`)
	if body, refused := decodeInsufficientScope(rec); !refused || body.Fields.Scope != scopeVaultRead {
		t.Fatalf("reveal without vault:read = %d %s; want 403 vault:read", rec.Code, rec.Body.String())
	}

	// Restore scopes and store a shared password.
	store.scopes = baseExtensionScopes
	sharedPW := "Cobalt+Lantern+Harbor9"
	enc, err := sharedcrypto.EncryptSecretScoped(sharedPW, AIApplySitePasswordScope(profileID))
	if err != nil {
		t.Fatal(err)
	}
	store.credRec = AIApplyCredentialsRecord{Username: "ada.l", PasswordEnc: enc}

	// Invalid target, invalid accountId, and missing account must return 400/404
	// BEFORE consuming the rate limit budget.
	if r := extReq(http.MethodPost, "/api/extension/v1/credentials/reveal", `{"target":"bogus"}`); r.Code != http.StatusBadRequest {
		t.Fatalf("invalid target = %d; want 400", r.Code)
	}
	if r := extReq(http.MethodPost, "/api/extension/v1/credentials/reveal", `{"target":"account","accountId":"not-a-uuid"}`); r.Code != http.StatusBadRequest {
		t.Fatalf("invalid accountId = %d; want 400", r.Code)
	}
	if r := extReq(http.MethodPost, "/api/extension/v1/credentials/reveal", `{"target":"account","accountId":"77777777-7777-4777-8777-777777777777"}`); r.Code != http.StatusNotFound {
		t.Fatalf("missing account = %d; want 404", r.Code)
	}

	// All aiApplyRevealLimit valid reveals succeed; the next returns 429.
	for i := range aiApplyRevealLimit {
		r := extReq(http.MethodPost, "/api/extension/v1/credentials/reveal", `{"target":"shared"}`)
		if r.Code != http.StatusOK {
			t.Fatalf("valid reveal %d/%d = %d: %s", i+1, aiApplyRevealLimit, r.Code, r.Body.String())
		}
	}
	if r := extReq(http.MethodPost, "/api/extension/v1/credentials/reveal", `{"target":"shared"}`); r.Code != http.StatusTooManyRequests {
		t.Fatalf("reveal past limit = %d; want 429", r.Code)
	}
}

func TestExtensionCredentialsErrorsAndSingleCompanyList(t *testing.T) {
	setTestSecretsKey(t)
	profileID := "12121212-1212-4121-8121-121212121212"
	token := "ljx_creds_hardening"
	store := newPortalMailTestStore(profileID, token, baseExtensionScopes)
	accountList := []SiteAccount{
		{ID: "a3", SiteKey: "generic:myacme.example", SiteLabel: "MyAcme"},
		{ID: "a1", SiteKey: "workday:acme-cloud.wd5.myworkdayjobs.com", SiteLabel: "Acme Cloud (Workday)"},
		{ID: "a2", SiteKey: "greenhouse:boards.greenhouse.io/acme", SiteLabel: "Acme (Greenhouse)"},
	}
	for _, acct := range accountList {
		store.siteAccounts[acct.SiteKey] = acct
	}

	// Short needle (< 3 chars) must not match.
	if got := matchSiteAccountByCompany(accountList, "AI"); got != nil {
		t.Fatalf("short needle matched %+v", got)
	}
	// Exact normalized key (after stripping trailing " (Workday)") beats word-boundary and substring matches.
	if got := matchSiteAccountByCompany(accountList, "Acme Cloud"); got == nil || got.ID != "a1" {
		t.Fatalf("expected exact match a1, got %+v", got)
	}
	if got := matchSiteAccountByCompany(accountList, "Acme"); got == nil || got.ID != "a2" {
		t.Fatalf("expected exact match a2, got %+v", got)
	}
	// Word-boundary match beats substring fallback.
	if got := matchSiteAccountByCompany(accountList[:2], "Acme"); got == nil || got.ID != "a1" {
		t.Fatalf("expected word-boundary match a1, got %+v", got)
	}

	h := NewHandler(store, nil, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	// Company fallback should invoke ListSiteAccounts only once.
	store.listAccountsHit = 0
	req := httptest.NewRequest(http.MethodGet, "/api/extension/v1/credentials?company=Acme", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /credentials = %d: %s", rec.Code, rec.Body.String())
	}
	if store.listAccountsHit != 1 {
		t.Fatalf("ListSiteAccounts called %d times; want 1", store.listAccountsHit)
	}

	// GetApplication DB error must return 500 instead of swallowing.
	store.getAppErr = errors.New("db down")
	req = httptest.NewRequest(http.MethodGet, "/api/extension/v1/credentials?applicationId=55555555-5555-4555-8555-555555555555", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("GetApplication DB error = %d; want 500", rec.Code)
	}
}

func TestExtensionInboxThreadsScopesValidationAndIsolation(t *testing.T) {
	profileA := "11111111-1111-4111-8111-111111111111"
	profileB := "22222222-2222-4222-8222-222222222222"
	threadA := "33333333-3333-4333-8333-333333333333"
	token := "ljx_mail_scopes_test"
	store := newPortalMailTestStore(profileA, token, baseExtensionScopes)
	store.threads = []EmailThread{
		{ID: threadA, Subject: "Private thread", Counterpart: "hr@acme.com", UnreadCount: 1, LastMessageAt: time.Now().UTC()},
	}
	store.threadOwners[threadA] = profileA
	h := NewHandler(store, nil, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	call := func(method, target string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, target, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec
	}

	// Missing mail:read -> 403 on list and detail.
	store.scopes = []string{scopeApplicationsRead, scopeApplicationsWrite}
	if r := call(http.MethodGet, "/api/extension/v1/inbox/threads"); r.Code != http.StatusForbidden {
		t.Fatalf("list without mail:read = %d; want 403", r.Code)
	}
	if r := call(http.MethodGet, "/api/extension/v1/inbox/threads/"+threadA); r.Code != http.StatusForbidden {
		t.Fatalf("detail without mail:read = %d; want 403", r.Code)
	}

	// Missing applications:write -> 403 on mark read.
	store.scopes = []string{scopeApplicationsRead, scopeMailRead}
	if r := call(http.MethodPost, "/api/extension/v1/inbox/threads/"+threadA+"/read"); r.Code != http.StatusForbidden {
		t.Fatalf("mark read without applications:write = %d; want 403", r.Code)
	}

	// Input validation with full base scopes.
	store.scopes = baseExtensionScopes
	if r := call(http.MethodGet, "/api/extension/v1/inbox/threads?folder=not-a-folder"); r.Code != http.StatusBadRequest {
		t.Fatalf("invalid folder = %d; want 400", r.Code)
	}
	if r := call(http.MethodGet, "/api/extension/v1/inbox/threads?application=not-a-uuid"); r.Code != http.StatusBadRequest {
		t.Fatalf("invalid application = %d; want 400", r.Code)
	}
	if r := call(http.MethodGet, "/api/extension/v1/inbox/threads/not-a-uuid"); r.Code != http.StatusBadRequest {
		t.Fatalf("invalid thread id = %d; want 400", r.Code)
	}
	if r := call(http.MethodGet, "/api/extension/v1/inbox/threads/44444444-4444-4444-8444-444444444444"); r.Code != http.StatusNotFound {
		t.Fatalf("missing thread = %d; want 404", r.Code)
	}

	// Cross-profile isolation: profileB cannot list, read, or mark profileA's thread.
	store.profileID = profileB
	listRec := call(http.MethodGet, "/api/extension/v1/inbox/threads")
	if listRec.Code != http.StatusOK || strings.Contains(listRec.Body.String(), threadA) {
		t.Fatalf("profileB list leaked profileA thread: %d %s", listRec.Code, listRec.Body.String())
	}
	if r := call(http.MethodGet, "/api/extension/v1/inbox/threads/"+threadA); r.Code != http.StatusNotFound {
		t.Fatalf("profileB detail leaked profileA thread: %d", r.Code)
	}
	if r := call(http.MethodPost, "/api/extension/v1/inbox/threads/"+threadA+"/read"); r.Code != http.StatusOK || store.markedReadID == threadA {
		t.Fatalf("profileB marked profileA thread read: code=%d marked=%q", r.Code, store.markedReadID)
	}

	// Rune-safe uppercase sanity check.
	if got := displaySkillName("über"); got != "Über" {
		t.Fatalf("displaySkillName(über) = %q; want Über", got)
	}
}
