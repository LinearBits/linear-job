package jobs

import (
	"context"
	"net/http"
	"net/http/httptest"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mail"
)

type impersonatingConnectionAuth struct{ fakeAuth }

func (impersonatingConnectionAuth) IsImpersonating(context.Context) bool { return true }

type recordingExtensionMailer struct {
	mu   sync.Mutex
	to   []string
	data []mail.NotificationData
}

func (m *recordingExtensionMailer) Available() bool    { return true }
func (m *recordingExtensionMailer) AppBaseURL() string { return "https://jobs.example.test/" }
func (m *recordingExtensionMailer) SendNotification(_ context.Context, to string, data mail.NotificationData) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.to, m.data = append(m.to, to), append(m.data, data)
	return nil
}

func (m *recordingExtensionMailer) waitFor(t *testing.T, n int) ([]string, []mail.NotificationData) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for {
		m.mu.Lock()
		to, data := slices.Clone(m.to), slices.Clone(m.data)
		m.mu.Unlock()
		if len(to) >= n || time.Now().After(deadline) {
			if len(to) != n {
				t.Fatalf("sent %d mails, want %d", len(to), n)
			}
			return to, data
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestDisconnectRevokesTheCallingToken(t *testing.T) {
	t.Parallel()
	store := newConnectionTestStore()
	res := serve(connectionTestMux(store, fakeAuth{}), bearerRequest(http.MethodDelete, "/api/extension/v1/tokens/current", ""))
	if res.Code != http.StatusNoContent || store.revokedID != store.conn.ID {
		t.Fatalf("status = %d revoked = %q", res.Code, store.revokedID)
	}
	store.state = extensionTokenRevoked
	res = serve(connectionTestMux(store, fakeAuth{}), bearerRequest(http.MethodDelete, "/api/extension/v1/tokens/current", ""))
	if res.Code != http.StatusUnauthorized {
		t.Fatalf("revoked disconnect status = %d", res.Code)
	}
}

func TestDisconnectNeedsNoScope(t *testing.T) {
	t.Parallel()
	store := newConnectionTestStore()
	store.conn.Scopes = []string{scopeApplicationsRead}
	if res := serve(connectionTestMux(store, fakeAuth{}), bearerRequest(http.MethodDelete, "/api/extension/v1/tokens/current", "")); res.Code != http.StatusNoContent {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
}

func TestRotationIssuesANewSecretWithAGracePeriod(t *testing.T) {
	t.Parallel()
	store := newConnectionTestStore()
	res := serve(connectionTestMux(store, fakeAuth{}), bearerRequest(http.MethodPost, "/api/extension/v1/tokens/rotate", ""))
	if res.Code != http.StatusCreated || res.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	body := decodeJSONAs[struct {
		Token  string          `json:"token"`
		Device ExtensionDevice `json:"device"`
	}](t, res)
	if !strings.HasPrefix(body.Token, "ljx_") || body.Token == connectionTestToken || store.createdTokenHash != extensionTokenHash(body.Token) {
		t.Fatalf("token = %q, stored hash = %q", body.Token, store.createdTokenHash)
	}
	if store.rotatedID != store.conn.ID || store.rotateGrace != 10*time.Minute {
		t.Fatalf("rotated %q with grace %s", store.rotatedID, store.rotateGrace)
	}
	if body.Device.Name != "Work laptop" || !slices.Equal(body.Device.Scopes, store.conn.Scopes) {
		t.Fatalf("device = %+v", body.Device)
	}
}

func TestRotationWithinGraceReachesTheStore(t *testing.T) {
	t.Parallel()
	store := newConnectionTestStore()
	store.conn.Rotated = true
	store.conn.CreatedAt = time.Now().Add(-time.Hour)
	res := serve(connectionTestMux(store, fakeAuth{}), bearerRequest(http.MethodPost, "/api/extension/v1/tokens/rotate", ""))
	if res.Code != http.StatusCreated || store.rotatedID != store.conn.ID {
		t.Fatalf("status = %d rotated %q: %s", res.Code, store.rotatedID, res.Body.String())
	}
}

func TestRotationRefusals(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name     string
		mutate   func(*connectionTestStore)
		wantCode string
		status   int
	}{
		{"too new", func(s *connectionTestStore) { s.conn.CreatedAt = time.Now().Add(-time.Hour) }, "rotation_not_due", http.StatusConflict},
		{"replacement in use", func(s *connectionTestStore) { s.conn.Rotated, s.rotateErr = true, errExtensionTokenRotated }, "already_rotated", http.StatusConflict},
		{"rotated concurrently", func(s *connectionTestStore) { s.rotateErr = errExtensionTokenRotated }, "already_rotated", http.StatusConflict},
		{"revoked concurrently", func(s *connectionTestStore) { s.rotateErr = errExtensionTokenGone }, "connection_revoked", http.StatusUnauthorized},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := newConnectionTestStore()
			tc.mutate(store)
			res := serve(connectionTestMux(store, fakeAuth{}), bearerRequest(http.MethodPost, "/api/extension/v1/tokens/rotate", ""))
			if body := decodeJSONAs[map[string]string](t, res); res.Code != tc.status || body["code"] != tc.wantCode {
				t.Fatalf("status = %d body = %v", res.Code, body)
			}
		})
	}
}

