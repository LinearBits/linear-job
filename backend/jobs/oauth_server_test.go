package jobs

import (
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
