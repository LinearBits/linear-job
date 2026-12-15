package jobhub

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// Assistants, Telegram and résumé-link visitors carry no Jobs session, so the
// preview audience cannot judge them at the route; only the release flag does.
// Stub handlers stand in for the real ones (which need a database): the test
// is about which guard each pattern gets.
func TestConnectorAndPublicRoutesSkipThePreviewAudience(t *testing.T) {
	const reached = 299
	stub := func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(reached) }
	open := []struct{ pattern, method, path string }{
		{"GET /.well-known/oauth-authorization-server", http.MethodGet, "/.well-known/oauth-authorization-server"},
		{"GET /.well-known/oauth-protected-resource", http.MethodGet, "/.well-known/oauth-protected-resource"},
		{"GET /.well-known/oauth-protected-resource/api/mcp", http.MethodGet, "/.well-known/oauth-protected-resource/api/mcp"},
		{"POST /api/oauth/register", http.MethodPost, "/api/oauth/register"},
		{"POST /api/oauth/token", http.MethodPost, "/api/oauth/token"},
		{"POST /api/oauth/revoke", http.MethodPost, "/api/oauth/revoke"},
		{"POST /api/mcp", http.MethodPost, "/api/mcp"},
		{"POST /api/telegram/webhook", http.MethodPost, "/api/telegram/webhook"},
		{"GET /api/public/resumes/{slug}", http.MethodGet, "/api/public/resumes/abc123"},
	}
	serve := func(gate jobcontract.StaticGate, method, path string) *httptest.ResponseRecorder {
		hub := New(Deps{Auth: fakeAuth{}}, Config{})
		hub.SetFeatureGate(gate)
		mux := http.NewServeMux()
		router := memberRouter{mux: mux, hub: hub}
		for _, route := range open {
			router.HandleFunc(route.pattern, stub)
		}
		router.HandleFunc("GET /api/jobs/geo/search", stub)
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(method, path, strings.NewReader("{}")))
		return res
	}
	preview := jobcontract.StaticGate{jobcontract.FlagJobs: true, jobcontract.FlagJobsCustomers: false}
	for _, route := range open {
		if res := serve(preview, route.method, route.path); res.Code != reached {
			t.Errorf("%s %s during the preview = %d %s, want the handler", route.method, route.path, res.Code, res.Body)
		}
	}
	if res := serve(preview, http.MethodGet, "/api/jobs/geo/search"); res.Code != http.StatusForbidden {
		t.Fatalf("member route during the preview = %d, want 403", res.Code)
	}
	if res := serve(jobcontract.StaticGate{jobcontract.FlagJobs: false}, http.MethodPost, "/api/mcp"); res.Code != http.StatusServiceUnavailable {
		t.Fatalf("MCP with jobs off = %d, want 503", res.Code)
	}
}

func TestConnectorAudienceFollowsThePreviewAndSuspension(t *testing.T) {
	ctx := context.Background()
	hub := New(Deps{}, Config{})
	hub.SetFeatureGate(jobcontract.StaticGate{jobcontract.FlagJobs: true, jobcontract.FlagJobsCustomers: false})
	suspended := &jobcontract.Profile{ID: admin.ID, AdminRole: jobcontract.RoleAdmin, AccountStatus: "suspended"}
	cases := []struct {
		name string
		p    *jobcontract.Profile
		want bool
	}{
		{"admin", admin, true},
		{"learner during preview", learner, false},
		{"guest", guest, false},
		{"nil", nil, false},
		{"suspended admin", suspended, false},
	}
	for _, tc := range cases {
		if got := hub.connectorAudience(ctx, tc.p); got != tc.want {
			t.Errorf("%s: allowed = %v, want %v", tc.name, got, tc.want)
		}
	}
	hub.SetFeatureGate(jobcontract.StaticGate{jobcontract.FlagJobs: true, jobcontract.FlagJobsCustomers: true})
	if !hub.connectorAudience(ctx, learner) {
		t.Error("a member outside the preview was refused")
	}
	if hub.connectorAudience(ctx, suspended) {
		t.Error("a suspended account was allowed outside the preview")
	}
}
