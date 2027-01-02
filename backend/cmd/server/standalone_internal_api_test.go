package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/jobcontract/httpport"
	"github.com/LinearBits/linear-bits/shared/logging"
	"github.com/LinearBits/linear-bits/shared/serviceauth"

	jobhub "github.com/LinearBits/linear-job"
	"github.com/LinearBits/linear-job/internal/config"
)

func TestStandaloneInternalAPIGuardsAndRoutes(t *testing.T) {
	const secret = "jobs-standalone-internal-secret-0123456789"
	verifier, err := serviceauth.NewVerifier(secret, "linear-jobs", []string{"linear-core", "linear-erp"})
	if err != nil {
		t.Fatal(err)
	}
	signer, err := serviceauth.NewSigner(secret, "linear-core", time.Minute)
	if err != nil {
		t.Fatal(err)
	}

	hub := jobhub.New(jobcontract.Deps{}, jobcontract.Config{HostManagedMCP: false})
	handler := wrapStandaloneInternalRoutes(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusTeapot)
	}), hub, nil, standaloneWiring{verifier: verifier})

	unauthReq := httptest.NewRequest(http.MethodPost, "/api/internal/v1/mcp/discover", bytes.NewReader([]byte(`{"profile_id":"p1"}`)))
	unauthRec := httptest.NewRecorder()
	handler.ServeHTTP(unauthRec, unauthReq)
	if unauthRec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated /mcp/discover = %d, want 401", unauthRec.Code)
	}

	tok, err := signer.Sign(serviceauth.IdentityClaims{Audience: "linear-jobs", Scope: logging.ScopePlatform})
	if err != nil {
		t.Fatal(err)
	}
	discReq := httptest.NewRequest(http.MethodPost, "/api/internal/v1/mcp/discover", bytes.NewReader([]byte(`{"profile_id":"p1"}`)))
	discReq.Header.Set(serviceauth.AuthorizationHeader, serviceauth.BearerPrefix+tok)
	discReq.Header.Set(serviceauth.ScopeHeader, logging.ScopePlatform)
	discRec := httptest.NewRecorder()
	handler.ServeHTTP(discRec, discReq)
	if discRec.Code != http.StatusOK {
		t.Fatalf("signed /mcp/discover = %d (%s), want 200", discRec.Code, discRec.Body.String())
	}
	var contrib httpport.RemoteMCPContribution
	if err := json.Unmarshal(discRec.Body.Bytes(), &contrib); err != nil {
		t.Fatalf("decode /mcp/discover: %v", err)
	}
	if len(contrib.Tools) == 0 {
		t.Fatalf("expected Jobs MCP tools in discovery response")
	}

	// Verify /api/internal/v1/events/webhook validates input and accepts idempotent webhook events without DB panic.
	whReq := httptest.NewRequest(http.MethodPost, "/api/internal/v1/events/webhook", bytes.NewReader([]byte(`{"id":7,"topic":"billing.updated","profile_id":"p1"}`)))
	whReq.Header.Set(serviceauth.AuthorizationHeader, serviceauth.BearerPrefix+tok)
	whReq.Header.Set(serviceauth.ScopeHeader, logging.ScopePlatform)
	whRec := httptest.NewRecorder()
	handler.ServeHTTP(whRec, whReq)
	if whRec.Code != http.StatusNoContent {
		t.Fatalf("signed /events/webhook = %d (%s), want 204", whRec.Code, whRec.Body.String())
	}

	// Verify non-internal routes still pass through to base handler.
	pubReq := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	pubRec := httptest.NewRecorder()
	handler.ServeHTTP(pubRec, pubReq)
	if pubRec.Code != http.StatusTeapot {
		t.Fatalf("non-internal pass-through = %d, want 418", pubRec.Code)
	}
}

