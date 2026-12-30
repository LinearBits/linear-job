package jobs

import (
	"context"
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

type recordingRouter struct{ patterns []string }

func (r *recordingRouter) HandleFunc(pattern string, _ func(http.ResponseWriter, *http.Request)) {
	r.patterns = append(r.patterns, pattern)
}

func (r *recordingRouter) Handle(pattern string, _ http.Handler) {
	r.patterns = append(r.patterns, pattern)
}

// isExtensionTokenRoute is a connection-management route: a session route
// (token list, pairing codes) or one any live token may call on itself
// (disconnect, rotate), so it has no scope.
func isExtensionTokenRoute(pattern string) bool {
	_, path, _ := strings.Cut(pattern, " ")
	return path == "/api/extension/v1/tokens" || strings.HasPrefix(path, "/api/extension/v1/tokens/") ||
		path == "/api/extension/v1/pairing-codes"
}

// registeredExtensionRoutes is every token-authenticated /api/extension/v1
// pattern Register mounts.
func registeredExtensionRoutes(t *testing.T) []string {
	t.Helper()
	router := &recordingRouter{}
	h := newTestHandler(&extensionTestStore{}, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	h.Register(router)
	h.RegisterExtensionConnection(router, router)
	var out []string
	for _, pattern := range router.patterns {
		_, path, _ := strings.Cut(pattern, " ")
		if strings.HasPrefix(path, "/api/extension/v1/") && !isExtensionTokenRoute(pattern) {
			out = append(out, pattern)
		}
	}
	if len(out) < 30 {
		t.Fatalf("only %d extension routes registered: %v", len(out), out)
	}
	return out
}

func TestEveryExtensionRouteHasAScope(t *testing.T) {
	routes := registeredExtensionRoutes(t)
	for _, pattern := range routes {
		if _, ok := extensionRouteScope(pattern); !ok {
			t.Errorf("%s has no scope in extensionRouteScopes", pattern)
		}
	}
	for pattern := range extensionRouteScopes {
		if !slices.Contains(routes, pattern) {
			t.Errorf("extensionRouteScopes lists %s, which is not registered", pattern)
		}
	}

	// A route mounted outside Register would escape the list above.
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	fset := token.NewFileSet()
	for _, file := range files {
		if strings.HasSuffix(file, "_test.go") {
			continue
		}
		src, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		parsed, err := parser.ParseFile(fset, file, src, 0)
		if err != nil {
			t.Fatal(err)
		}
		ast.Inspect(parsed, func(n ast.Node) bool {
			lit, ok := n.(*ast.BasicLit)
			if !ok || lit.Kind != token.STRING {
				return true
			}
			value, err := strconv.Unquote(lit.Value)
			if err != nil {
				return true
			}
			method, path, found := strings.Cut(value, " ")
			if !found || strings.ToUpper(method) != method || !strings.HasPrefix(path, "/api/extension/v1/") || isExtensionTokenRoute(value) {
				return true
			}
			if !slices.Contains(routes, value) {
				t.Errorf("%s: %s is not mounted by Register", fset.Position(lit.Pos()), value)
			}
			return true
		})
	}
}

func TestExtensionRouteScopeMap(t *testing.T) {
	for pattern, want := range map[string]string{
		"GET /api/extension/v1/ai-apply/status":                 scopeApplyRun,
		"POST /api/extension/v1/ai-apply/import-and-queue":      scopeApplyRun,
		"GET /api/extension/v1/ai-apply/runs/{id}/verification": scopeApplyRun,
		"GET /api/extension/v1/inbox/summary":                   scopeMailRead,
		"GET /api/extension/v1/inbox/threads":                   scopeMailRead,
		"GET /api/extension/v1/inbox/threads/{id}":              scopeMailRead,
		"POST /api/extension/v1/inbox/threads/{id}/read":        scopeApplicationsWrite,
		"GET /api/extension/v1/resumes/{id}/file":               scopeVaultRead,
		"POST /api/extension/v1/answers/suggest":                scopeVaultRead,
		"POST /api/extension/v1/cover-letters/generate":         scopeVaultRead,
		"GET /api/extension/v1/credentials":                     scopeVaultRead,
		"POST /api/extension/v1/credentials/reveal":             scopeVaultRead,
		"PUT /api/extension/v1/applications/by-url":             scopeApplicationsWrite,
		"PATCH /api/extension/v1/applications/{id}":             scopeApplicationsWrite,
		"PUT /api/extension/v1/goal":                            scopeApplicationsWrite,
		"POST /api/extension/v1/accounts":                       scopeApplicationsWrite,
		"POST /api/extension/v1/resumes":                        scopeApplicationsWrite,
		"GET /api/extension/v1/bootstrap":                       scopeApplicationsRead,
		"POST /api/extension/v1/catalog/match":                  scopeApplicationsRead,
		"POST /api/extension/v1/job-fit":                        scopeApplicationsRead,
	} {
		if got, ok := extensionRouteScope(pattern); !ok || got != want {
			t.Errorf("extensionRouteScope(%q) = %q, %v; want %q", pattern, got, ok, want)
		}
	}
	for _, pattern := range []string{"", "GET /api/extension/v1/unknown", "GET /api/jobs/ai-apply/runs", "POST /api/extension/v1/tokens"} {
		if got, ok := extensionRouteScope(pattern); ok {
			t.Errorf("extensionRouteScope(%q) = %q; want unknown", pattern, got)
		}
	}
}

func TestEffectiveExtensionScopes(t *testing.T) {
	for _, tc := range []struct {
		name   string
		stored []string
		want   []string
	}{
		{"legacy default", []string{"applications:read", "applications:write", "vault:read"}, allExtensionScopes},
		{"legacy default reordered", []string{"vault:read", "applications:read", "applications:write", "vault:read"}, allExtensionScopes},
		{"base", baseExtensionScopes, baseExtensionScopes},
		{"base with apply", append(slices.Clone(baseExtensionScopes), scopeApplyRun), allExtensionScopes},
		{"legacy minus one", []string{"applications:read", "vault:read"}, []string{"applications:read", "vault:read"}},
		{"legacy plus mail", []string{"applications:read", "applications:write", "vault:read", "mail:read"}, baseExtensionScopes},
		{"unknown scopes dropped", []string{"files:read", "apply:run"}, []string{"apply:run"}},
		{"empty", nil, []string{}},
	} {
		if got := effectiveExtensionScopes(tc.stored); !slices.Equal(got, tc.want) {
			t.Errorf("%s: effectiveExtensionScopes(%v) = %v, want %v", tc.name, tc.stored, got, tc.want)
		}
	}
}

func extensionRouteRequest(pattern, token string) *http.Request {
	method, path, _ := strings.Cut(pattern, " ")
	path = strings.ReplaceAll(path, "{id}", "33333333-3333-4333-8333-333333333333")
	req := httptest.NewRequest(method, path, strings.NewReader(`{}`))
	req.Header.Set("Authorization", "Bearer "+token)
	return req
}

type insufficientScopeBody struct {
	Error  string `json:"error"`
	Code   string `json:"code"`
	Fields struct {
		Scope string `json:"scope"`
	} `json:"fields"`
}

func decodeInsufficientScope(res *httptest.ResponseRecorder) (insufficientScopeBody, bool) {
	var body insufficientScopeBody
	if res.Code != http.StatusForbidden || json.Unmarshal(res.Body.Bytes(), &body) != nil {
		return body, false
	}
	return body, body.Code == "insufficient_scope"
}

// serveExtensionRoute serves one request. A handler that gets past the scope
// check may reach a store method the stub leaves unimplemented; that panic
// still proves the request was admitted.
func serveExtensionRoute(mux http.Handler, req *http.Request) (res *httptest.ResponseRecorder, admitted bool) {
	res = httptest.NewRecorder()
	defer func() {
		if recover() != nil {
			admitted = true
		}
	}()
	mux.ServeHTTP(res, req)
	_, refused := decodeInsufficientScope(res)
	return res, !refused && res.Code != http.StatusUnauthorized
}

func TestExtensionRoutesRefuseTokensWithoutTheirScope(t *testing.T) {
	const token = "ljx_scope-refusal"
	for _, pattern := range registeredExtensionRoutes(t) {
		required, _ := extensionRouteScope(pattern)
		var held []string
		for _, scope := range allExtensionScopes {
			if scope != required {
				held = append(held, scope)
			}
		}
		store := &extensionTestStore{authTokenHash: extensionTokenHash(token), authScopes: held}
		res := httptest.NewRecorder()
		extensionTestMux(store).ServeHTTP(res, extensionRouteRequest(pattern, token))
		body, refused := decodeInsufficientScope(res)
		if !refused || body.Fields.Scope != required || !strings.HasPrefix(body.Error, "This browser connection isn't allowed to ") {
			t.Errorf("%s with %v: status=%d body=%s; want 403 insufficient_scope for %s", pattern, held, res.Code, res.Body.String(), required)
		}
		if res.Header().Get("Cache-Control") != "no-store" {
			t.Errorf("%s refusal is cacheable", pattern)
		}
	}
}

func TestExtensionRoutesAdmitTokensByScope(t *testing.T) {
	const token = "ljx_scope-admit"
	for _, tc := range []struct {
		name   string
		scopes []string
	}{
		{"legacy", nil},
		{"base", baseExtensionScopes},
		{"base with apply:run", allExtensionScopes},
	} {
		for _, pattern := range registeredExtensionRoutes(t) {
			store := &extensionTestStore{authTokenHash: extensionTokenHash(token), authScopes: tc.scopes}
			res, admitted := serveExtensionRoute(extensionTestMux(store), extensionRouteRequest(pattern, token))
			_, path, _ := strings.Cut(pattern, " ")
			if tc.name == "base" && strings.HasPrefix(path, extensionAIApplyRoutePrefix) {
				body, refused := decodeInsufficientScope(res)
				if !refused || body.Fields.Scope != scopeApplyRun {
					t.Errorf("%s token on %s: status=%d body=%s; want 403 insufficient_scope apply:run", tc.name, pattern, res.Code, res.Body.String())
				}
				continue
			}
			if !admitted {
				t.Errorf("%s token refused on %s: status=%d body=%s", tc.name, pattern, res.Code, res.Body.String())
			}
		}
	}
}

func TestExtensionScopeCheckFailsClosedOnUnknownRoute(t *testing.T) {
	const token = "ljx_scope-unknown"
	store := &extensionTestStore{authTokenHash: extensionTokenHash(token)}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	for _, pattern := range []string{"", "GET /api/extension/v1/not-mapped"} {
		req := httptest.NewRequest(http.MethodGet, "/api/extension/v1/bootstrap", nil)
		req.Header.Set("Authorization", "Bearer "+token)
		req.Pattern = pattern
		res := httptest.NewRecorder()
		h.handleExtensionBootstrap(res, req)
		if _, refused := decodeInsufficientScope(res); !refused {
			t.Fatalf("pattern %q: status=%d body=%s", pattern, res.Code, res.Body.String())
		}
	}
	unauthenticated := httptest.NewRequest(http.MethodGet, "/api/extension/v1/bootstrap", nil)
	unauthenticated.Header.Set("Authorization", "Bearer ljx_someone-else")
	res := httptest.NewRecorder()
	extensionTestMux(store).ServeHTTP(res, unauthenticated)
	if res.Code != http.StatusUnauthorized {
		t.Fatalf("unknown token status=%d, want 401", res.Code)
	}
}

func TestExtensionBootstrapReportsEffectiveScopes(t *testing.T) {
	const token = "ljx_scope-bootstrap"
	for _, tc := range []struct {
		stored, want []string
	}{
		{nil, allExtensionScopes},
		{baseExtensionScopes, baseExtensionScopes},
		{[]string{scopeApplicationsRead, "files:read"}, []string{scopeApplicationsRead}},
	} {
		store := &extensionTestStore{authTokenHash: extensionTokenHash(token), authScopes: tc.stored}
		req := httptest.NewRequest(http.MethodGet, "/api/extension/v1/bootstrap", nil)
		req.Header.Set("Authorization", "Bearer "+token)
		res := httptest.NewRecorder()
		extensionTestMux(store).ServeHTTP(res, req)
		var body struct {
			Scopes []string `json:"scopes"`
		}
		if res.Code != http.StatusOK || json.Unmarshal(res.Body.Bytes(), &body) != nil || !slices.Equal(body.Scopes, tc.want) {
			t.Fatalf("stored %v: status=%d scopes=%v body=%s; want %v", tc.stored, res.Code, body.Scopes, res.Body.String(), tc.want)
		}
	}
}

type extensionTokenGrantStore struct {
	extensionTestStore
	aiApplyStore
	settings AIApplySettings
}

func (s *extensionTokenGrantStore) GetAIApplySettings(context.Context, string) (AIApplySettings, error) {
	return s.settings, nil
}

func TestExtensionTokenCreationGrantsApplyRunOnlyForAIApply(t *testing.T) {
	free := &profile.Profile{ID: testProfileID, Email: "free@example.test", PlanID: "free", SubscriptionStatus: "none"}
	withApply := append(slices.Clone(baseExtensionScopes), scopeApplyRun)
	for _, tc := range []struct {
		name    string
		store   Store
		profile *profile.Profile
		body    string
		want    []string
	}{
		{"plain pairing", &extensionTestStore{}, proProfile(), `{"name":"Work"}`, baseExtensionScopes},
		{"explicit opt-in", &extensionTestStore{}, proProfile(), `{"name":"Work","aiApply":true}`, withApply},
		{"explicit opt-out", &extensionTestStore{}, proProfile(), `{"aiApply":false}`, baseExtensionScopes},
		{"AI Apply on and entitled", &extensionTokenGrantStore{settings: AIApplySettings{Enabled: true}}, proProfile(), `{}`, withApply},
		{"AI Apply off", &extensionTokenGrantStore{settings: AIApplySettings{Enabled: false}}, proProfile(), `{}`, baseExtensionScopes},
		{"AI Apply on without entitlement", &extensionTokenGrantStore{settings: AIApplySettings{Enabled: true}}, free, `{}`, baseExtensionScopes},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newTestHandler(tc.store, fakeAuth{p: tc.profile}, nil, nil, nil, nil)
			mux := http.NewServeMux()
			h.Register(mux)
			res := httptest.NewRecorder()
			mux.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/api/extension/v1/tokens", strings.NewReader(tc.body)))
			if res.Code != http.StatusCreated {
				t.Fatalf("status=%d body=%s", res.Code, res.Body.String())
			}
			var created []string
			switch s := tc.store.(type) {
			case *extensionTestStore:
				created = s.createdScopes
			case *extensionTokenGrantStore:
				created = s.createdScopes
			}
			if !slices.Equal(created, tc.want) {
				t.Fatalf("minted scopes %v, want %v", created, tc.want)
			}
			var body struct {
				Device ExtensionDevice `json:"device"`
			}
			if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil || !slices.Equal(body.Device.Scopes, tc.want) {
				t.Fatalf("device scopes %v (%v), want %v", body.Device.Scopes, err, tc.want)
			}
		})
	}
}