func TestRevokeOtherBrowsers(t *testing.T) {
	t.Parallel()
	keep := "44444444-4444-4444-4444-444444444444"
	store := newConnectionTestStore()
	store.keepFound, store.otherRevoked = true, 3
	mux := connectionTestMux(store, fakeAuth{p: proProfile()})
	res := serve(mux, httptest.NewRequest(http.MethodPost, "/api/extension/v1/tokens/revoke-others", strings.NewReader(`{"keepId":"`+keep+`"}`)))
	if body := decodeJSONAs[map[string]int](t, res); res.Code != http.StatusOK || body["revoked"] != 3 || store.keepID != keep {
		t.Fatalf("status = %d body = %v keep = %q", res.Code, body, store.keepID)
	}
	if res := serve(mux, httptest.NewRequest(http.MethodPost, "/api/extension/v1/tokens/revoke-others", strings.NewReader(`{"keepId":"nope"}`))); res.Code != http.StatusBadRequest {
		t.Fatalf("invalid keepId status = %d", res.Code)
	}
	store.keepFound = false
	if res := serve(mux, httptest.NewRequest(http.MethodPost, "/api/extension/v1/tokens/revoke-others", strings.NewReader(`{"keepId":"`+keep+`"}`))); res.Code != http.StatusNotFound {
		t.Fatalf("unknown keepId status = %d", res.Code)
	}
}

func TestRevokeOtherBrowsersNeedsTheMembersOwnSession(t *testing.T) {
	t.Parallel()
	store := newConnectionTestStore()
	store.keepFound = true
	mux := connectionTestMux(store, fakeAuth{})
	if res := serve(mux, httptest.NewRequest(http.MethodPost, "/api/extension/v1/tokens/revoke-others", strings.NewReader(`{"keepId":"44444444-4444-4444-4444-444444444444"}`))); res.Code != http.StatusUnauthorized {
		t.Fatalf("signed-out status = %d", res.Code)
	}
	handler := newTestHandler(store, impersonatingConnectionAuth{fakeAuth{p: proProfile()}}, nil, nil, nil, nil)
	mux = http.NewServeMux()
	handler.RegisterExtensionConnection(mux, mux)
	if res := serve(mux, httptest.NewRequest(http.MethodPost, "/api/extension/v1/tokens/revoke-others", strings.NewReader(`{"keepId":"44444444-4444-4444-4444-444444444444"}`))); res.Code != http.StatusForbidden || store.keepID != "" {
		t.Fatalf("impersonated status = %d keep = %q", res.Code, store.keepID)
	}
}

var pairingCodeShape = regexp.MustCompile(`^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$`)

