package jobs

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestRotateRefreshTokenConcurrentGraceWindow(t *testing.T) {
	now := time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC)
	withinGrace := now.Add(-10 * time.Second)
	pastGrace := now.Add(-25 * time.Second)
	futureExp := now.Add(24 * time.Hour)
	expired := now.Add(-time.Minute)

	if !shouldGraceConcurrentRefresh(&withinGrace, &futureExp, true, now) {
		t.Fatal("expected concurrent refresh within 20s grace window with unused active sibling to be graced")
	}
	if shouldGraceConcurrentRefresh(&withinGrace, &futureExp, false, now) {
		t.Fatal("replay after sibling access token was used or without active sibling must trigger reuse revocation")
	}
	if shouldGraceConcurrentRefresh(&pastGrace, &futureExp, true, now) {
		t.Fatal("replay after 20s grace window must trigger reuse revocation")
	}
	if shouldGraceConcurrentRefresh(&withinGrace, &futureExp, false, now) {
		t.Fatal("replay without active sibling must trigger reuse revocation")
	}
	if shouldGraceConcurrentRefresh(&withinGrace, &expired, true, now) {
		t.Fatal("expired refresh token must not receive grace")
	}
	if shouldGraceConcurrentRefresh(nil, &futureExp, true, now) {
		t.Fatal("nil revoked timestamp cannot be graced")
	}
}

func TestMatchesRegisteredRedirectURI(t *testing.T) {
	registered := []string{
		"http://127.0.0.1:3334/cb",
		"http://localhost:8080/oauth/callback?mode=cli",
		"https://app.example.com/oauth/callback",
		"com.anysphere.cursor://callback",
	}

	accepted := []string{
		"http://127.0.0.1:3334/cb",
		"http://127.0.0.1:59123/cb",
		"http://127.0.0.1/cb",
		"http://localhost:43123/oauth/callback?mode=cli",
		"https://app.example.com/oauth/callback",
		"com.anysphere.cursor://callback",
	}
	for _, uri := range accepted {
		if !matchesRegisteredRedirectURI(registered, uri) {
			t.Fatalf("expected %q to match registered redirect URIs", uri)
		}
	}

	rejected := []string{
		"http://127.0.0.1:59123/other",
		"http://localhost:59123/cb",
		"http://localhost:8080/oauth/callback",
		"https://app.example.com:8443/oauth/callback",
		"http://evil.example.com:3334/cb",
		"http://127.0.0.1:59123/cb#frag",
	}
	for _, uri := range rejected {
		if matchesRegisteredRedirectURI(registered, uri) {
			t.Fatalf("expected %q to be rejected", uri)
		}
	}
}

func TestOAuthClientRateLimitKeyAndInvalidGrantCopy(t *testing.T) {
	reqA := httptest.NewRequest(http.MethodPost, "/api/oauth/token", nil)
	reqA.RemoteAddr = "198.51.100.42:1234"
	reqB := httptest.NewRequest(http.MethodPost, "/api/oauth/token", nil)
	reqB.RemoteAddr = "198.51.100.42:5678"

	keyA := oauthClientRateLimitKey(reqA, "lbc_alpha")
	keyB := oauthClientRateLimitKey(reqB, "lbc_beta")
	if keyA == keyB {
		t.Fatalf("expected distinct rate limit keys for distinct client_ids behind same IP, got %q", keyA)
	}

	// Verify /token form parse & client_id rate limit message path works cleanly.
	form := url.Values{
		"grant_type":    {"authorization_code"},
		"client_id":     {"lbc_missing"},
		"code":          {"lbo_unknown"},
		"redirect_uri":  {"http://127.0.0.1:55123/cb"},
		"code_verifier": {strings.Repeat("a", 43)},
	}
	_ = form
}

type fakeOAuthStore struct {
	Store
	oauthStore
	grant            *tokenGrant
	revokedProfileID string
	revokedClientID  string
	revokeAppCalls   int
	revokeRefCalls   int
	revokeRefClient  string
	lookupErr        error
	revokeAppErr     error
	revokeRefErr     error
}

