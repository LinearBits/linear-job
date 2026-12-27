package jobs

import (
	"context"
	"slices"
	"strings"
	"testing"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mcp"
	"github.com/LinearBits/linear-bits/shared/mcp/mcptest"
)

func jobsPrompt(t *testing.T, h *Handler, p *jobcontract.Profile, name string) mcp.Prompt {
	t.Helper()
	prompts := h.mcpPrompts(p)
	i := slices.IndexFunc(prompts, func(pr mcp.Prompt) bool { return pr.Name == name })
	if i < 0 {
		t.Fatalf("no prompt %s", name)
	}
	return prompts[i]
}

func TestMCPPromptsMatchTheirTools(t *testing.T) {
	contrib := (&Handler{}).MCPContribution(t.Context(), nil)
	// The host serves these Learn tools beside the Jobs ones, and checks the
	// whole catalog in its own TestPlatformMCPJobsPromptsMatchTheCatalog.
	tools := append(contrib.Tools, mcp.Tool{Name: "search_learning"}, mcp.Tool{Name: "get_learning_progress"})
	mcptest.CheckPrompts(t, tools, contrib.Prompts)
}

func TestMCPPromptTexts(t *testing.T) {
	h := &Handler{}
	for _, tc := range []struct {
		name string
		args map[string]string
		want string
	}{
		{"draft_follow_up", map[string]string{"applicationId": "app-1"}, `Tone: "concise and professional". Work out how long`},
		{"draft_follow_up", map[string]string{"applicationId": "app-1", "daysSince": "10"}, `Days since I last heard from them: "10".`},
		{"prepare_for_role", nil, "Ask which job I want to prepare for"},
		{"find_roles", map[string]string{"remote": "hybrid"}, `Help me find roles that fit. Work setup: "hybrid".`},
		{"thank_you_note", map[string]string{"application": "Acme"}, `Tone: "warm". Ask me who I spoke with.`},
	} {
		got, err := jobsPrompt(t, h, nil, tc.name).Render(t.Context(), tc.args)
		if err != nil || !strings.Contains(got, tc.want) {
			t.Errorf("%s = %v\n%s\nwant %s", tc.name, err, got, tc.want)
		}
	}
}

type promptApplicationStore struct {
	Store
	owner, search string
}

func (s *promptApplicationStore) ListApplications(_ context.Context, owner string, _, _ int, _, search string) (ApplicationsPage, error) {
	s.owner, s.search = owner, search
	return ApplicationsPage{Applications: []Application{
		{ID: "a1", JobTitle: "Product Designer", JobCompany: "Acme"},
		{ID: "a2", JobTitle: "Product Designer", JobCompany: "Birch"},
		{ID: "a3", JobTitle: "Product Designer", JobCompany: "Acme"},
		{ID: "a4", JobTitle: "Product Lead"},
	}}, nil
}

func TestMCPPromptCompletion(t *testing.T) {
	store := &promptApplicationStore{}
	h := &Handler{repo: store}
	p := &jobcontract.Profile{ID: "caller"}
	for _, tc := range []struct {
		name, argument, value, search string
		want                          []string
	}{
		{"tailor_application", "application", " product ", "product", []string{"Product Designer at Acme", "Product Designer at Birch", "Product Lead"}},
		{"tailor_application", "application", "Product Designer at b", "Product Designer", []string{"Product Designer at Birch"}},
		{"draft_follow_up", "applicationId", "", "", []string{"a1", "a2", "a3", "a4"}},
		{"draft_follow_up", "tone", "WA", "", []string{"warm"}},
	} {
		store.search = ""
		got, err := jobsPrompt(t, h, p, tc.name).Complete(t.Context(), tc.argument, tc.value)
		if err != nil || !slices.Equal(got, tc.want) || store.search != tc.search {
			t.Errorf("%s %s %q searched %q = %v, %v; want %v", tc.name, tc.argument, tc.value, store.search, got, err, tc.want)
		}
	}
	if store.owner != p.ID {
		t.Fatalf("searched the applications of %q", store.owner)
	}
	if got, err := jobsPrompt(t, h, nil, "tailor_application").Complete(t.Context(), "application", ""); err != nil || got == nil || len(got) != 0 {
		t.Fatalf("signed-out completion = %v, %v", got, err)
	}
}