func TestPairingCodeMintAndRedeem(t *testing.T) {
	t.Parallel()
	store := newConnectionTestStore()
	mailer := &recordingExtensionMailer{}
	mux := connectionTestMux(store, fakeAuth{p: proProfile()}, func(h *Handler) { h.ext.mailer = mailer; h.profiles = &companionPlanProfiles{profile: proProfile()} })
	res := serve(mux, httptest.NewRequest(http.MethodPost, "/api/extension/v1/pairing-codes", strings.NewReader(`{"name":"Home Chrome","aiApply":true}`)))
	if res.Code != http.StatusCreated || res.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("mint status = %d: %s", res.Code, res.Body.String())
	}
	minted := decodeJSONAs[struct {
		Code      string    `json:"code"`
		ExpiresAt time.Time `json:"expiresAt"`
	}](t, res)
	if !pairingCodeShape.MatchString(minted.Code) {
		t.Fatalf("code = %q", minted.Code)
	}
	if ttl := time.Until(minted.ExpiresAt); ttl <= 50*time.Second || ttl > 61*time.Second || store.pairingTTL > 61*time.Second {
		t.Fatalf("code lives %s", ttl)
	}
	if strings.Contains(store.pairingHash, minted.Code) || strings.Contains(store.pairingHash, strings.ReplaceAll(minted.Code, "-", "")) || len(store.pairingHash) != 64 {
		t.Fatalf("stored %q for code %q", store.pairingHash, minted.Code)
	}
	if store.pairingName != "Home Chrome" || len(store.pairingScope) == 0 {
		t.Fatalf("pairing name %q scopes %v", store.pairingName, store.pairingScope)
	}

	store.redeemOK = true
	typed := strings.ToLower(strings.ReplaceAll(minted.Code, "-", " "))
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/tokens/redeem", strings.NewReader(`{"code":"`+typed+`"}`))
	req.Header.Set(headerCompanionVersion, "0.9.0")
	req.Header.Set(headerCompanionBuild, "store")
	res = serve(mux, req)
	if res.Code != http.StatusCreated || res.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("redeem status = %d: %s", res.Code, res.Body.String())
	}
	redeemed := decodeJSONAs[struct {
		Token  string          `json:"token"`
		Device ExtensionDevice `json:"device"`
	}](t, res)
	if !strings.HasPrefix(redeemed.Token, "ljx_") || store.createdTokenHash != extensionTokenHash(redeemed.Token) {
		t.Fatalf("token = %q", redeemed.Token)
	}
	if store.redeemHash != store.pairingHash || redeemed.Device.Name != "Home Chrome" || store.redeemClient.Build != "store" {
		t.Fatalf("redeem hash %q device %+v client %+v", store.redeemHash, redeemed.Device, store.redeemClient)
	}

	res = serve(mux, httptest.NewRequest(http.MethodPost, "/api/extension/v1/tokens/redeem", strings.NewReader(`{"code":"`+minted.Code+`"}`)))
	if body := decodeJSONAs[map[string]string](t, res); res.Code != http.StatusBadRequest || body["code"] != "pairing_code_invalid" {
		t.Fatalf("second redeem status = %d body = %v", res.Code, body)
	}

	to, data := mailer.waitFor(t, 1)
	if to[0] != "account@example.com" || data[0].Title != "A browser was connected to Linear Jobs" ||
		data[0].ActionURL != "https://jobs.example.test/jobs/settings#extension" || !slices.Contains(data[0].Highlights, "Build: store") ||
		!slices.Contains(data[0].Highlights, "Browser: Home Chrome") {
		t.Fatalf("mail to %v: %+v", to, data[0])
	}
}

func TestPairingCodeScopesFollowAIApplyLikeTokens(t *testing.T) {
	t.Parallel()
	for _, aiApply := range []bool{false, true} {
		store := newConnectionTestStore()
		h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
		mux := http.NewServeMux()
		h.RegisterExtensionConnection(mux, mux)
		body := `{"aiApply":false}`
		if aiApply {
			body = `{"aiApply":true}`
		}
		if res := serve(mux, httptest.NewRequest(http.MethodPost, "/api/extension/v1/pairing-codes", strings.NewReader(body))); res.Code != http.StatusCreated {
			t.Fatalf("status = %d", res.Code)
		}
		want := h.extensionTokenScopes(context.Background(), proProfile(), aiApply)
		if !slices.Equal(store.pairingScope, want) {
			t.Fatalf("aiApply=%v scopes = %v, want %v", aiApply, store.pairingScope, want)
		}
	}
}

