package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/jobcontract/httpport"
	"github.com/LinearBits/linear-bits/shared/logging"
	"github.com/LinearBits/linear-bits/shared/serviceauth"

	jobhub "github.com/LinearBits/linear-job"
)

func TestHealthzAndReadyzWithoutDB(t *testing.T) {
	handler := buildHTTPHandler(nil, nil)

	req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/healthz", nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("/healthz status = %d, want 200", rec.Code)
	}
	var body map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode /healthz: %v", err)
	}
	if body["status"] != "ok" || body["scope"] != logging.ScopeJobs {
		t.Fatalf("/healthz body = %+v", body)
	}

	req = httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/readyz", nil)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("/readyz status = %d, want 503", rec.Code)
	}
}

func TestCorePortsAuthProfileAndEntitlementRoundTrip(t *testing.T) {
	const secret = "test-internal-service-jwt-secret-0123456789"
	verifier, err := serviceauth.NewVerifier(secret, "linear-core", []string{"linear-jobs"})
	if err != nil {
		t.Fatalf("NewVerifier: %v", err)
	}

	coreMux := http.NewServeMux()
	coreMux.HandleFunc("POST /api/internal/v1/auth/resolve-session", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get(serviceauth.ScopeHeader) != logging.ScopeJobs {
			t.Errorf("X-Linear-Scope = %q, want %q", r.Header.Get(serviceauth.ScopeHeader), logging.ScopeJobs)
		}
		var req struct {
			Cookie string `json:"cookie"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		if !strings.Contains(req.Cookie, "lb_session=good") {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"profile_id": "prof-42", "is_impersonating": strings.Contains(req.Cookie, "imp=1")})
	})
	coreMux.HandleFunc("GET /api/internal/v1/profiles/prof-42", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(jobcontract.Profile{ID: "prof-42", Email: "ada@example.com"})
	})
	coreMux.HandleFunc("POST /api/internal/v1/entitlements/limit-reached-body", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"error":     "usage limit reached",
			"reason":    "usage_limit_reached",
			"key":       "tracked_jobs",
			"limit":     5,
			"remaining": 0,
			"period":    "day",
			"min_plan":  "pro",
			"feature":   "tracked_jobs",
		})
	})
	coreMux.HandleFunc("POST /api/internal/v1/entitlements/require", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"status": http.StatusOK, "message": ""})
	})

	guarded := serviceauth.Middleware(verifier, func(w http.ResponseWriter, _ *http.Request, authErr error) {
		t.Errorf("serviceauth rejected request: %v", authErr)
		w.WriteHeader(http.StatusUnauthorized)
	})(coreMux)

	srv := httptest.NewServer(guarded)
	defer srv.Close()

	signer, err := serviceauth.NewSigner(secret, "linear-jobs", time.Minute)
	if err != nil {
		t.Fatalf("NewSigner: %v", err)
	}
	client, err := httpport.NewClient(httpport.Config{
		BaseURL:  srv.URL,
		Signer:   signer,
		Audience: "linear-core",
	})
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	ports := newCorePorts(client)

	req := httptest.NewRequestWithContext(withRequestAuthState(context.Background(), "lb_session=good"), http.MethodGet, "/api/jobs/applications", nil)
	req.Header.Set("Cookie", "lb_session=good")
	p, status, msg := ports.ProfileFromRequest(req.Context(), req)
	if status != 0 || p == nil || p.ID != "prof-42" || msg != "" {
		t.Fatalf("ProfileFromRequest = (%+v, %d, %q), want prof-42/0", p, status, msg)
	}
	if ports.IsImpersonating(req.Context()) {
		t.Fatalf("expected non-impersonating session")
	}

	reqImp := httptest.NewRequestWithContext(withRequestAuthState(context.Background(), "lb_session=good; imp=1"), http.MethodGet, "/api/jobs/applications", nil)
	reqImp.Header.Set("Cookie", "lb_session=good; imp=1")
	p, status, msg = ports.ProfileFromRequest(reqImp.Context(), reqImp)
	if status != 0 || p == nil || !ports.IsImpersonating(reqImp.Context()) || msg != "" {
		t.Fatalf("impersonating ProfileFromRequest = (%+v, %d, %q, imp=%v)", p, status, msg, ports.IsImpersonating(reqImp.Context()))
	}

	reqBad := httptest.NewRequestWithContext(withRequestAuthState(context.Background(), "lb_session=bad"), http.MethodGet, "/api/jobs/applications", nil)
	reqBad.Header.Set("Cookie", "lb_session=bad")
	p, status, _ = ports.ProfileFromRequest(reqBad.Context(), reqBad)
	if status != http.StatusUnauthorized || p != nil {
		t.Fatalf("bad cookie = (%+v, %d), want nil/401", p, status)
	}

	entStatus, entMsg := ports.Require(context.Background(), jobcontract.ResolveOptions{ProfileID: "prof-42"}, jobcontract.FlagAutoApply)
	if entStatus != http.StatusOK || entMsg != "" {
		t.Fatalf("Require = (%d, %q), want (200, \"\")", entStatus, entMsg)
	}
}

func TestStandaloneHandlerAuthAndImpersonationThroughHub(t *testing.T) {
	const secret = "test-internal-service-jwt-secret-0123456789"
	verifier, err := serviceauth.NewVerifier(secret, "linear-core", []string{"linear-jobs"})
	if err != nil {
		t.Fatal(err)
	}
	coreMux := http.NewServeMux()
	coreMux.HandleFunc("POST /api/internal/v1/auth/resolve-session", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Cookie string `json:"cookie"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		if !strings.Contains(req.Cookie, "lb_session=good") {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"profile_id":       "prof-42",
			"is_impersonating": strings.Contains(req.Cookie, "imp=1"),
		})
	})
	coreMux.HandleFunc("GET /api/internal/v1/profiles/prof-42", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(jobcontract.Profile{ID: "prof-42", Email: "ada@example.com"})
	})
	coreMux.HandleFunc("POST /api/internal/v1/entitlements/limit-reached-body", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"error":     "usage limit reached",
			"reason":    "usage_limit_reached",
			"key":       "tracked_jobs",
			"limit":     5,
			"remaining": 0,
			"period":    "day",
			"min_plan":  "pro",
			"feature":   "tracked_jobs",
		})
	})
	srv := httptest.NewServer(serviceauth.Middleware(verifier, func(w http.ResponseWriter, _ *http.Request, _ error) {
		w.WriteHeader(http.StatusUnauthorized)
	})(coreMux))
	defer srv.Close()

	signer, err := serviceauth.NewSigner(secret, "linear-jobs", time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	client, err := httpport.NewClient(httpport.Config{BaseURL: srv.URL, Signer: signer, Audience: "linear-core"})
	if err != nil {
		t.Fatal(err)
	}
	ports := newCorePorts(client)
	hub := jobhub.New(jobcontract.Deps{Auth: ports, Profiles: ports, Entitlements: ports}, jobcontract.Config{})
	handler := buildHTTPHandlerWithOptions(hub, nil, true, nil)

	// Unauthenticated request fails with 401.
	reqNoCookie := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/jobs/mail/threads", nil)
	recNoCookie := httptest.NewRecorder()
	handler.ServeHTTP(recNoCookie, reqNoCookie)
	if recNoCookie.Code != http.StatusUnauthorized {
		t.Fatalf("no cookie status = %d, want 401", recNoCookie.Code)
	}

	// Impersonated session resolves with status 0 and triggers memberOnlyGuard -> 403.
	reqImp := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/jobs/mail/threads", nil)
	reqImp.Header.Set("Cookie", "lb_session=good; imp=1")
	reqImp.Header.Set(logging.RequestIDHeader, "edge-req-99")
	recImp := httptest.NewRecorder()
	handler.ServeHTTP(recImp, reqImp)
	if recImp.Code != http.StatusForbidden {
		t.Fatalf("impersonated mail status = %d, want 403 (body=%s)", recImp.Code, recImp.Body.String())
	}
	if !strings.Contains(recImp.Body.String(), "impersonating") {
		t.Fatalf("impersonated mail body = %s, want impersonating refusal", recImp.Body.String())
	}
	if got := recImp.Header().Get(logging.RequestIDHeader); got != "edge-req-99" {
		t.Fatalf("X-Request-ID = %q, want edge-req-99", got)
	}

	// Impersonated POST / WebSocket / secret-path requests are globally blocked even outside memberOnlyPatterns.
	reqImpPost := httptest.NewRequestWithContext(withRequestAuthState(context.Background(), "lb_session=good; imp=1"), http.MethodPost, "/api/jobs/applications", nil)
	reqImpPost.Header.Set("Cookie", "lb_session=good; imp=1")
	if _, status, msg := ports.ProfileFromRequest(reqImpPost.Context(), reqImpPost); status != http.StatusForbidden || msg != "read-only while impersonating" {
		t.Fatalf("impersonated POST = (%d, %q), want 403 read-only", status, msg)
	}
	reqImpWS := httptest.NewRequestWithContext(withRequestAuthState(context.Background(), "lb_session=good; imp=1"), http.MethodGet, "/api/jobs/notifications/stream", nil)
	reqImpWS.Header.Set("Cookie", "lb_session=good; imp=1")
	reqImpWS.Header.Set("Upgrade", "websocket")
	if _, status, msg := ports.ProfileFromRequest(reqImpWS.Context(), reqImpWS); status != http.StatusForbidden || msg != "read-only while impersonating" {
		t.Fatalf("impersonated WS = (%d, %q), want 403 read-only", status, msg)
	}
	reqImpSecret := httptest.NewRequestWithContext(withRequestAuthState(context.Background(), "lb_session=good; imp=1"), http.MethodGet, "/api/jobs/private-workspace", nil)
	reqImpSecret.Header.Set("Cookie", "lb_session=good; imp=1")
	if _, status, msg := ports.ProfileFromRequest(reqImpSecret.Context(), reqImpSecret); status != http.StatusForbidden || msg != "hidden while impersonating" {
		t.Fatalf("impersonated secret path = (%d, %q), want 403 hidden", status, msg)
	}

	// LimitReachedBody matches embedded entitlementkit.LimitReachedBody shape.
	body := ports.LimitReachedBody(jobcontract.Allowance{Key: "tracked_jobs", Limit: 5, Period: "day"}, "tracked_jobs")
	if body["reason"] != "usage_limit_reached" || body["key"] != "tracked_jobs" || body["limit"] != float64(5) || body["min_plan"] != "pro" {
		t.Fatalf("LimitReachedBody = %+v", body)
	}

	// Untrusted default handler ignores caller-supplied X-Request-ID.
	untrusted := buildHTTPHandler(nil, nil)
	reqSpoof := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/healthz", nil)
	reqSpoof.Header.Set(logging.RequestIDHeader, "spoofed-id")
	recSpoof := httptest.NewRecorder()
	untrusted.ServeHTTP(recSpoof, reqSpoof)
	if got := recSpoof.Header().Get(logging.RequestIDHeader); got == "spoofed-id" || got == "" {
		t.Fatalf("default handler trusted spoofed X-Request-ID: %q", got)
	}

	// CORS preflight OPTIONS, credentialed GET, and duplicate Origin rejection.
	corsHandler := buildHTTPHandlerWithOptions(hub, nil, false, []string{"https://app.example.com"})
	reqPre := httptest.NewRequestWithContext(context.Background(), http.MethodOptions, "/api/jobs/mail/threads", nil)
	reqPre.Header.Set("Origin", " https://app.example.com ")
	recPre := httptest.NewRecorder()
	corsHandler.ServeHTTP(recPre, reqPre)
	if recPre.Code != http.StatusNoContent || recPre.Header().Get("Access-Control-Allow-Origin") != "https://app.example.com" || recPre.Header().Get("Access-Control-Allow-Credentials") != "true" || !strings.Contains(recPre.Header().Get("Access-Control-Allow-Headers"), "X-Companion-Build") {
		t.Fatalf("CORS preflight = %d %v", recPre.Code, recPre.Header())
	}
	reqGet := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/jobs/mail/threads", nil)
	reqGet.Header.Set("Origin", "https://app.example.com")
	recGet := httptest.NewRecorder()
	corsHandler.ServeHTTP(recGet, reqGet)
	if recGet.Header().Get("Access-Control-Allow-Origin") != "https://app.example.com" || recGet.Header().Get("Access-Control-Allow-Credentials") != "true" {
		t.Fatalf("CORS GET missing allow headers: %v", recGet.Header())
	}
	reqDup := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/jobs/mail/threads", nil)
	reqDup.Header.Add("Origin", "https://app.example.com")
	reqDup.Header.Add("Origin", "https://evil.example.com")
	recDup := httptest.NewRecorder()
	corsHandler.ServeHTTP(recDup, reqDup)
	if recDup.Code != http.StatusForbidden {
		t.Fatalf("duplicate Origin status = %d, want 403", recDup.Code)
	}

	// Multi-value Upgrade header blocks impersonated WebSocket upgrade.
	reqMultiWS := httptest.NewRequestWithContext(withRequestAuthState(context.Background(), "lb_session=good; imp=1"), http.MethodGet, "/api/jobs/notifications/stream", nil)
	reqMultiWS.Header.Set("Cookie", "lb_session=good; imp=1")
	reqMultiWS.Header.Add("Upgrade", "h2c")
	reqMultiWS.Header.Add("Upgrade", "websocket")
	if _, status, msg := ports.ProfileFromRequest(reqMultiWS.Context(), reqMultiWS); status != http.StatusForbidden || msg != "read-only while impersonating" {
		t.Fatalf("multi-value Upgrade impersonated WS = (%d, %q), want 403 read-only", status, msg)
	}
}

