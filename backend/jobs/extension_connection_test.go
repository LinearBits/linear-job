package jobs

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"
)

const connectionTestToken = "ljx_connection-token"

// connectionTestStore is extensionTestStore with the connection lifecycle.
type connectionTestStore struct {
	extensionTestStore
	conn         extensionConnection
	state        extensionTokenState
	client       extensionClient
	revokedID    string
	rotatedID    string
	rotateGrace  time.Duration
	rotateErr    error
	keepID       string
	otherRevoked int
	keepFound    bool
	pairingHash  string
	pairingName  string
	pairingScope []string
	pairingTTL   time.Duration
	redeemHash   string
	redeemName   string
	redeemClient extensionClient
	redeemOK     bool
	attributed   []string
	tokenEvents  []string
}

func newConnectionTestStore() *connectionTestStore {
	return &connectionTestStore{
		extensionTestStore: extensionTestStore{authTokenHash: extensionTokenHash(connectionTestToken)},
		conn: extensionConnection{
			ID: "44444444-4444-4444-4444-444444444444", ProfileID: proProfile().ID, Name: "Work laptop",
			Scopes: legacyExtensionScopes, CreatedAt: time.Now().Add(-48 * time.Hour), ExpiresAt: time.Now().Add(100 * 24 * time.Hour),
		},
	}
}

func (s *connectionTestStore) InspectExtensionToken(_ context.Context, hash string, client extensionClient) (extensionConnection, extensionTokenState, error) {
	s.client = client
	if hash != s.authTokenHash {
		return extensionConnection{}, extensionTokenUnknown, nil
	}
	if s.state != extensionTokenActive {
		return extensionConnection{}, s.state, nil
	}
	return s.conn, extensionTokenActive, nil
}

func (s *connectionTestStore) RevokeExtensionDevice(_ context.Context, _ string, id string) (bool, error) {
	s.revokedID = id
	return true, nil
}

func (s *connectionTestStore) RotateExtensionToken(_ context.Context, _ string, tokenID, tokenHash, tokenPrefix string, expiresAt time.Time, grace time.Duration) (ExtensionDevice, error) {
	s.rotatedID, s.rotateGrace, s.createdTokenHash = tokenID, grace, tokenHash
	if s.rotateErr != nil {
		return ExtensionDevice{}, s.rotateErr
	}
	return ExtensionDevice{ID: "55555555-5555-5555-5555-555555555555", Name: s.conn.Name, TokenPrefix: tokenPrefix, Scopes: s.conn.Scopes, ExpiresAt: expiresAt}, nil
}

func (s *connectionTestStore) RevokeOtherExtensionDevices(_ context.Context, _ string, keepID string) (int, bool, error) {
	s.keepID = keepID
	return s.otherRevoked, s.keepFound, nil
}

func (s *connectionTestStore) CreateExtensionPairingCode(_ context.Context, _ string, codeHash, name string, scopes []string, expiresAt time.Time) error {
	s.pairingHash, s.pairingName, s.pairingScope, s.pairingTTL = codeHash, name, scopes, time.Until(expiresAt)
	return nil
}

func (s *connectionTestStore) RedeemExtensionPairingCode(_ context.Context, codeHash, name, tokenHash, tokenPrefix string, client extensionClient, expiresAt time.Time) (ExtensionDevice, string, bool, error) {
	s.redeemHash, s.redeemName, s.redeemClient, s.createdTokenHash = codeHash, name, client, tokenHash
	if !s.redeemOK || codeHash != s.pairingHash {
		return ExtensionDevice{}, "", false, nil
	}
	s.redeemOK = false
	return ExtensionDevice{ID: "66666666-6666-6666-6666-666666666666", Name: firstNonBlank(name, s.pairingName, defaultExtensionDeviceName), TokenPrefix: tokenPrefix, Scopes: s.pairingScope, ExpiresAt: expiresAt, ClientVersion: client.Version, ClientBuild: client.Build}, proProfile().ID, true, nil
}

