package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

type extensionQueryRowStub struct {
	query string
	args  []any
	scan  func(dest ...any) error
}

func (s *extensionQueryRowStub) QueryRow(_ context.Context, query string, args ...any) pgx.Row {
	s.query = query
	s.args = args
	return extensionRowStub{scan: s.scan}
}

type extensionRowStub struct {
	scan func(dest ...any) error
}

func (s extensionRowStub) Scan(dest ...any) error { return s.scan(dest...) }

type extensionTestStore struct {
	Store
	createdTokenHash string
	createdScopes    []string
	authTokenHash    string
	// authScopes are the stored scopes of the authenticated token; nil is the
	// legacy column default.
	authScopes       []string
	enableInboxCalls int
	applicantProfile ApplicantProfile
	lastLookup       ExtensionCaptureLookup
	lastCapture      ExtensionCaptureInput
	captureRecord    *ExtensionCaptureRecord
	application      *Application
}

func (s *extensionTestStore) EnableApplyInbox(context.Context, string, string) (ApplicantProfile, error) {
	s.enableInboxCalls++
	return s.applicantProfile, nil
}

func (s *extensionTestStore) GetApplicantProfile(context.Context, string) (*ApplicantProfile, error) {
	profile := s.applicantProfile
	return &profile, nil
}

func (s *extensionTestStore) UpsertApplicantProfile(_ context.Context, _ string, in ApplicantProfile) (ApplicantProfile, error) {
	s.applicantProfile = in
	return s.applicantProfile, nil
}

func (s *extensionTestStore) ListAnswers(context.Context, string) ([]Answer, error) {
	return []Answer{}, nil
}

func (s *extensionTestStore) GetApplyPreferences(context.Context, string) (ApplyPreferences, error) {
	return ApplyPreferences{MatchFloor: 65, DailyCap: 10}, nil
}

func (s *extensionTestStore) CountEmailUnread(context.Context, string) (int, error) {
	return 0, nil
}

func (s *extensionTestStore) ApplicationStats(context.Context, string) (ApplicationCounts, error) {
	return ApplicationCounts{}, nil
}

func (s *extensionTestStore) CreateExtensionDevice(_ context.Context, _ string, name, tokenHash, tokenPrefix string, scopes []string, expiresAt time.Time) (ExtensionDevice, error) {
	s.createdTokenHash = tokenHash
	s.createdScopes = scopes
	return ExtensionDevice{ID: "22222222-2222-2222-2222-222222222222", Name: name, TokenPrefix: tokenPrefix, Scopes: scopes, ExpiresAt: expiresAt, CreatedAt: time.Now().UTC()}, nil
}

func (s *extensionTestStore) ListExtensionDevices(context.Context, string) ([]ExtensionDevice, error) {
	return []ExtensionDevice{}, nil
}

func (s *extensionTestStore) RevokeExtensionDevice(context.Context, string, string) (bool, error) {
	return true, nil
}

func (s *extensionTestStore) AuthenticateExtensionToken(_ context.Context, tokenHash string) (string, []string, bool, error) {
	if tokenHash != s.authTokenHash {
		return "", nil, false, nil
	}
	if s.authScopes == nil {
		return proProfile().ID, legacyExtensionScopes, true, nil
	}
	return proProfile().ID, s.authScopes, true, nil
}

func (s *extensionTestStore) FindExtensionCapture(_ context.Context, _ string, lookup ExtensionCaptureLookup) (*ExtensionCaptureRecord, error) {
	s.lastLookup = lookup
	return s.captureRecord, nil
}

func (s *extensionTestStore) UpsertExtensionCapture(_ context.Context, _ string, input ExtensionCaptureInput) (ExtensionCaptureRecord, bool, error) {
	s.lastCapture = input
	return ExtensionCaptureRecord{
		ApplicationID: "33333333-3333-3333-3333-333333333333",
		SourceURL:     input.SourceURL,
		CanonicalURL:  input.CanonicalURL,
		ATSProvider:   input.ATSProvider,
		ExternalJobID: input.ExternalJobID,
		MatchedBy:     "new",
	}, true, nil
}

func (s *extensionTestStore) GetApplication(context.Context, string, string) (*Application, error) {
	return s.application, nil
}

func extensionTestMux(store Store) *http.ServeMux {
	handler := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	handler.Register(mux)
	return mux
}