func TestSPADistDirServesJobsClientRoutes(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("<!doctype html><html><body>Jobs SPA</body></html>"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("SPA_DIST_DIR", dir)

	handler := buildHTTPHandler(nil, nil)

	req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/jobs/search", nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "Jobs SPA") {
		t.Fatalf("/jobs/search status=%d body=%q", rec.Code, rec.Body.String())
	}

	reqAPI := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/jobs/unknown", nil)
	recAPI := httptest.NewRecorder()
	handler.ServeHTTP(recAPI, reqAPI)
	if recAPI.Code != http.StatusNotFound {
		t.Fatalf("/api/jobs/unknown status=%d, want 404", recAPI.Code)
	}
}

func TestInitStandaloneMailAndFetchReceivedEmail(t *testing.T) {
	var authHeader string
	var requestPath string
	resendMock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		authHeader = r.Header.Get("Authorization")
		requestPath = r.URL.Path
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"id":      "email-99",
			"from":    "recruiter@example.com",
			"to":      []string{"ada@careers.example.com"},
			"subject": "Interview invite",
			"text":    "Are you free Tuesday?",
		})
	}))
	defer resendMock.Close()

	t.Setenv("RESEND_API_KEY", "re_test_key")
	t.Setenv("RESEND_WEBHOOK_SECRET", "whsec_test_secret")
	t.Setenv("RESEND_API_BASE_URL", resendMock.URL)
	t.Setenv("APP_URL", "https://jobs.example.com")
	t.Setenv("SMTP_FROM", "apply@example.com")
	t.Setenv("CAREERS_MAIL_DOMAIN", "careers.example.com")

	svc := initStandaloneMail()
	cfg := svc.Config()
	if cfg.ResendAPIKey != "re_test_key" || cfg.ResendWebhookSecret != "whsec_test_secret" {
		t.Fatalf("mail Config missing Resend fields: %+v", cfg)
	}
	if svc.AppBaseURL() != "https://jobs.example.com" {
		t.Fatalf("AppBaseURL = %q, want https://jobs.example.com", svc.AppBaseURL())
	}
	received, err := svc.FetchReceivedEmail(context.Background(), "email-99")
	if err != nil {
		t.Fatalf("FetchReceivedEmail error: %v", err)
	}
	if authHeader != "Bearer re_test_key" || requestPath != "/emails/receiving/email-99" {
		t.Fatalf("FetchReceivedEmail hit %q with auth %q", requestPath, authHeader)
	}
	if received == nil || received.Subject != "Interview invite" {
		t.Fatalf("FetchReceivedEmail = %+v", received)
	}

	// Empty RESEND_API_KEY still constructs a non-nil service carrying webhook/app metadata.
	t.Setenv("RESEND_API_KEY", "")
	t.Setenv("RESEND_WEBHOOK_SECRET", "whsec_inbound_only")
	inboundOnly := initStandaloneMail()
	if inboundOnly == nil || inboundOnly.Config().ResendWebhookSecret != "whsec_inbound_only" || inboundOnly.AppBaseURL() != "https://jobs.example.com" {
		t.Fatalf("expected non-nil inbound-only mail service with webhook & app metadata")
	}
}