func TestStandaloneFlagSyncAndBYOKAndHiringWiring(t *testing.T) {
	const secret = "jobs-standalone-wiring-secret-0123456789"
	coreMux := http.NewServeMux()
	coreMux.HandleFunc("GET /api/internal/v1/flags", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"flags": map[string]bool{
				"jobs":          true,
				"jobs_ai_apply": true,
				"jobs_hiring":   false,
			},
		})
	})
	coreMux.HandleFunc("POST /api/internal/v1/ai/byok-resolve", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"configured": true,
			"credential": map[string]any{
				"Provider":  "openai",
				"APIKey":    "sk-test-byok",
				"HasAPIKey": true,
			},
		})
	})
	coreMux.HandleFunc("POST /api/internal/v1/storage/active-upload", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"provider": "google_drive",
			"remoteId": "drv-1",
			"url":      "https://drive.google.com/file/d/drv-1",
			"filename": "resume.pdf",
			"size":     3,
		})
	})
	coreMux.HandleFunc("GET /api/internal/v1/hiring/status", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	srv := httptest.NewServer(coreMux)
	defer srv.Close()

	signer, err := serviceauth.NewSigner(secret, "linear-jobs", time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	client, err := httpport.NewClient(httpport.Config{
		BaseURL:  srv.URL,
		Signer:   signer,
		Audience: "linear-core",
	})
	if err != nil {
		t.Fatal(err)
	}
	ports := newCorePorts(client)
	cred, ok, err := ports.GetAIProviderForProfile(context.Background(), "p1", "openai")
	if err != nil || !ok || cred.APIKey != "sk-test-byok" {
		t.Fatalf("GetAIProviderForProfile = (%+v, %v, %v)", cred, ok, err)
	}
	key, ok, err := ports.GetOpenAIKeyForProfile(context.Background(), "p1")
	if err != nil || !ok || key != "sk-test-byok" {
		t.Fatalf("GetOpenAIKeyForProfile = (%q, %v, %v)", key, ok, err)
	}
	upload, err := ports.UploadToActiveStorage(context.Background(), "p1", "resume.pdf", "application/pdf", []byte("pdf"))
	if err != nil || upload.RemoteID != "drv-1" {
		t.Fatalf("UploadToActiveStorage = (%+v, %v)", upload, err)
	}

	t.Setenv("ERP_API_URL", srv.URL)
	var deps jobcontract.Deps
	wiring := configureStandaloneDeps(&deps, config.StandaloneConfig{
		CoreAPIURL:               srv.URL,
		InternalServiceJWTSecret: secret,
	}, client, signer)
	if deps.AdminAudit == nil || deps.HostedDraftSpendGuard == nil {
		t.Fatal("expected AdminAudit and HostedDraftSpendGuard wired")
	}
	if wiring.flags == nil {
		t.Fatal("expected flagsync gate wired")
	}
	gate := jobsFlagSyncGate{gate: wiring.flags}
	if !gate.Enabled(context.Background(), jobcontract.FlagJobsAiApply) {
		t.Fatal("expected FlagJobsAiApply true from synced core flags")
	}
	if gate.Enabled(context.Background(), jobcontract.FlagJobsHiring) {
		t.Fatal("expected FlagJobsHiring false from synced core flags")
	}
	if wiring.erpHiring == nil || !wiring.erpHiring.Available(context.Background()) {
		t.Fatal("expected ERP hiring HTTP adapter wired and available")
	}
}

func TestHandleInternalWebhookErrorsAndRetryableErasure(t *testing.T) {
	post := func(h http.HandlerFunc, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/internal/v1/events/webhook", bytes.NewReader([]byte(body)))
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	t.Run("duplicate returns 204 without erasing", func(t *testing.T) {
		erased := false
		h := handleInternalWebhookWithOps(internalWebhookOps{
			recordDelivery: func(context.Context, string, string) (bool, error) { return false, nil },
			eraseProfile: func(context.Context, string, string) error {
				erased = true
				return nil
			},
		})
		rec := post(h, `{"id":1,"topic":"account.erased","profile_id":"p1"}`)
		if rec.Code != http.StatusNoContent || erased {
			t.Fatalf("code=%d erased=%v, want 204/false", rec.Code, erased)
		}
	})

	t.Run("db error returns 500 without erasing", func(t *testing.T) {
		erased := false
		h := handleInternalWebhookWithOps(internalWebhookOps{
			recordDelivery: func(context.Context, string, string) (bool, error) { return false, errors.New("db down") },
			eraseProfile: func(context.Context, string, string) error {
				erased = true
				return nil
			},
		})
		rec := post(h, `{"id":2,"topic":"account.erased","profile_id":"p1"}`)
		if rec.Code != http.StatusInternalServerError || erased {
			t.Fatalf("code=%d erased=%v, want 500/false", rec.Code, erased)
		}
	})

	t.Run("erasure error deletes delivery row and returns 500", func(t *testing.T) {
		var deletedEvent, deletedTopic string
		h := handleInternalWebhookWithOps(internalWebhookOps{
			recordDelivery: func(context.Context, string, string) (bool, error) { return true, nil },
			deleteDelivery: func(_ context.Context, eventID, topic string) error {
				deletedEvent, deletedTopic = eventID, topic
				return nil
			},
			eraseProfile: func(context.Context, string, string) error { return errors.New("erase failed") },
		})
		rec := post(h, `{"id":3,"topic":"account.erased","profile_id":"p1"}`)
		if rec.Code != http.StatusInternalServerError {
			t.Fatalf("code=%d, want 500", rec.Code)
		}
		if deletedEvent != "3" || deletedTopic != "account.erased" {
			t.Fatalf("deleted=(%q,%q), want (3,account.erased)", deletedEvent, deletedTopic)
		}
	})

	t.Run("erasure success retains delivery row and propagates verified email", func(t *testing.T) {
		deleted := false
		var gotProfile, gotEmail string
		h := handleInternalWebhookWithOps(internalWebhookOps{
			recordDelivery: func(context.Context, string, string) (bool, error) { return true, nil },
			deleteDelivery: func(context.Context, string, string) error {
				deleted = true
				return nil
			},
			eraseProfile: func(_ context.Context, pid, email string) error {
				gotProfile, gotEmail = pid, email
				return nil
			},
		})
		rec := post(h, `{"id":4,"topic":"account.erased","profile_id":"p1","payload":{"verified_email":"Ada@Example.COM"}}`)
		if rec.Code != http.StatusNoContent || deleted || gotProfile != "p1" || gotEmail != "Ada@Example.COM" {
			t.Fatalf("code=%d deleted=%v profile=%q email=%q", rec.Code, deleted, gotProfile, gotEmail)
		}
	})
}

func TestRequestAuthStateExpiresAfterTTL(t *testing.T) {
	const secret = "jobs-session-ttl-test-secret-0123456789"
	sessionValid := true
	resolveCalls := 0
	coreMux := http.NewServeMux()
	coreMux.HandleFunc("POST /api/internal/v1/auth/resolve-session", func(w http.ResponseWriter, _ *http.Request) {
		resolveCalls++
		if !sessionValid {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(httpport.SessionIdentity{ProfileID: "prof-1"})
	})
	coreMux.HandleFunc("GET /api/internal/v1/profiles/prof-1", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(jobcontract.Profile{ID: "prof-1"})
	})
	srv := httptest.NewServer(coreMux)
	defer srv.Close()

	signer, err := serviceauth.NewSigner(secret, "linear-jobs", time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	client, err := httpport.NewClient(httpport.Config{
		BaseURL:  srv.URL,
		Signer:   signer,
		Audience: "linear-core",
	})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	ports := newCorePorts(client)
	ports.now = func() time.Time { return now }

	req := httptest.NewRequestWithContext(withRequestAuthState(context.Background(), "lb_session=abc"), http.MethodGet, "/api/jobs/notifications/stream", nil)
	req.Header.Set("Cookie", "lb_session=abc")

	_ = ports.IsImpersonating(req.Context())
	p, status, _ := ports.ProfileFromRequest(req.Context(), req)
	if status != 0 || p == nil || resolveCalls != 1 {
		t.Fatalf("within TTL: status=%d profile=%+v calls=%d, want 0/non-nil/1", status, p, resolveCalls)
	}

	sessionValid = false
	now = now.Add(requestSessionCacheTTL + time.Millisecond)
	p, status, _ = ports.ProfileFromRequest(req.Context(), req)
	if status != http.StatusUnauthorized || p != nil || resolveCalls != 2 {
		t.Fatalf("after TTL revocation: status=%d profile=%+v calls=%d, want 401/nil/2", status, p, resolveCalls)
	}
}