func TestCanonicalizeExtensionURL(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name string
		raw  string
		want string
	}{
		{
			name: "normalizes host port fragment and tracking",
			raw:  "HTTPS://Jobs.Example.COM:443/roles/123/?utm_source=mail&b=2&a=1#apply",
			want: "https://jobs.example.com/roles/123?a=1&b=2",
		},
		{
			name: "keeps meaningful query values",
			raw:  "https://boards.example.com/job?id=42&team=platform",
			want: "https://boards.example.com/job?id=42&team=platform",
		},
		{
			name: "removes secrets and keeps ambiguous identifiers",
			raw:  "https://jobs.example.com/job?ref=role-42&invite_token=secret&email=person%40example.com",
			want: "https://jobs.example.com/job?ref=role-42",
		},
		{
			name: "keeps greenhouse public job token",
			raw:  "https://boards.greenhouse.io/embed/job_app?for=acme&token=12345&utm_source=mail",
			want: "https://boards.greenhouse.io/embed/job_app?for=acme&token=12345",
		},
		{
			name: "removes non-job greenhouse token",
			raw:  "https://boards.greenhouse.io/acme/jobs/12345?token=secret",
			want: "https://boards.greenhouse.io/acme/jobs/12345",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			got, err := canonicalizeExtensionURL(tt.raw)
			if err != nil {
				t.Fatalf("canonicalizeExtensionURL: %v", err)
			}
			if got != tt.want {
				t.Fatalf("got %q, want %q", got, tt.want)
			}
		})
	}
}

func TestExtensionATSTenantScopesSharedProviders(t *testing.T) {
	t.Parallel()
	if got := extensionATSTenant("https://jobs.lever.co/acme/role-42", "lever"); got != "jobs.lever.co/acme" {
		t.Fatalf("lever tenant = %q", got)
	}
	if got := extensionATSTenant("https://acme.wd1.myworkdayjobs.com/External/job/42", "workday"); got != "acme.wd1.myworkdayjobs.com" {
		t.Fatalf("workday tenant = %q", got)
	}
	if got := extensionATSTenant("https://boards.greenhouse.io/embed/job_app?for=acme&token=42", "greenhouse"); got != "boards.greenhouse.io/acme" {
		t.Fatalf("greenhouse tenant = %q", got)
	}
	if got := extensionATSTenant("https://jobs.example.com/role/42", "generic"); got != "" {
		t.Fatalf("generic tenant = %q", got)
	}
}

func TestCanonicalizeExtensionURLRejectsUnsafeSchemes(t *testing.T) {
	t.Parallel()
	if _, err := canonicalizeExtensionURL("javascript:alert(1)"); err == nil {
		t.Fatal("expected unsafe scheme to be rejected")
	}
}

func TestExtensionTokenHashIsStableAndDoesNotExposeToken(t *testing.T) {
	t.Parallel()
	token := "ljx_example-secret"
	first := extensionTokenHash(token)
	second := extensionTokenHash(token)
	if first != second || len(first) != 64 || first == token {
		t.Fatalf("unexpected token hash %q", first)
	}
}

func TestExtensionTokenCreationPersistsOnlyAHash(t *testing.T) {
	t.Parallel()
	store := &extensionTestStore{}
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/tokens", strings.NewReader(`{"name":"Work browser"}`))
	res := httptest.NewRecorder()
	extensionTestMux(store).ServeHTTP(res, req)
	if res.Code != http.StatusCreated {
		t.Fatalf("status = %d, want %d: %s", res.Code, http.StatusCreated, res.Body.String())
	}
	if res.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("cache control = %q", res.Header().Get("Cache-Control"))
	}
	var body struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if !strings.HasPrefix(body.Token, "ljx_") {
		t.Fatalf("unexpected token prefix: %q", body.Token)
	}
	if store.createdTokenHash != extensionTokenHash(body.Token) || store.createdTokenHash == body.Token {
		t.Fatal("repository did not receive a one-way token hash")
	}
}