func TestStandaloneOpenCORSAndMCPCookieGuard(t *testing.T) {
	hub := jobhub.New(jobcontract.Deps{Auth: fakeStandaloneAuth{}}, jobcontract.Config{})
	handler := buildHTTPHandlerWithOptions(hub, nil, false, []string{"https://app.example.com"})

	cases := []struct {
		name    string
		method  string
		path    string
		origin  string
		cookie  string
		want403 bool
	}{
		{
			name:    "cookie-auth authorize rejects unlisted origin",
			method:  http.MethodPost,
			path:    "/api/mcp/oauth/authorize",
			origin:  "https://evil.example",
			cookie:  "lb_session=good",
			want403: true,
		},
		{
			name:    "cookie-auth connected-apps list rejects unlisted origin",
			method:  http.MethodGet,
			path:    "/api/mcp/connected-apps",
			origin:  "https://evil.example",
			cookie:  "lb_session=good",
			want403: true,
		},
		{
			name:    "cookie-auth connected-apps delete rejects unlisted origin",
			method:  http.MethodDelete,
			path:    "/api/mcp/connected-apps/123",
			origin:  "https://evil.example",
			cookie:  "lb_session=good",
			want403: true,
		},
		{
			name:    "mcp endpoint rejects cookie-bearing cross-origin request",
			method:  http.MethodPost,
			path:    "/api/mcp",
			origin:  "https://claude.ai",
			cookie:  "lb_session=good",
			want403: true,
		},
		{
			name:    "oauth token rejects cookie-bearing cross-origin request",
			method:  http.MethodPost,
			path:    "/api/oauth/token",
			origin:  "https://claude.ai",
			cookie:  "lb_session=good",
			want403: true,
		},
		{
			name:    "mcp endpoint allows cookieless well-formed https origin",
			method:  http.MethodPost,
			path:    "/api/mcp",
			origin:  "https://claude.ai",
			want403: false,
		},
		{
			name:    "oauth token allows cookieless well-formed https origin",
			method:  http.MethodPost,
			path:    "/api/oauth/token",
			origin:  "https://claude.ai",
			want403: false,
		},
		{
			name:    "discovery metadata allows cookieless well-formed https origin",
			method:  http.MethodGet,
			path:    "/.well-known/oauth-protected-resource",
			origin:  "https://claude.ai",
			want403: false,
		},
		{
			name:    "discovery metadata rejects opaque null origin",
			method:  http.MethodGet,
			path:    "/.well-known/oauth-protected-resource",
			origin:  "null",
			want403: true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequestWithContext(context.Background(), tc.method, tc.path, nil)
			if tc.origin != "" {
				req.Header.Set("Origin", tc.origin)
			}
			if tc.cookie != "" {
				req.Header.Set("Cookie", tc.cookie)
			}
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)
			got403 := rec.Code == http.StatusForbidden && strings.Contains(rec.Body.String(), "origin_not_allowed")
			if got403 != tc.want403 {
				t.Fatalf("status=%d body=%q got403=%v want403=%v", rec.Code, rec.Body.String(), got403, tc.want403)
			}
		})
	}
}