func (s *connectionTestStore) UpdateApplication(_ context.Context, id, _ string, upd ApplicationUpdate) (*Application, error) {
	if s.application == nil {
		return nil, nil
	}
	app := *s.application
	app.previousStatus = app.Status
	if upd.Status != nil {
		app.Status = *upd.Status
	}
	app.UpdatedAt = time.Now().UTC()
	return &app, nil
}

func (s *connectionTestStore) RecordExtensionApplicationWrite(_ context.Context, _, applicationID, tokenID string) error {
	s.attributed = append(s.attributed, applicationID+":"+tokenID)
	return nil
}

func (s *connectionTestStore) InsertExtensionApplicationEvent(_ context.Context, applicationID, _, tokenID, kind, fromStatus, toStatus, _ string) error {
	s.tokenEvents = append(s.tokenEvents, applicationID+":"+tokenID+":"+kind+":"+fromStatus+">"+toStatus)
	return nil
}

func connectionTestMux(store Store, auth fakeAuth, configure ...func(*Handler)) *http.ServeMux {
	handler := newTestHandler(store, auth, nil, nil, nil, nil)
	for _, fn := range configure {
		fn(handler)
	}
	mux := http.NewServeMux()
	handler.Register(mux)
	handler.RegisterExtensionConnection(mux, mux)
	return mux
}

func bearerRequest(method, path, body string) *http.Request {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+connectionTestToken)
	return req
}

func serve(mux *http.ServeMux, req *http.Request) *httptest.ResponseRecorder {
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, req)
	return res
}

func decodeJSONAs[T any](t *testing.T, res *httptest.ResponseRecorder) T {
	t.Helper()
	var out T
	if err := json.Unmarshal(res.Body.Bytes(), &out); err != nil {
		t.Fatalf("decode %s: %v", res.Body.String(), err)
	}
	return out
}

func TestCompareExtensionVersions(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		a, b string
		want int
	}{
		{"0.9.0", "0.9.0", 0},
		{"0.9", "0.9.0", 0},
		{"0.8.4", "0.9.0", -1},
		{"0.10.0", "0.9.0", 1},
		{"1.0.0-beta.1", "0.9.0", 1},
		{"0.9.0-rc.1", "0.9.0", 0},
		{"0.9.0.1", "0.9.0", 1},
	} {
		if got := compareExtensionVersions(tc.a, tc.b); got != tc.want {
			t.Errorf("compare(%q, %q) = %d, want %d", tc.a, tc.b, got, tc.want)
		}
	}
}

func TestExtensionClientOfReadsOnlyValidHeaders(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		version, build string
		want           extensionClient
	}{
		{"0.9.0", "store", extensionClient{Version: "0.9.0", Build: "store"}},
		{" 1.2.3-beta.4 ", "WORKER", extensionClient{Version: "1.2.3-beta.4", Build: "worker"}},
		{"v0.9.0", "nightly", extensionClient{}},
		{"0.9.0; drop table", "dev", extensionClient{Build: "dev"}},
		{strings.Repeat("1", 40), "workspace", extensionClient{Build: "workspace"}},
	} {
		req := httptest.NewRequest(http.MethodGet, "/", nil)
		req.Header.Set(headerCompanionVersion, tc.version)
		req.Header.Set(headerCompanionBuild, tc.build)
		if got := extensionClientOf(req); got != tc.want {
			t.Errorf("client(%q, %q) = %+v, want %+v", tc.version, tc.build, got, tc.want)
		}
	}
}

func TestMinExtensionVersionFromEnv(t *testing.T) {
	t.Setenv("JOBS_MIN_EXTENSION_VERSION", "1.2.0")
	if got := MinExtensionVersionFromEnv(); got != "1.2.0" {
		t.Fatalf("min = %q", got)
	}
	t.Setenv("JOBS_MIN_EXTENSION_VERSION", "latest")
	if got := MinExtensionVersionFromEnv(); got != DefaultMinExtensionVersion {
		t.Fatalf("invalid env min = %q", got)
	}
}