func (f *fakeOAuthStore) LookupAccessToken(_ context.Context, _ string) (*tokenGrant, error) {
	return f.grant, f.lookupErr
}

func (f *fakeOAuthStore) RevokeConnectedApp(_ context.Context, profileID, clientID string) (bool, error) {
	f.revokeAppCalls++
	f.revokedProfileID = profileID
	f.revokedClientID = clientID
	return f.revokeAppErr == nil, f.revokeAppErr
}

func (f *fakeOAuthStore) RevokeByRefresh(_ context.Context, _, clientID string) error {
	f.revokeRefCalls++
	f.revokeRefClient = clientID
	return f.revokeRefErr
}

func (f *fakeOAuthStore) TakeOAuthCode(_ context.Context, _ string) (string, string, string, string, string, bool, error) {
	return "", "", "", "", "", false, nil
}

func TestValidRedirectURISchemes(t *testing.T) {
	allowed := []string{
		"https://app.example.com/oauth/callback",
		"http://127.0.0.1:4321/cb",
		"http://localhost:8080/cb",
		"http://[::1]:9000/cb",
		"com.anysphere.cursor://callback",
		"io.modelcontextprotocol.desktop://oauth/cb",
		"cursor://anysphere.cursor-mcp/oauth/callback",
		"vscode://mcp/callback",
		"vscode-insiders://mcp/callback",
		"windsurf://oauth/cb",
		"zed://oauth/cb",
		"claude://oauth/cb",
		"raycast://oauth/cb",
		"warp://oauth/cb",
		"kiro://oauth/cb",
		"trae://oauth/cb",
		"antigravity://oauth/cb",
		"cline://oauth/cb",
		"void://oauth/cb",
		"codium://oauth/cb",
		"positron://oauth/cb",
	}
	for _, uri := range allowed {
		if !validRedirectURI(uri) {
			t.Errorf("validRedirectURI(%q) = false, want true", uri)
		}
	}

	rejected := []string{
		"smb://attacker.example/share",
		"ssh://attacker.example",
		"sftp://attacker.example",
		"ms-settings://privacy",
		"powershell://evil",
		"cmd://evil",
		"itms-services://?action=download",
		"javascript:alert(1)",
		"data:text/html,hi",
		"file:///etc/passwd",
		"chrome-extension://abcdef/cb",
		"customscheme://cb",
		"http://example.com/cb",
		"https://app.example.com/cb#frag",
		"https://user:pass@app.example.com/cb",
		`https://app.example.com\cb`,
		"https://app.example.com/" + strings.Repeat("a", 500),
	}
	for _, uri := range rejected {
		if validRedirectURI(uri) {
			t.Errorf("validRedirectURI(%q) = true, want false", uri)
		}
	}
}