func TestStandaloneDefaultsAndHostedDraftCeiling(t *testing.T) {
	flags := defaultStandaloneFlags()
	if !flags[string(jobcontract.FlagJobsAiApply)] {
		t.Fatalf("expected FlagJobsAiApply default true in standalone flags")
	}
	if !flags[string(jobcontract.FlagJobs)] || !flags[string(jobcontract.FlagJobsHiring)] {
		t.Fatalf("expected core standalone flags enabled: %+v", flags)
	}

	if got := hostedDraftDailyCeilingCents(); got != 50 {
		t.Fatalf("default hostedDraftDailyCeilingCents = %d, want 50", got)
	}
	t.Setenv("ACCOUNT_AI_DAILY_CEILING_CENTS", "125")
	if got := hostedDraftDailyCeilingCents(); got != 125 {
		t.Fatalf("ACCOUNT_AI_DAILY_CEILING_CENTS override = %d, want 125", got)
	}
	t.Setenv("ACCOUNT_AI_DAILY_CEILING_CENTS", "0")
	t.Setenv("AI_HOSTED_DRAFT_DAILY_CEILING_CENTS", "75")
	if got := hostedDraftDailyCeilingCents(); got != 0 {
		t.Fatalf("explicit canonical 0 should override legacy var, got %d", got)
	}
}

type fakeStandaloneAuth struct{}

func (fakeStandaloneAuth) ProfileFromRequest(context.Context, *http.Request) (*jobcontract.Profile, int, string) {
	return nil, http.StatusUnauthorized, "unauthorized"
}
func (fakeStandaloneAuth) IsImpersonating(context.Context) bool { return false }
