package jobs

import (
	"context"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mcp"
)

func TestMCPConsentUsesAvailableScopes(t *testing.T) {
	h := &Handler{}
	ctx := context.Background()
	if _, valid := normalizeScopes("learn:read", h.mcpScopes(ctx, nil)); valid {
		t.Fatal("unmounted scope accepted")
	}
	h.SetMCPProvider(func(ctx context.Context, p *jobcontract.Profile) []mcp.Tool {
		return []mcp.Tool{{Scope: "learn:read"}, {Scope: "learn:read"}, {Scope: "workspace:read"}}
	})
	supported := h.mcpScopes(ctx, nil)
	if !slices.Equal(supported, []string{"jobs:read", "jobs:write", "learn:read", "workspace:read"}) {
		t.Fatal(supported)
	}
	for _, tc := range []struct{ raw, want string }{
		{"", "jobs:read"}, {"jobs:write", "jobs:read jobs:write"},
		{"learn:read learn:read workspace:read", "learn:read workspace:read"},
		{"learn:read jobs:write", "jobs:read learn:read jobs:write"},
		{"learn:read learn:write", ""}, {"JOBS:READ", ""}, {"erp:read", ""},
	} {
		if got, ok := normalizeScopes(tc.raw, supported); got != tc.want || ok != (tc.want != "") {
			t.Errorf("scopes %q became %q, %v", tc.raw, got, ok)
		}
	}
}

func TestMCPFeatureFlagsGateCallsAndDiscovery(t *testing.T) {
	h := &Handler{}
	p := &jobcontract.Profile{ID: "test"}
	flags := jobcontract.StaticGate{jobcontract.FlagJobsInbox: false, jobcontract.FlagJobsAiApply: false}
	h.SetMCPFlags(flags)
	s := mcp.Server{Tools: h.mcpTools(context.Background(), p), Scopes: []string{scopeRead, scopeWrite}}
	for _, name := range []string{"list_unread_mail", "get_setup_status", "get_preferences", "list_matches", "decide_match", "set_autopilot"} {
		if slices.ContainsFunc(s.Tools, func(tool mcp.Tool) bool { return tool.Name == name }) {
			t.Errorf("listed disabled %s", name)
		}
		w := httptest.NewRecorder()
		s.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/mcp", strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"`+name+`"}}`)))
		if !strings.Contains(w.Body.String(), "-32602") {
			t.Errorf("%s returned %s", name, w.Body)
		}
	}
	flags[jobcontract.FlagJobsInbox] = true
	flags[jobcontract.FlagJobsAiApply] = true
	names := map[string]bool{}
	for _, tool := range h.mcpTools(context.Background(), p) {
		if names[tool.Name] || tool.Run == nil || tool.Annotations.ReadOnly != (tool.Scope == scopeRead) {
			t.Fatalf("invalid tool %s", tool.Name)
		}
		names[tool.Name] = true
	}
	if !names["list_unread_mail"] || !names["set_autopilot"] {
		t.Fatal("flags did not reopen tools")
	}
}