func TestExtensionConnectionErrorsNameTheirCause(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name   string
		token  string
		state  extensionTokenState
		inspec bool
		want   string
	}{
		{name: "no token", want: "connection_required", inspec: true},
		{name: "unknown", token: "ljx_other", inspec: true, want: "connection_revoked"},
		{name: "revoked", token: connectionTestToken, state: extensionTokenRevoked, inspec: true, want: "connection_revoked"},
		{name: "expired", token: connectionTestToken, state: extensionTokenExpired, inspec: true, want: "connection_expired"},
		{name: "store without inspector", token: "ljx_other", want: "connection_revoked"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var store Store
			if tc.inspec {
				s := newConnectionTestStore()
				s.state = tc.state
				store = s
			} else {
				store = &extensionTestStore{authTokenHash: extensionTokenHash(connectionTestToken)}
			}
			req := httptest.NewRequest(http.MethodGet, "/api/extension/v1/bootstrap", nil)
			if tc.token != "" {
				req.Header.Set("Authorization", "Bearer "+tc.token)
			}
			res := serve(connectionTestMux(store, fakeAuth{p: proProfile()}), req)
			body := decodeJSONAs[map[string]string](t, res)
			if res.Code != http.StatusUnauthorized || body["code"] != tc.want || body["error"] == "" {
				t.Fatalf("status = %d body = %v, want 401 %s", res.Code, body, tc.want)
			}
		})
	}
}

func TestExtensionRequestsRecordTheClient(t *testing.T) {
	t.Parallel()
	store := newConnectionTestStore()
	req := bearerRequest(http.MethodGet, "/api/extension/v1/bootstrap", "")
	req.Header.Set(headerCompanionVersion, "0.9.1")
	req.Header.Set(headerCompanionBuild, "store")
	if res := serve(connectionTestMux(store, fakeAuth{p: proProfile()}), req); res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	if store.client != (extensionClient{Version: "0.9.1", Build: "store"}) {
		t.Fatalf("client = %+v", store.client)
	}
}

func TestAIApplyRoutesRefuseAnOutdatedCompanion(t *testing.T) {
	t.Parallel()
	enforce := func(h *Handler) { h.RequireExtensionVersion("0.9.0") }
	for _, tc := range []struct {
		name, version string
		enforce       bool
		want426       bool
	}{
		{name: "missing header", enforce: true, want426: true},
		{name: "older", version: "0.8.4", enforce: true, want426: true},
		{name: "current", version: "0.9.0"},
		{name: "not enforced", version: ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var configure []func(*Handler)
			if tc.enforce {
				configure = append(configure, enforce)
			}
			mux := connectionTestMux(newConnectionTestStore(), fakeAuth{p: proProfile()}, configure...)
			req := bearerRequest(http.MethodGet, "/api/extension/v1/ai-apply/status", "")
			if tc.version != "" {
				req.Header.Set(headerCompanionVersion, tc.version)
			}
			res := serve(mux, req)
			if tc.want426 {
				body := decodeJSONAs[map[string]string](t, res)
				if res.Code != http.StatusUpgradeRequired || body["code"] != "upgrade_required" || body["minExtensionVersion"] != "0.9.0" ||
					body["error"] != "Update Job Companion to keep using AI Apply." {
					t.Fatalf("status = %d body = %v", res.Code, body)
				}
				return
			}
			if res.Code == http.StatusUpgradeRequired {
				t.Fatalf("unexpected 426: %s", res.Body.String())
			}
		})
	}
}

