package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/jobcontract/httpport"
	"github.com/LinearBits/linear-bits/shared/logging"
	"github.com/LinearBits/linear-bits/shared/serviceauth"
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
		_ = json.NewEncoder(w).Encode(map[string]string{"ProfileID": "prof-42"})
	})
	coreMux.HandleFunc("GET /api/internal/v1/profiles/prof-42", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(jobcontract.Profile{ID: "prof-42", Email: "ada@example.com"})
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

	req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/jobs/applications", nil)
	req.Header.Set("Cookie", "lb_session=good")
	p, status, msg := ports.ProfileFromRequest(context.Background(), req)
	if status != http.StatusOK || p == nil || p.ID != "prof-42" || msg != "" {
		t.Fatalf("ProfileFromRequest = (%+v, %d, %q), want prof-42/200", p, status, msg)
	}

	reqBad := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/jobs/applications", nil)
	reqBad.Header.Set("Cookie", "lb_session=bad")
	p, status, _ = ports.ProfileFromRequest(context.Background(), reqBad)
	if status != http.StatusUnauthorized || p != nil {
		t.Fatalf("bad cookie = (%+v, %d), want nil/401", p, status)
	}

	entStatus, entMsg := ports.Require(context.Background(), jobcontract.ResolveOptions{ProfileID: "prof-42"}, jobcontract.FlagAutoApply)
	if entStatus != http.StatusOK || entMsg != "" {
		t.Fatalf("Require = (%d, %q), want (200, \"\")", entStatus, entMsg)
	}
}
