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
	for _, name := range []string{"list_unread_mail", "get_preferences", "list_matches", "decide_match"} {
		if slices.ContainsFunc(s.Tools, func(tool mcp.Tool) bool { return tool.Name == name }) {
			t.Errorf("listed disabled %s", name)
		}
		w := httptest.NewRecorder()
		s.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/mcp", strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"`+name+`"}}`)))
		if !strings.Contains(w.Body.String(), "-32602") {
			t.Errorf("%s returned %s", name, w.Body)
		}
	}
	if !slices.ContainsFunc(s.Tools, func(tool mcp.Tool) bool { return tool.Name == "get_setup_status" }) {
		t.Error("expected get_setup_status to remain available when sub-flags are off")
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
	if !names["list_unread_mail"] || !names["decide_match"] {
		t.Fatal("flags did not reopen tools")
	}
}

func TestMCPContributionNilProfileSafetyAndRichPromptsTemplates(t *testing.T) {
	ctx := context.Background()
	h := &Handler{}

	// Nil-profile discovery must never panic if any tool or prompt completer is invoked.
	contrib := h.MCPContribution(ctx, nil)
	if len(contrib.Resources) == 0 || len(contrib.ResourceTemplates) == 0 || len(contrib.Prompts) < 3 {
		t.Fatalf("expected resources, templates, and prompts in MCPContribution: %+v", contrib)
	}
	for _, tool := range contrib.Tools {
		out, err := tool.Run(ctx, map[string]any{})
		if out != nil || err == nil || !strings.Contains(err.Error(), "Sign in required") {
			t.Fatalf("tool %s with nil profile = %v, %v; want Sign in required", tool.Name, out, err)
		}
	}

	// Parameterized prompts and resource templates work through mcp.Server.
	s := mcp.Server{
		Scopes:            []string{scopeRead, scopeWrite},
		Tools:             contrib.Tools,
		Resources:         contrib.Resources,
		ResourceTemplates: contrib.ResourceTemplates,
		Prompts:           contrib.Prompts,
	}
	call := func(body string) string {
		t.Helper()
		w := httptest.NewRecorder()
		s.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/mcp", strings.NewReader(body)))
		return w.Body.String()
	}
	resList := call(`{"jsonrpc":"2.0","id":1,"method":"resources/list"}`)
	if !strings.Contains(resList, "linearbits://jobs/pipeline") {
		t.Fatalf("missing jobs pipeline resource: %s", resList)
	}
	tplList := call(`{"jsonrpc":"2.0","id":2,"method":"resources/templates/list"}`)
	if !strings.Contains(tplList, "linearbits://jobs/application/{id}") {
		t.Fatalf("missing job application template: %s", tplList)
	}
	promptOut := call(`{"jsonrpc":"2.0","id":3,"method":"prompts/get","params":{"name":"draft_follow_up","arguments":{"applicationId":"app-1","tone":"warm"}}}`)
	if !strings.Contains(promptOut, "app-1") || !strings.Contains(promptOut, "warm") {
		t.Fatalf("unexpected draft_follow_up output: %s", promptOut)
	}
	blankApp := call(`{"jsonrpc":"2.0","id":4,"method":"prompts/get","params":{"name":"draft_follow_up","arguments":{"applicationId":"   "}}}`)
	if !strings.Contains(blankApp, "-32602") {
		t.Fatalf("expected missing required argument error, got %s", blankApp)
	}
}

func TestMCPContributionOmitsHostProviderToolsAndAllowsDesktopSchemes(t *testing.T) {
	h := &Handler{}
	h.SetMCPProvider(func(context.Context, *jobcontract.Profile) []mcp.Tool {
		return []mcp.Tool{{Name: "get_learning_progress", Scope: "learn:read"}}
	})
	contrib := h.MCPContribution(context.Background(), nil)
	if slices.ContainsFunc(contrib.Tools, func(tool mcp.Tool) bool { return tool.Name == "get_learning_progress" }) {
		t.Fatal("MCPContribution must not echo host mcpProvider tools")
	}
	if !slices.ContainsFunc(h.mcpTools(context.Background(), nil), func(tool mcp.Tool) bool { return tool.Name == "get_learning_progress" }) {
		t.Fatal("standalone mcpTools must still include host mcpProvider tools")
	}
	for _, good := range []string{"cursor://anysphere.cursor-mcp/oauth/callback", "vscode://mcp/callback", "http://127.0.0.1:4321/cb"} {
		if !validRedirectURI(good) {
			t.Errorf("expected valid redirect URI %q", good)
		}
	}
	for _, bad := range []string{"javascript:alert(1)", "file:///etc/passwd", "data:text/html,hi"} {
		if validRedirectURI(bad) {
			t.Errorf("expected invalid redirect URI %q", bad)
		}
	}
}
