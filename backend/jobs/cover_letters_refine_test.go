package jobs

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
)

func TestNormalizeTone(t *testing.T) {
	cases := map[string]string{
		"professional":   "professional",
		"Enthusiastic":   "enthusiastic",
		"  Formal  ":     "formal",
		"conversational": "conversational",
		"concise":        "concise",
		"":               "professional",
		"unknown-tone":   "professional",
		"'; DROP TABLE;": "professional", // arbitrary text never reaches the prompt/DB
	}
	for in, want := range cases {
		if got := normalizeTone(in); got != want {
			t.Errorf("normalizeTone(%q) = %q, want %q", in, got, want)
		}
	}
}

// serveRefine drives the cover-letter refine handler. proProfile passes the
// FeatureAIResume gate; with no AI client configured the handler should reach the
// 503 "not configured" branch only after validation passes.
func serveRefine(t *testing.T, body string) *httptest.ResponseRecorder {
	t.Helper()
	h := newTestHandler(nil, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	req := httptest.NewRequest(http.MethodPost, "/api/jobs/cover-letters/refine", bytes.NewBufferString(body))
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, req)
	return res
}

func TestRefineCoverLetterValidation(t *testing.T) {
	cases := []struct {
		name string
		body string
		want int
	}{
		{"missing text", `{"instruction":"be concise"}`, http.StatusBadRequest},
		{"blank text", `{"text":"   ","instruction":"be concise"}`, http.StatusBadRequest},
		{"missing instruction", `{"text":"Dear team, I am excited."}`, http.StatusBadRequest},
		{"malformed json", `{`, http.StatusBadRequest},
		// Valid input, but no AI client configured in the test handler → 503.
		{"valid but no AI", `{"text":"Dear team, I am excited to apply.","instruction":"make it more concise"}`, http.StatusServiceUnavailable},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			res := serveRefine(t, tc.body)
			if res.Code != tc.want {
				t.Fatalf("status = %d, want %d (body %s)", res.Code, tc.want, res.Body.String())
			}
		})
	}
}

func TestHostedCoverLetterUnavailableDoesNotFallBackToBYOK(t *testing.T) {
	h := newTestHandler(nil, fakeAuth{p: proProfile()}, nil, fakeAIKeys{key: "test-owned", ok: true}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	req := httptest.NewRequest(http.MethodPost, "/api/jobs/cover-letters/generate", bytes.NewBufferString(`{"resumeId":"resume-1","jobId":"job-1","hosted":true}`))
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, req)
	if res.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want %d (body %s)", res.Code, http.StatusNotFound, res.Body.String())
	}
}

func TestCoverLetterAIGateUsesSelectedRuntime(t *testing.T) {
	t.Setenv("BILLING_DEV_UNLOCK", "")
	personal := fakeProviderKeys{
		active:      profile.AIProviderCredential{Provider: "anthropic", APIKey: "test-owned", Model: "claude-sonnet-4-6"},
		activeFound: true,
	}
	platformSelected := fakeProviderListKeys{
		fakeProviderKeys: fakeProviderKeys{fakeAIKeys: fakeAIKeys{key: "legacy-owned", ok: true}},
		providers: []profile.AIProviderIntegrationStatus{
			{Provider: "openai", Configured: true, Model: "gpt-4o"},
		},
	}
	for _, tc := range []struct {
		name     string
		plan     string
		status   string
		keys     AIKeyStore
		platform *resumeopenai.Client
		want     int
	}{
		{name: "legacy personal key", plan: "free", keys: fakeAIKeys{key: "legacy-owned", ok: true}, want: http.StatusBadRequest},
		{name: "selected personal provider", plan: "free", keys: personal, want: http.StatusBadRequest},
		{name: "saved key with platform selected", plan: "free", keys: platformSelected, platform: resumeopenai.NewClientWithKey("test-platform"), want: http.StatusPaymentRequired},
		{name: "platform AI without entitlement", plan: "free", platform: resumeopenai.NewClientWithKey("test-platform"), want: http.StatusPaymentRequired},
		{name: "entitled platform AI", plan: "pro", status: "active", platform: resumeopenai.NewClientWithKey("test-platform"), want: http.StatusBadRequest},
	} {
		for _, path := range []string{"/api/jobs/cover-letters/generate", "/api/jobs/cover-letters/refine"} {
			t.Run(tc.name+path, func(t *testing.T) {
				candidate := &profile.Profile{ID: testProfileID, PlanID: tc.plan, SubscriptionStatus: tc.status}
				h := newTestHandler(nil, fakeAuth{p: candidate}, nil, tc.keys, tc.platform, nil)
				mux := http.NewServeMux()
				h.Register(mux)
				res := httptest.NewRecorder()
				mux.ServeHTTP(res, httptest.NewRequest(http.MethodPost, path, bytes.NewBufferString(`{}`)))
				if res.Code != tc.want {
					t.Fatalf("status = %d, want %d (body %s)", res.Code, tc.want, res.Body.String())
				}
			})
		}
	}
}
