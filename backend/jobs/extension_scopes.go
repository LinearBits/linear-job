package jobs

import (
	"context"
	"net/http"
	"slices"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

const (
	scopeApplicationsRead  = "applications:read"
	scopeApplicationsWrite = "applications:write"
	scopeVaultRead         = "vault:read"
	scopeMailRead          = "mail:read"
	scopeApplyRun          = "apply:run"

	extensionAIApplyRoutePrefix = "/api/extension/v1/ai-apply/"
)

var (
	allExtensionScopes = []string{scopeApplicationsRead, scopeApplicationsWrite, scopeVaultRead, scopeMailRead, scopeApplyRun}
	// legacyExtensionScopes is the column default every token minted before
	// scopes were enforced carries. Such a token keeps full access until it
	// expires or is re-paired.
	legacyExtensionScopes = []string{scopeApplicationsRead, scopeApplicationsWrite, scopeVaultRead}
	baseExtensionScopes   = []string{scopeApplicationsRead, scopeApplicationsWrite, scopeVaultRead, scopeMailRead}
)

// extensionRouteScopes is the scope each /api/extension/v1 route requires,
// keyed by its registered pattern. Every route under
// extensionAIApplyRoutePrefix requires apply:run; an unlisted pattern is
// refused.
var extensionRouteScopes = map[string]string{
	"GET /api/extension/v1/bootstrap":                  scopeApplicationsRead,
	"POST /api/extension/v1/applications/status":       scopeApplicationsRead,
	"POST /api/extension/v1/applications/batch-status": scopeApplicationsRead,
	"POST /api/extension/v1/catalog/match":             scopeApplicationsRead,
	"GET /api/extension/v1/applications":               scopeApplicationsRead,
	"GET /api/extension/v1/resumes":                    scopeApplicationsRead,
	"POST /api/extension/v1/resumes/recommend":         scopeApplicationsRead,
	"POST /api/extension/v1/ats-score":                 scopeApplicationsRead,
	"GET /api/extension/v1/cover-letters":              scopeApplicationsRead,
	"GET /api/extension/v1/intel":                      scopeApplicationsRead,
	"GET /api/extension/v1/contacts":                   scopeApplicationsRead,
	"GET /api/extension/v1/network/overview":           scopeApplicationsRead,
	"GET /api/extension/v1/follow-ups":                 scopeApplicationsRead,
	"GET /api/extension/v1/follow-ups/history":         scopeApplicationsRead,
	"GET /api/extension/v1/daily-plan":                 scopeApplicationsRead,
	"POST /api/extension/v1/fast-track/playbook":       scopeApplicationsRead,
	"POST /api/extension/v1/job-fit":                   scopeApplicationsRead,

	"PUT /api/extension/v1/applications/by-url":      scopeApplicationsWrite,
	"PATCH /api/extension/v1/applications/{id}":      scopeApplicationsWrite,
	"PUT /api/extension/v1/resumes/active":           scopeApplicationsWrite,
	"POST /api/extension/v1/resumes":                 scopeApplicationsWrite,
	"POST /api/extension/v1/answers":                 scopeApplicationsWrite,
	"POST /api/extension/v1/contacts":                scopeApplicationsWrite,
	"POST /api/extension/v1/contacts/{id}/outreach":  scopeApplicationsWrite,
	"POST /api/extension/v1/follow-ups/act":          scopeApplicationsWrite,
	"PUT /api/extension/v1/goal":                     scopeApplicationsWrite,
	"PATCH /api/extension/v1/excluded-companies":     scopeApplicationsWrite,
	"POST /api/extension/v1/accounts":                scopeApplicationsWrite,
	"POST /api/extension/v1/inbox/threads/{id}/read": scopeApplicationsWrite,

	"GET /api/extension/v1/resumes/{id}/file":       scopeVaultRead,
	"POST /api/extension/v1/answers/suggest":        scopeVaultRead,
	"POST /api/extension/v1/cover-letters/generate": scopeVaultRead,
	"GET /api/extension/v1/credentials":             scopeVaultRead,
	"POST /api/extension/v1/credentials/reveal":     scopeVaultRead,

	"GET /api/extension/v1/inbox/summary":      scopeMailRead,
	"GET /api/extension/v1/inbox/threads":      scopeMailRead,
	"GET /api/extension/v1/inbox/threads/{id}": scopeMailRead,
}

var extensionScopeDenials = map[string]string{
	scopeApplicationsRead:  "read your applications. Reconnect it from Linear Jobs.",
	scopeApplicationsWrite: "change your applications. Reconnect it from Linear Jobs.",
	scopeVaultRead:         "read your résumés and saved answers. Reconnect it from Linear Jobs.",
	scopeMailRead:          "read your Apply Inbox. Reconnect it from Linear Jobs.",
	scopeApplyRun:          "run AI Apply. Turn on AI Apply in Linear Jobs and reconnect this browser.",
}

// extensionRouteScope is the scope the matched route pattern requires.
func extensionRouteScope(pattern string) (string, bool) {
	if scope, ok := extensionRouteScopes[pattern]; ok {
		return scope, true
	}
	path := pattern
	if _, rest, found := strings.Cut(pattern, " "); found {
		path = rest
	}
	if strings.HasPrefix(path, extensionAIApplyRoutePrefix) {
		return scopeApplyRun, true
	}
	return "", false
}

// effectiveExtensionScopes is what a token's stored scopes allow, in canonical
// order.
func effectiveExtensionScopes(stored []string) []string {
	if sameScopeSet(stored, legacyExtensionScopes) {
		return slices.Clone(allExtensionScopes)
	}
	out := make([]string, 0, len(allExtensionScopes))
	for _, scope := range allExtensionScopes {
		if slices.Contains(stored, scope) {
			out = append(out, scope)
		}
	}
	return out
}

func sameScopeSet(a, b []string) bool {
	for _, scope := range a {
		if !slices.Contains(b, scope) {
			return false
		}
	}
	for _, scope := range b {
		if !slices.Contains(a, scope) {
			return false
		}
	}
	return true
}

func writeInsufficientScope(w http.ResponseWriter, scope string) {
	action, ok := extensionScopeDenials[scope]
	if !ok {
		action = "use this feature."
	}
	prob := httputil.NewProblem(nil, http.StatusForbidden, "insufficient_scope", "This browser connection isn't allowed to "+action)
	prob.Fields = map[string]any{"scope": scope}
	httputil.WriteProblem(w, nil, prob)
}

// extensionTokenScopes is what a new token is minted with. apply:run needs the
// pairing to opt in, or AI Apply to be on for an entitled profile.
func (h *Handler) extensionTokenScopes(ctx context.Context, p *jobcontract.Profile, aiApplyOptIn bool) []string {
	scopes := slices.Clone(baseExtensionScopes)
	if aiApplyOptIn || h.aiApplyEnabledFor(ctx, p) {
		scopes = append(scopes, scopeApplyRun)
	}
	return scopes
}

func (h *Handler) aiApplyEnabledFor(ctx context.Context, p *jobcontract.Profile) bool {
	store := h.storesView().aiApplyStore
	ok := store != nil
	if !ok || !h.hasEntitlement(ctx, p, jobcontract.FlagAutoApply) {
		return false
	}
	settings, err := store.GetAIApplySettings(ctx, p.ID)
	return err == nil && settings.Enabled
}