func TestEveryAIApplyRouteChecksTheCompanionVersion(t *testing.T) {
	t.Parallel()
	mux := connectionTestMux(newConnectionTestStore(), fakeAuth{p: proProfile()}, func(h *Handler) { h.RequireExtensionVersion("0.9.0") })
	checked := 0
	for _, pattern := range registeredExtensionRoutes(t) {
		method, path, _ := strings.Cut(pattern, " ")
		if !strings.HasPrefix(path, extensionAIApplyRoutePrefix) {
			continue
		}
		path = strings.ReplaceAll(path, "{id}", "77777777-7777-7777-7777-777777777777")
		req := bearerRequest(method, path, "{}")
		req.Header.Set(headerCompanionVersion, "0.8.4")
		if res := serve(mux, req); res.Code != http.StatusUpgradeRequired {
			t.Errorf("%s answered %d, want 426", pattern, res.Code)
		}
		checked++
	}
	if checked < 5 {
		t.Fatalf("checked only %d AI Apply routes", checked)
	}
}

func TestOtherExtensionRoutesNeverAnswer426(t *testing.T) {
	t.Parallel()
	mux := connectionTestMux(newConnectionTestStore(), fakeAuth{p: proProfile()}, func(h *Handler) { h.RequireExtensionVersion("9.0.0") })
	req := bearerRequest(http.MethodGet, "/api/extension/v1/bootstrap", "")
	req.Header.Set(headerCompanionVersion, "0.1.0")
	if res := serve(mux, req); res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
}

func TestAccountFingerprintMatchesTheContract(t *testing.T) {
	t.Parallel()
	sum := sha256.Sum256([]byte("linear-jobs-account:" + testProfileID))
	want := hex.EncodeToString(sum[:])[:32]
	if got := accountFingerprint(testProfileID); got != want || len(got) != 32 || strings.ToLower(got) != got {
		t.Fatalf("fingerprint = %q, want %q", got, want)
	}
	if accountFingerprint("other") == want {
		t.Fatal("fingerprint does not depend on the profile")
	}
}

type bootstrapConnectionBody struct {
	MinExtensionVersion string   `json:"minExtensionVersion"`
	Capabilities        []string `json:"capabilities"`
	AccountFingerprint  string   `json:"accountFingerprint"`
	AccountEmail        string   `json:"accountEmail"`
	Connection          struct {
		ID          string    `json:"id"`
		Name        string    `json:"name"`
		CreatedAt   time.Time `json:"createdAt"`
		ExpiresAt   time.Time `json:"expiresAt"`
		RotateAfter time.Time `json:"rotateAfter"`
	} `json:"connection"`
}

func TestBootstrapReportsConnectionAndCapabilities(t *testing.T) {
	t.Parallel()
	store := newConnectionTestStore()
	res := serve(connectionTestMux(store, fakeAuth{p: proProfile()}), bearerRequest(http.MethodGet, "/api/extension/v1/bootstrap", ""))
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	body := decodeJSONAs[bootstrapConnectionBody](t, res)
	if body.MinExtensionVersion != "0.9.0" {
		t.Fatalf("minExtensionVersion = %q", body.MinExtensionVersion)
	}
	for _, want := range []string{"scopes", "conflicts", "pairing-codes", "live-sync", "token-rotation", "review-before-submit", "connection-info"} {
		if !slices.Contains(body.Capabilities, want) {
			t.Fatalf("capabilities %v lack %q", body.Capabilities, want)
		}
	}
	if body.AccountFingerprint != accountFingerprint(proProfile().ID) {
		t.Fatalf("fingerprint = %q", body.AccountFingerprint)
	}
	c := body.Connection
	if c.ID != store.conn.ID || c.Name != "Work laptop" || !c.ExpiresAt.Equal(store.conn.ExpiresAt) ||
		!c.RotateAfter.Equal(store.conn.ExpiresAt.Add(-30*24*time.Hour)) || c.CreatedAt.IsZero() {
		t.Fatalf("connection = %+v", c)
	}
}

func TestBootstrapNamesTheAccountEmail(t *testing.T) {
	t.Parallel()
	store := newConnectionTestStore()
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, &companionPlanProfiles{profile: proProfile()}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	body := decodeJSONAs[bootstrapConnectionBody](t, serve(mux, bearerRequest(http.MethodGet, "/api/extension/v1/bootstrap", "")))
	if body.AccountEmail != "account@example.com" {
		t.Fatalf("accountEmail = %q", body.AccountEmail)
	}
}