func TestExtensionBootstrapIdentifiesAccountBeforeVaultSetup(t *testing.T) {
	const token = "ljx_bootstrap-empty-vault"
	store := &extensionTestStore{authTokenHash: extensionTokenHash(token)}
	req := httptest.NewRequest(http.MethodGet, "/api/extension/v1/bootstrap", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	res := httptest.NewRecorder()
	extensionTestMux(store).ServeHTTP(res, req)
	var body struct {
		Profile ApplicantProfile `json:"profile"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if res.Code != http.StatusOK || body.Profile.ProfileID != proProfile().ID {
		t.Fatalf("bootstrap must identify the authenticated account before vault setup (status %d)", res.Code)
	}
}

func TestExtensionBootstrapUsesApplicationAlias(t *testing.T) {
	t.Parallel()
	const token = "ljx_bootstrap-token"
	store := &extensionTestStore{
		authTokenHash: extensionTokenHash(token),
		applicantProfile: ApplicantProfile{
			ProfileID:         proProfile().ID,
			Email:             "personal@example.com",
			ApplyInboxAddress: "u_candidate@careers.example.com",
			ApplyInboxEnabled: true,
		},
	}
	req := httptest.NewRequest(http.MethodGet, "/api/extension/v1/bootstrap", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	res := httptest.NewRecorder()
	extensionTestMux(store).ServeHTTP(res, req)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	var body struct {
		Profile ApplicantProfile `json:"profile"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.Profile.Email != store.applicantProfile.ApplyInboxAddress {
		t.Fatalf("bootstrap email = %q", body.Profile.Email)
	}
	if store.applicantProfile.Email != "personal@example.com" {
		t.Fatalf("stored personal email changed to %q", store.applicantProfile.Email)
	}
	if store.enableInboxCalls != 1 {
		t.Fatalf("provision calls = %d", store.enableInboxCalls)
	}
}

func TestExtensionBootstrapFallsBackToProfileEmailWithoutApplyInbox(t *testing.T) {
	t.Parallel()
	const token = "ljx_bootstrap-fallback-token"
	store := &extensionTestStore{
		authTokenHash: extensionTokenHash(token),
		applicantProfile: ApplicantProfile{
			ProfileID: proProfile().ID,
			Email:     "personal@example.com",
		},
	}
	req := httptest.NewRequest(http.MethodGet, "/api/extension/v1/bootstrap", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	res := httptest.NewRecorder()
	extensionTestMux(store).ServeHTTP(res, req)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	var body struct {
		Profile ApplicantProfile `json:"profile"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.Profile.Email != "personal@example.com" {
		t.Fatalf("bootstrap email = %q, want saved profile email when apply inbox is unset", body.Profile.Email)
	}
}

func TestExtensionTokenListIsNotCacheable(t *testing.T) {
	t.Parallel()
	store := &extensionTestStore{}
	res := httptest.NewRecorder()
	extensionTestMux(store).ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/extension/v1/tokens", nil))
	if res.Code != http.StatusOK || res.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("status = %d, cache control = %q", res.Code, res.Header().Get("Cache-Control"))
	}
}

func TestExtensionCaptureRequiresBearerAndCanonicalizesURL(t *testing.T) {
	t.Parallel()
	const token = "ljx_test-token"
	store := &extensionTestStore{
		authTokenHash: extensionTokenHash(token),
		application: &Application{
			ID:         "33333333-3333-3333-3333-333333333333",
			Status:     "applied",
			JobTitle:   "Platform Engineer",
			JobCompany: "Acme",
		},
	}
	payload := []byte(`{
		"clientEventId":"event-1",
		"url":"https://JOBS.example.com/roles/42/?ref=role-42&invite_token=secret&utm_source=email#apply",
		"ats":"greenhouse",
		"externalJobId":"42",
		"title":"Platform Engineer",
		"company":"Acme",
		"status":"applied",
		"detection":{"kind":"success-page","confidence":0.98}
	}`)

	unauthorized := httptest.NewRecorder()
	extensionTestMux(store).ServeHTTP(unauthorized, httptest.NewRequest(http.MethodPut, "/api/extension/v1/applications/by-url", bytes.NewReader(payload)))
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized status = %d, want %d", unauthorized.Code, http.StatusUnauthorized)
	}

	req := httptest.NewRequest(http.MethodPut, "/api/extension/v1/applications/by-url", bytes.NewReader(payload))
	req.Header.Set("Authorization", "Bearer "+token)
	res := httptest.NewRecorder()
	extensionTestMux(store).ServeHTTP(res, req)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d: %s", res.Code, http.StatusOK, res.Body.String())
	}
	if store.lastCapture.CanonicalURL != "https://jobs.example.com/roles/42?ref=role-42" {
		t.Fatalf("canonical URL = %q", store.lastCapture.CanonicalURL)
	}
	if store.lastCapture.SourceURL != store.lastCapture.CanonicalURL {
		t.Fatalf("source URL was not sanitized: %q", store.lastCapture.SourceURL)
	}
	if store.lastCapture.Status != "applied" || store.lastCapture.ATSProvider != "greenhouse" {
		t.Fatalf("capture = %+v", store.lastCapture)
	}
}

func TestExtensionStatusUsesSanitizedBodyIdentity(t *testing.T) {
	t.Parallel()
	const token = "ljx_status-token"
	store := &extensionTestStore{authTokenHash: extensionTokenHash(token)}
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/applications/status", strings.NewReader(`{
		"url":"https://jobs.example.com/role?ref=role-42&invite_token=secret",
		"ats":"unknown",
		"externalJobId":"42"
	}`))
	req.Header.Set("Authorization", "Bearer "+token)
	res := httptest.NewRecorder()
	extensionTestMux(store).ServeHTTP(res, req)

	if res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	if res.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("cache control = %q", res.Header().Get("Cache-Control"))
	}
	if store.lastLookup.CanonicalURL != "https://jobs.example.com/role?ref=role-42" {
		t.Fatalf("lookup URL = %q", store.lastLookup.CanonicalURL)
	}
	if store.lastLookup.ExternalJobID != "" || store.lastLookup.ATSTenant != "" {
		t.Fatalf("generic external identity was not disabled: %+v", store.lastLookup)
	}
}

func TestExtensionStatusRejectsOverlongExternalIdentity(t *testing.T) {
	t.Parallel()
	const token = "ljx_status-limit-token"
	store := &extensionTestStore{authTokenHash: extensionTokenHash(token)}
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/applications/status", strings.NewReader(`{
		"url":"https://jobs.lever.co/acme/role",
		"ats":"lever",
		"externalJobId":"`+strings.Repeat("j", maxShortFieldLen+1)+`"
	}`))
	req.Header.Set("Authorization", "Bearer "+token)
	res := httptest.NewRecorder()
	extensionTestMux(store).ServeHTTP(res, req)
	if res.Code != http.StatusBadRequest {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
}

func TestExtensionStatusHandlesConcurrentApplicationDelete(t *testing.T) {
	t.Parallel()
	const token = "ljx_deleted-token"
	store := &extensionTestStore{
		authTokenHash: extensionTokenHash(token),
		captureRecord: &ExtensionCaptureRecord{ApplicationID: "33333333-3333-3333-3333-333333333333"},
	}
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/applications/status", strings.NewReader(`{"url":"https://jobs.example.com/role"}`))
	req.Header.Set("Authorization", "Bearer "+token)
	res := httptest.NewRecorder()
	extensionTestMux(store).ServeHTTP(res, req)

	if res.Code != http.StatusOK || !strings.Contains(res.Body.String(), `"status":"untracked"`) {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
}

func TestExtensionMinimalCapturePreservesExistingRichFields(t *testing.T) {
	t.Parallel()
	const token = "ljx_minimal-token"
	store := &extensionTestStore{
		authTokenHash: extensionTokenHash(token),
		application: &Application{
			ID:         "33333333-3333-3333-3333-333333333333",
			Status:     "applied",
			JobTitle:   "Platform Engineer",
			JobCompany: "Acme",
		},
	}
	req := httptest.NewRequest(http.MethodPut, "/api/extension/v1/applications/by-url", strings.NewReader(`{
		"clientEventId":"event-minimal",
		"url":"https://jobs.example.com/roles/42",
		"status":"applied",
		"detection":{"evidence":"success-page-after-submit"}
	}`))
	req.Header.Set("Authorization", "Bearer "+token)
	res := httptest.NewRecorder()
	extensionTestMux(store).ServeHTTP(res, req)

	if res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	if store.lastCapture.Title != "" || store.lastCapture.Company != "" || string(store.lastCapture.CapturePayload) != "{}" {
		t.Fatalf("minimal capture introduced destructive defaults: %+v", store.lastCapture)
	}
}

func TestExtensionCaptureRejectsOverlongIdentityFields(t *testing.T) {
	t.Parallel()
	const token = "ljx_limits-token"
	store := &extensionTestStore{authTokenHash: extensionTokenHash(token)}
	tests := []string{
		`{"url":"https://jobs.example.com/` + strings.Repeat("a", maxExtensionURLLength) + `"}`,
		`{"url":"https://jobs.example.com/role","clientEventId":"` + strings.Repeat("e", 121) + `"}`,
		`{"url":"https://jobs.example.com/role","ats":"lever","externalJobId":"` + strings.Repeat("j", maxShortFieldLen+1) + `"}`,
	}
	for _, payload := range tests {
		req := httptest.NewRequest(http.MethodPut, "/api/extension/v1/applications/by-url", strings.NewReader(payload))
		req.Header.Set("Authorization", "Bearer "+token)
		res := httptest.NewRecorder()
		extensionTestMux(store).ServeHTTP(res, req)
		if res.Code != http.StatusBadRequest {
			t.Fatalf("status = %d for payload length %d: %s", res.Code, len(payload), res.Body.String())
		}
	}
}

func TestExtensionCaptureRejectsNonObjectDetection(t *testing.T) {
	t.Parallel()
	const token = "ljx_detection-token"
	store := &extensionTestStore{authTokenHash: extensionTokenHash(token)}
	for _, detection := range []string{`null`, `[]`, `"success"`} {
		req := httptest.NewRequest(http.MethodPut, "/api/extension/v1/applications/by-url", strings.NewReader(`{"url":"https://jobs.example.com/role","detection":`+detection+`}`))
		req.Header.Set("Authorization", "Bearer "+token)
		res := httptest.NewRecorder()
		extensionTestMux(store).ServeHTTP(res, req)
		if res.Code != http.StatusBadRequest {
			t.Fatalf("detection %s status = %d: %s", detection, res.Code, res.Body.String())
		}
	}
}

type stubProfileLookup struct {
	summary *jobcontract.ProfileSummary
}

func (s stubProfileLookup) ProfileSummaryByID(context.Context, string) (*jobcontract.ProfileSummary, error) {
	return s.summary, nil
}
func (s stubProfileLookup) ProfileSummariesByIDs(context.Context, []string) (map[string]jobcontract.ProfileSummary, error) {
	return nil, nil
}
func (s stubProfileLookup) ProfileSummaryByVerifiedEmail(context.Context, string) (*jobcontract.ProfileSummary, error) {
	return nil, nil
}
func (s stubProfileLookup) LockProfileSummaryTx(context.Context, pgx.Tx, string) (*jobcontract.ProfileSummary, error) {
	return s.summary, nil
}
func (s stubProfileLookup) ListProfileSummariesWithEmail(context.Context, string, int) ([]jobcontract.ProfileSummary, error) {
	return nil, nil
}
func (s stubProfileLookup) ListProfileIDsMatchingNameOrEmail(context.Context, string, int) ([]string, error) {
	return nil, nil
}
func (s stubProfileLookup) ListProfileIDsMatchingEmail(context.Context, string, int) ([]string, error) {
	return nil, nil
}

const dbProfileSummarySelect = `
	select id::text,
	       coalesce(display_name, ''),
	       coalesce(avatar_seed, ''),
	       email,
	       email_verified_at,
	       is_anonymous,
	       coalesce(account_status, 'active'),
	       created_at
	from public.profiles`

func scanDBProfileSummary(row pgx.Row) (*jobcontract.ProfileSummary, error) {
	var p jobcontract.ProfileSummary
	var email pgtype.Text
	var verifiedAt pgtype.Timestamptz
	var createdAt pgtype.Timestamptz
	err := row.Scan(
		&p.ID,
		&p.DisplayName,
		&p.AvatarSeed,
		&email,
		&verifiedAt,
		&p.IsAnonymous,
		&p.AccountStatus,
		&createdAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if email.Valid {
		p.Email = email.String
	}
	if verifiedAt.Valid {
		t := verifiedAt.Time
		p.EmailVerifiedAt = &t
	}
	p.CreatedAt = database.PgTimestamptzTime(createdAt)
	return &p, nil
}

// dbProfileLookup reads profiles from the test database, as the host does.
type dbProfileLookup struct {
	stubProfileLookup
	repo *Repository
}

func (l dbProfileLookup) ProfileSummaryByID(ctx context.Context, id string) (*jobcontract.ProfileSummary, error) {
	uid, ok := database.ResourceUUID(id)
	if !ok {
		return nil, nil
	}
	return scanDBProfileSummary(l.repo.db.Pool().QueryRow(ctx, dbProfileSummarySelect+` where id = $1`, uid))
}

func (l dbProfileLookup) ListProfileSummariesWithEmail(ctx context.Context, afterID string, limit int) ([]jobcontract.ProfileSummary, error) {
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	var after pgtype.UUID
	if trimmed := strings.TrimSpace(afterID); trimmed != "" {
		uid, err := database.ParseUUID(trimmed)
		if err != nil {
			return nil, err
		}
		after = uid
	}
	rows, err := l.repo.db.Pool().Query(ctx,
		dbProfileSummarySelect+`
		where coalesce(email, '') <> ''
		  and ($1::uuid is null or id > $1::uuid)
		order by id
		limit $2`,
		after, limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []jobcontract.ProfileSummary
	for rows.Next() {
		p, err := scanDBProfileSummary(rows)
		if err != nil {
			return nil, err
		}
		if p != nil {
			out = append(out, *p)
		}
	}
	return out, rows.Err()
}

func TestAuthenticateExtensionTokenChecksSuspensionAndThrottles(t *testing.T) {
	t.Parallel()
	stub := &extensionQueryRowStub{scan: func(dest ...any) error {
		*(dest[0].(*string)) = "tok-1"
		*(dest[1].(*string)) = proProfile().ID
		*(dest[2].(*[]string)) = []string{scopeApplicationsRead, scopeApplyRun}
		*(dest[3].(*bool)) = false
		return nil
	}}
	activeLookup := stubProfileLookup{summary: &jobcontract.ProfileSummary{ID: proProfile().ID, AccountStatus: "active"}}
	profileID, scopes, authenticated, err := authenticateExtensionToken(context.Background(), stub, activeLookup, "hash")
	if err != nil || !authenticated || profileID != proProfile().ID || len(scopes) != 2 || scopes[1] != scopeApplyRun {
		t.Fatalf("authentication = %q, %v, %v, %v", profileID, scopes, authenticated, err)
	}
	lower := strings.Join(strings.Fields(strings.ToLower(stub.query)), " ")
	for _, part := range []string{
		"from linear_job.jobtrace_extension_tokens",
		"where token_hash = $1 and revoked_at is null and expires_at > now()",
		"last_used_at is null or last_used_at < now() - interval '5 minutes'",
	} {
		if !strings.Contains(lower, part) {
			t.Fatalf("authentication query missing %q: %s", part, stub.query)
		}
	}
	suspendedLookup := stubProfileLookup{summary: &jobcontract.ProfileSummary{ID: proProfile().ID, AccountStatus: "suspended"}}
	if profileID, scopes, authenticated, err := authenticateExtensionToken(context.Background(), stub, suspendedLookup, "hash"); err != nil || authenticated || profileID != "" || scopes != nil {
		t.Fatalf("suspended token authenticated: %q, %v, %v, %v", profileID, scopes, authenticated, err)
	}
	missing := &extensionQueryRowStub{scan: func(...any) error { return pgx.ErrNoRows }}
	if profileID, scopes, authenticated, err := authenticateExtensionToken(context.Background(), missing, activeLookup, "revoked-hash"); err != nil || authenticated || profileID != "" || scopes != nil {
		t.Fatalf("inactive token authenticated: %q, %v, %v, %v", profileID, scopes, authenticated, err)
	}
}

func TestResolveExistingExtensionCaptureAppliesNewExternalEventButNotDuplicateEvent(t *testing.T) {
	t.Parallel()
	pid, err := database.ParseUUID(proProfile().ID)
	if err != nil {
		t.Fatal(err)
	}
	input := ExtensionCaptureInput{
		SourceURL:        "https://jobs.lever.co/acme/new-role",
		CanonicalURL:     "https://jobs.lever.co/acme/new-role",
		ATSProvider:      "lever",
		ATSTenant:        "jobs.lever.co/acme",
		ExternalJobID:    "role-42",
		ClientEventID:    "event-applied",
		Status:           "applied",
		CapturePayload:   json.RawMessage(`{"location":"Remote"}`),
		DetectionPayload: json.RawMessage(`{"success":true}`),
	}
	existing := &ExtensionCaptureRecord{
		ApplicationID: "33333333-3333-3333-3333-333333333333",
		CanonicalURL:  "https://jobs.lever.co/acme/old-role",
		MatchedBy:     "externalJobId",
	}
	stub := &extensionQueryRowStub{scan: func(dest ...any) error {
		*(dest[0].(*string)) = input.SourceURL
		*(dest[1].(*string)) = input.CanonicalURL
		*(dest[2].(*string)) = input.ATSProvider
		*(dest[3].(*string)) = input.ATSTenant
		*(dest[4].(*string)) = input.ExternalJobID
		*(dest[5].(*json.RawMessage)) = json.RawMessage(`{"previous":true,"success":true}`)
		return nil
	}}
	updated, err := resolveExistingExtensionCapture(context.Background(), stub, pid, existing, input)
	if err != nil || stub.query == "" || updated.CanonicalURL != input.CanonicalURL || !strings.Contains(string(updated.Detection), `"previous":true`) {
		t.Fatalf("external conflict was not merged: %+v, %v", updated, err)
	}

	duplicate := *existing
	duplicate.MatchedBy = "clientEventId"
	noQuery := &extensionQueryRowStub{scan: func(...any) error { return errors.New("unexpected query") }}
	unchanged, err := resolveExistingExtensionCapture(context.Background(), noQuery, pid, &duplicate, input)
	if err != nil || noQuery.query != "" || unchanged.ApplicationID != duplicate.ApplicationID {
		t.Fatalf("duplicate event was not idempotent: %+v, %v", unchanged, err)
	}

	preserved := *existing
	preserved.ATSProvider = "lever"
	preserved.ATSTenant = "jobs.lever.co/acme"
	preserved.ExternalJobID = "role-42"
	minimal := input
	minimal.ATSProvider = "generic"
	minimal.ATSTenant = ""
	minimal.ExternalJobID = ""
	minimal.ClientEventID = ""
	preserveStub := &extensionQueryRowStub{scan: func(dest ...any) error {
		*(dest[0].(*string)) = minimal.SourceURL
		*(dest[1].(*string)) = minimal.CanonicalURL
		*(dest[2].(*string)) = preserved.ATSProvider
		*(dest[3].(*string)) = preserved.ATSTenant
		*(dest[4].(*string)) = preserved.ExternalJobID
		*(dest[5].(*json.RawMessage)) = json.RawMessage(`{}`)
		return nil
	}}
	identity, err := resolveExistingExtensionCapture(context.Background(), preserveStub, pid, &preserved, minimal)
	if err != nil || identity.ATSProvider != preserved.ATSProvider || preserveStub.args[4] != preserved.ATSProvider || preserveStub.args[7] != "" {
		t.Fatalf("minimal capture erased stable identity: %+v, args=%+v, err=%v", identity, preserveStub.args, err)
	}
	query := strings.ToLower(preserveStub.query)
	if !strings.Contains(query, "case when $8 <> '' then $8 else last_client_event_id end") {
		t.Fatalf("empty event id was not preserved: %s", preserveStub.query)
	}
}

func TestSignedInCaptureSavesForTheSessionProfile(t *testing.T) {
	t.Parallel()
	store := &extensionTestStore{
		application: &Application{
			ID:         "33333333-3333-3333-3333-333333333333",
			Status:     "saved",
			JobTitle:   "Site Reliability Engineer",
			JobCompany: "Acme",
		},
	}
	req := httptest.NewRequest(http.MethodPut, "/api/jobs/applications/by-url", strings.NewReader(`{
		"url":"https://boards.example.com/acme/jobs/7?utm_source=paste",
		"title":"Site Reliability Engineer",
		"company":"Acme"
	}`))
	res := httptest.NewRecorder()
	extensionTestMux(store).ServeHTTP(res, req)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	if store.lastCapture.CanonicalURL != "https://boards.example.com/acme/jobs/7" || store.lastCapture.Status != "saved" {
		t.Fatalf("capture = %+v", store.lastCapture)
	}
	if !strings.Contains(res.Body.String(), `"application"`) {
		t.Fatalf("response has no application: %s", res.Body.String())
	}
}

func TestSignedInCaptureRequiresASession(t *testing.T) {
	t.Parallel()
	handler := newTestHandler(&extensionTestStore{}, fakeAuth{}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	handler.Register(mux)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodPut, "/api/jobs/applications/by-url", strings.NewReader(`{"url":"https://boards.example.com/x"}`)))
	if res.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", res.Code)
	}
}

func TestExtensionRefreshPreservesNotesAndResumeSelection(t *testing.T) {
	const token = "ljx_refresh-test"
	store := &extensionTestStore{authTokenHash: extensionTokenHash(token), application: &Application{ID: "33333333-3333-3333-3333-333333333333", Status: "interviewing", JobTitle: "Engineer", JobCompany: "Example"}}
	req := httptest.NewRequest(http.MethodPut, "/api/extension/v1/applications/by-url", strings.NewReader(`{"url":"https://jobs.example.com/42","refreshOnly":true,"notes":"must not overwrite","resumeId":"44444444-4444-4444-4444-444444444444","title":"Engineer","company":"Example"}`))
	req.Header.Set("Authorization", "Bearer "+token)
	res := httptest.NewRecorder()
	extensionTestMux(store).ServeHTTP(res, req)
	if res.Code != http.StatusOK {
		t.Fatalf("refresh status %d: %s", res.Code, res.Body.String())
	}
	if !store.lastCapture.RefreshOnly {
		t.Fatal("refresh-only flag lost")
	}
	if !strings.Contains(res.Body.String(), `"status":"interviewing"`) {
		t.Fatal("stage changed")
	}
}

func TestExtensionCaptureStoresPostgresSafeText(t *testing.T) {
	t.Parallel()
	const token = "ljx_nul-token"
	store := &extensionTestStore{
		authTokenHash: extensionTokenHash(token),
		application:   &Application{ID: "33333333-3333-3333-3333-333333333333", Status: "saved"},
	}
	req := httptest.NewRequest(http.MethodPut, "/api/extension/v1/applications/by-url", strings.NewReader(`{
		"url":"https://jobs.example.com/role",
		"title":"Data\u0000 Engineer",
		"detection":{"salary":"$120k \ud83d","evidence":"a\u0000b"},
		"post":{"author":"Ada\u0000 L"}
	}`))
	req.Header.Set("Authorization", "Bearer "+token)
	res := httptest.NewRecorder()
	extensionTestMux(store).ServeHTTP(res, req)

	if res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	if store.lastCapture.Title != "Data Engineer" {
		t.Fatalf("title = %q, want the NUL dropped", store.lastCapture.Title)
	}
	for _, raw := range []json.RawMessage{store.lastCapture.DetectionPayload, store.lastCapture.CapturePayload} {
		if s := string(raw); strings.Contains(s, `\u0000`) || strings.Contains(s, `\ud83d`) {
			t.Fatalf("stored payload keeps a jsonb-hostile escape: %s", s)
		}
	}
}

func TestExtensionBootstrapETagSupports304(t *testing.T) {
	t.Parallel()
	const token = "ljx_etag-token"
	store := &extensionTestStore{
		authTokenHash: extensionTokenHash(token),
		applicantProfile: ApplicantProfile{
			ProfileID: proProfile().ID,
			FullName:  "Sam Rivera",
			Email:     "sam@example.com",
		},
	}
	mux := extensionTestMux(store)
	req1 := httptest.NewRequest(http.MethodGet, "/api/extension/v1/bootstrap", nil)
	req1.Header.Set("Authorization", "Bearer "+token)
	res1 := httptest.NewRecorder()
	mux.ServeHTTP(res1, req1)
	if res1.Code != http.StatusOK {
		t.Fatalf("initial status = %d", res1.Code)
	}
	etag := res1.Header().Get("ETag")
	if etag == "" {
		t.Fatal("expected ETag header on bootstrap response")
	}

	req2 := httptest.NewRequest(http.MethodGet, "/api/extension/v1/bootstrap", nil)
	req2.Header.Set("Authorization", "Bearer "+token)
	req2.Header.Set("If-None-Match", etag)
	res2 := httptest.NewRecorder()
	mux.ServeHTTP(res2, req2)
	if res2.Code != http.StatusNotModified {
		t.Fatalf("conditional status = %d, want 304", res2.Code)
	}
}