func TestPairingCodeMintIsRefusedWhileImpersonating(t *testing.T) {
	t.Parallel()
	store := newConnectionTestStore()
	handler := newTestHandler(store, impersonatingConnectionAuth{fakeAuth{p: proProfile()}}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	handler.RegisterExtensionConnection(mux, mux)
	res := serve(mux, httptest.NewRequest(http.MethodPost, "/api/extension/v1/pairing-codes", strings.NewReader(`{}`)))
	if res.Code != http.StatusForbidden || store.pairingHash != "" {
		t.Fatalf("status = %d stored = %q", res.Code, store.pairingHash)
	}
}

func TestPairingCodeRedeemRejectsMalformedCodes(t *testing.T) {
	t.Parallel()
	store := newConnectionTestStore()
	mux := connectionTestMux(store, fakeAuth{})
	for _, code := range []string{"", "ABCD", "ABCD-EFGU", "ABCD-EFGH-J", "ÄBCD-EFGH"} {
		res := serve(mux, httptest.NewRequest(http.MethodPost, "/api/extension/v1/tokens/redeem", strings.NewReader(`{"code":"`+code+`"}`)))
		if body := decodeJSONAs[map[string]string](t, res); res.Code != http.StatusBadRequest || body["code"] != "pairing_code_invalid" {
			t.Fatalf("code %q: status = %d body = %v", code, res.Code, body)
		}
	}
	if store.redeemHash != "" {
		t.Fatal("malformed code reached the store")
	}
}

func TestPairingCodeRedeemIsRateLimitedPerIP(t *testing.T) {
	t.Parallel()
	mux := connectionTestMux(newConnectionTestStore(), fakeAuth{})
	limited := false
	for range pairingRedeemLimit + 1 {
		req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/tokens/redeem", strings.NewReader(`{"code":"ABCD-EFGH"}`))
		req.RemoteAddr = "203.0.113.77:4000"
		if res := serve(mux, req); res.Code == http.StatusTooManyRequests {
			limited = true
		}
	}
	if !limited {
		t.Fatal("redeem was never rate-limited")
	}
}

func TestNormalizePairingCode(t *testing.T) {
	t.Parallel()
	for raw, want := range map[string]string{
		"abcd-efgh": "ABCDEFGH",
		"ABCD EFGH": "ABCDEFGH",
		"o1l0-i234": "0110-1234",
	} {
		want = strings.ReplaceAll(want, "-", "")
		if got, ok := normalizePairingCode(raw); !ok || got != want {
			t.Errorf("normalize(%q) = %q, %v", raw, got, ok)
		}
	}
	code, err := newPairingCode()
	if err != nil || len(code) != pairingCodeLength || strings.Trim(code, pairingCodeAlphabet) != "" {
		t.Fatalf("code = %q, %v", code, err)
	}
}

func TestTokenMintSendsTheNewDeviceEmail(t *testing.T) {
	t.Parallel()
	store := &extensionTestStore{}
	mailer := &recordingExtensionMailer{}
	handler := newTestHandler(store, fakeAuth{p: proProfile()}, nil, &companionPlanProfiles{profile: &profile.Profile{ID: testProfileID, Email: "owner@example.com"}}, nil, nil)
	handler.ext.mailer = mailer
	mux := http.NewServeMux()
	handler.Register(mux)
	if res := serve(mux, httptest.NewRequest(http.MethodPost, "/api/extension/v1/tokens", strings.NewReader(`{"name":"Firefox"}`))); res.Code != http.StatusCreated {
		t.Fatalf("status = %d", res.Code)
	}
	to, data := mailer.waitFor(t, 1)
	if to[0] != "owner@example.com" || !strings.Contains(data[0].Message, `"Firefox"`) || data[0].Hero != mail.HeroSecurity {
		t.Fatalf("mail to %v: %+v", to, data)
	}
}