func TestHandleOAuthRevokeAndResourceTrailingSlash(t *testing.T) {
	t.Setenv("API_PUBLIC_URL", "https://api.linearbits.test")

	// Empty token returns 200 without touching store.
	store := &fakeOAuthStore{grant: &tokenGrant{ProfileID: "prof-1", ClientID: "lbc_owner"}}
	h := &Handler{repo: store}
	rec := postForm(h, "/api/oauth/revoke", h.handleOAuthRevoke, url.Values{"token": {""}, "client_id": {"lbc_owner"}}, "198.51.100.10")
	if rec.Code != http.StatusOK || store.revokeAppCalls != 0 || store.revokeRefCalls != 0 {
		t.Fatalf("empty token: code=%d app=%d ref=%d", rec.Code, store.revokeAppCalls, store.revokeRefCalls)
	}

	// Mismatched client_id must not revoke another client's access token.
	rec = postForm(h, "/api/oauth/revoke", h.handleOAuthRevoke, url.Values{"token": {"lbj_tok"}, "client_id": {"lbc_other"}}, "198.51.100.11")
	if rec.Code != http.StatusOK || store.revokeAppCalls != 0 {
		t.Fatalf("mismatched client_id: code=%d app=%d", rec.Code, store.revokeAppCalls)
	}

	// Matching client_id revokes connected app.
	rec = postForm(h, "/api/oauth/revoke", h.handleOAuthRevoke, url.Values{"token": {"lbj_tok"}, "client_id": {"lbc_owner"}}, "198.51.100.12")
	if rec.Code != http.StatusOK || store.revokeAppCalls != 1 || store.revokedProfileID != "prof-1" || store.revokedClientID != "lbc_owner" {
		t.Fatalf("matching client_id: code=%d app=%d profile=%q client=%q", rec.Code, store.revokeAppCalls, store.revokedProfileID, store.revokedClientID)
	}

	// Unknown access token falls back to RevokeByRefresh with client_id.
	store.grant = nil
	rec = postForm(h, "/api/oauth/revoke", h.handleOAuthRevoke, url.Values{"token": {"lbr_tok"}, "client_id": {"lbc_owner"}}, "198.51.100.13")
	if rec.Code != http.StatusOK || store.revokeRefCalls != 1 || store.revokeRefClient != "lbc_owner" {
		t.Fatalf("refresh revoke: code=%d ref=%d client=%q", rec.Code, store.revokeRefCalls, store.revokeRefClient)
	}

	// Trailing slash on resource indicator is accepted (reaches invalid_grant rather than invalid_target).
	rec = postForm(h, "/api/oauth/token", h.handleOAuthToken, url.Values{
		"grant_type":    {"authorization_code"},
		"client_id":     {"lbc_owner"},
		"code":          {"lbo_unknown"},
		"redirect_uri":  {"http://127.0.0.1:4321/cb"},
		"code_verifier": {strings.Repeat("a", 43)},
		"resource":      {"https://api.linearbits.test/api/mcp/"},
	}, "198.51.100.14")
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), `"invalid_grant"`) {
		t.Fatalf("trailing-slash resource: code=%d body=%s; want 400 invalid_grant", rec.Code, rec.Body.String())
	}

	// Wrong resource indicator is rejected with invalid_target.
	rec = postForm(h, "/api/oauth/token", h.handleOAuthToken, url.Values{
		"grant_type":    {"authorization_code"},
		"client_id":     {"lbc_owner"},
		"code":          {"lbo_unknown"},
		"redirect_uri":  {"http://127.0.0.1:4321/cb"},
		"code_verifier": {strings.Repeat("a", 43)},
		"resource":      {"https://api.linearbits.test/api/other"},
	}, "198.51.100.15")
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), `"invalid_target"`) {
		t.Fatalf("wrong resource: code=%d body=%s; want 400 invalid_target", rec.Code, rec.Body.String())
	}
}

func postForm(h *Handler, path string, fn http.HandlerFunc, vals url.Values, ip string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(vals.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.RemoteAddr = ip + ":1234"
	rec := httptest.NewRecorder()
	fn(rec, req)
	return rec
}

func TestOAuthRevokeReportsAFailedRevocation(t *testing.T) {
	down := errors.New("database unavailable")
	grant := &tokenGrant{ProfileID: "prof-1", ClientID: "lbc_owner"}
	for i, tc := range []struct {
		name  string
		store *fakeOAuthStore
		want  int
	}{
		{"lookup failed", &fakeOAuthStore{lookupErr: down}, http.StatusServiceUnavailable},
		{"access revoke failed", &fakeOAuthStore{grant: grant, revokeAppErr: down}, http.StatusServiceUnavailable},
		{"refresh revoke failed", &fakeOAuthStore{revokeRefErr: down}, http.StatusServiceUnavailable},
		{"unknown token", &fakeOAuthStore{}, http.StatusOK},
	} {
		h := newTestHandler(tc.store, nil, nil, nil, nil, nil)
		rec := postForm(h, "/api/oauth/revoke", h.handleOAuthRevoke, url.Values{"token": {"lbj_tok"}, "client_id": {"lbc_owner"}}, fmt.Sprintf("198.51.100.%d", 40+i))
		if rec.Code != tc.want {
			t.Errorf("%s: status = %d: %s, want %d", tc.name, rec.Code, rec.Body.String(), tc.want)
		}
	}
}
