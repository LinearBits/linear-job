package main

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/jobcontract/httpport"
)

type impersonationCtxKey struct{}

const requestSessionCacheTTL = 5 * time.Second

// requestAuthState caches the per-request Core session lookup for a short TTL
// so IsImpersonating (evaluated inside Hub.memberOnlyGuard before the handler
// runs) and ProfileFromRequest share one ResolveSession HTTP call within a
// request while long-lived streams still re-validate revoked sessions.
type requestAuthState struct {
	mu              sync.Mutex
	cookie          string
	sessionResolved bool
	resolvedAt      time.Time
	ident           *httpport.SessionIdentity
	sessionStatus   int
	sessionMsg      string
}

func withRequestAuthState(ctx context.Context, cookie string) context.Context {
	return context.WithValue(ctx, impersonationCtxKey{}, &requestAuthState{
		cookie: strings.TrimSpace(cookie),
	})
}

func authStateFromContext(ctx context.Context) *requestAuthState {
	if ctx == nil {
		return nil
	}
	st, _ := ctx.Value(impersonationCtxKey{}).(*requestAuthState)
	return st
}

// corePorts adapts a Core Platform HTTP port client to the jobcontract host
// interfaces required by jobhub.New in standalone mode.
type corePorts struct {
	client *httpport.Client
	now    func() time.Time
}

func newCorePorts(client *httpport.Client) *corePorts {
	return &corePorts{client: client, now: time.Now}
}

func (c *corePorts) currentTime() time.Time {
	if c != nil && c.now != nil {
		return c.now()
	}
	return time.Now()
}

var (
	_ jobcontract.HubAuthenticator  = (*corePorts)(nil)
	_ jobcontract.ProfileStore      = (*corePorts)(nil)
	_ jobcontract.EntitlementEngine = (*corePorts)(nil)
)

func (c *corePorts) resolveSessionCached(ctx context.Context, st *requestAuthState, cookie string) (*httpport.SessionIdentity, int, string) {
	now := c.currentTime()
	if st != nil {
		st.mu.Lock()
		defer st.mu.Unlock()
		if st.sessionResolved && st.cookie == cookie && !st.resolvedAt.IsZero() && now.Sub(st.resolvedAt) < requestSessionCacheTTL {
			return st.ident, st.sessionStatus, st.sessionMsg
		}
	}
	ident, status, msg, err := c.client.ResolveSession(ctx, cookie)
	if err != nil {
		ident, status, msg = nil, http.StatusBadGateway, "authentication service unavailable"
	} else if status != 0 || ident == nil || ident.ProfileID == "" {
		if status == 0 {
			status = http.StatusUnauthorized
			msg = "unauthorized"
		}
		ident = nil
	}
	if st != nil {
		st.cookie = cookie
		st.sessionResolved = true
		st.resolvedAt = c.currentTime()
		st.ident = ident
		st.sessionStatus = status
		st.sessionMsg = msg
	}
	return ident, status, msg
}

// IsImpersonating reports whether the current request's Core session is a
// staff impersonation session. When invoked by memberOnlyGuard before the
// handler calls ProfileFromRequest, it lazily resolves and caches the Core
// session for requests that carry a Cookie header.
func (c *corePorts) IsImpersonating(ctx context.Context) bool {
	st := authStateFromContext(ctx)
	if st == nil {
		return false
	}
	now := c.currentTime()
	st.mu.Lock()
	resolved := st.sessionResolved && !st.resolvedAt.IsZero() && now.Sub(st.resolvedAt) < requestSessionCacheTTL
	cookie := st.cookie
	imp := st.ident != nil && st.ident.IsImpersonating
	st.mu.Unlock()
	if resolved {
		return imp
	}
	if cookie == "" || c == nil || c.client == nil {
		return false
	}
	ident, status, _ := c.resolveSessionCached(ctx, st, cookie)
	return status == 0 && ident != nil && ident.IsImpersonating
}

// ProfileFromRequest forwards the caller's Cookie header to Core Platform and
// fetches the authenticated profile snapshot over serviceauth-signed HTTP.
// Returns status 0 on success (matching jobcontract.Authenticator).
func (c *corePorts) ProfileFromRequest(ctx context.Context, r *http.Request) (*jobcontract.Profile, int, string) {
	if c == nil || c.client == nil || r == nil {
		return nil, http.StatusUnauthorized, "unauthorized"
	}
	cookie := strings.TrimSpace(r.Header.Get("Cookie"))
	if cookie == "" {
		return nil, http.StatusUnauthorized, "unauthorized"
	}
	st := authStateFromContext(ctx)
	if st == nil {
		st = authStateFromContext(r.Context())
	}
	ident, status, msg := c.resolveSessionCached(ctx, st, cookie)
	if status != 0 || ident == nil {
		return nil, status, msg
	}
	if ident.IsImpersonating {
		if !isReadMethod(r.Method) || hasWebSocketUpgrade(r) {
			return nil, http.StatusForbidden, "read-only while impersonating"
		}
		if impersonationSecretsPath(r.URL.Path) {
			return nil, http.StatusForbidden, "hidden while impersonating"
		}
	}
	p, err := c.client.ProfileByID(ctx, ident.ProfileID)
	if err != nil {
		return nil, http.StatusBadGateway, "profile service unavailable"
	}
	if p == nil {
		return nil, http.StatusUnauthorized, "unauthorized"
	}
	return p, 0, ""
}

func (c *corePorts) ProfileByID(ctx context.Context, id string) (*jobcontract.Profile, error) {
	return c.client.ProfileByID(ctx, id)
}

func (c *corePorts) GetPlatformAISettings(ctx context.Context) (jobcontract.PlatformAISettings, error) {
	return c.client.GetPlatformAISettings(ctx)
}

func (c *corePorts) RecordAIUsageEvent(ctx context.Context, event jobcontract.AIUsageEvent) error {
	return c.client.RecordAIUsageEvent(ctx, event)
}

func (c *corePorts) GetAIProviderForProfile(ctx context.Context, profileID, provider string) (jobcontract.AIProviderCredential, bool, error) {
	return c.client.GetAIProviderForProfile(ctx, profileID, provider)
}

func (c *corePorts) GetActiveAIProviderForProfile(ctx context.Context, profileID string) (jobcontract.AIProviderCredential, bool, error) {
	return c.client.GetActiveAIProviderForProfile(ctx, profileID)
}

func (c *corePorts) ListAIProviderIntegrations(ctx context.Context, profileID string) ([]jobcontract.AIProviderIntegrationStatus, error) {
	return c.client.ListAIProviderIntegrations(ctx, profileID)
}

func (c *corePorts) GetAIFeatureRoutesForProfile(ctx context.Context, profileID string) (map[string]jobcontract.AIFeatureRoute, error) {
	return c.client.GetAIFeatureRoutesForProfile(ctx, profileID)
}

func (c *corePorts) GetOpenAIKeyForProfile(ctx context.Context, profileID string) (string, bool, error) {
	return c.client.GetOpenAIKeyForProfile(ctx, profileID)
}

func (c *corePorts) IsAIPlatformEligible(ctx context.Context, profileID string) (bool, error) {
	return c.client.IsAIPlatformEligible(ctx, profileID)
}

func (c *corePorts) UploadToActiveStorage(ctx context.Context, profileID, filename, contentType string, data []byte) (jobcontract.StorageUploadResult, error) {
	return c.client.UploadToActiveStorage(ctx, profileID, filename, contentType, data)
}

func (c *corePorts) Require(ctx context.Context, opts jobcontract.ResolveOptions, flag string) (int, string) {
	status, msg, err := c.client.CheckEntitlement(ctx, opts, flag)
	if err != nil {
		return http.StatusBadGateway, "entitlement service unavailable"
	}
	return status, msg
}

func (c *corePorts) MeterLimit(ctx context.Context, opts jobcontract.ResolveOptions, meterKey string) int {
	limit, err := c.client.MeterLimit(ctx, opts, meterKey)
	if err != nil {
		return 0
	}
	return limit
}

func (c *corePorts) MonthlyApplyCredits(ctx context.Context, opts jobcontract.ResolveOptions) int {
	credits, err := c.client.MonthlyApplyCredits(ctx, opts)
	if err != nil {
		return 0
	}
	return credits
}

func (c *corePorts) GrantedByAnyPlan(ctx context.Context, flag string) bool {
	granted, err := c.client.GrantedByAnyPlan(ctx, flag)
	if err != nil {
		// Fail open on transient lookup errors so a valid Core 402 paywall is
		// not silently rewritten to 403 ("not included in any plan yet").
		return true
	}
	return granted
}

func (c *corePorts) AllowanceFor(ctx context.Context, opts jobcontract.ResolveOptions, meterKey string, now time.Time) (jobcontract.Allowance, bool, error) {
	return c.client.AllowanceFor(ctx, opts, meterKey, now)
}

func (c *corePorts) SpendAllowance(ctx context.Context, opts jobcontract.ResolveOptions, meterKey string, amount int, reason, spendRef string, now time.Time) (jobcontract.Allowance, bool, bool, error) {
	return c.client.SpendAllowance(ctx, opts, meterKey, amount, reason, spendRef, now)
}

func (c *corePorts) Refund(ctx context.Context, profileID, meterKey string, amount int, reason, refID string) (int, error) {
	return c.client.Refund(ctx, profileID, meterKey, amount, reason, refID)
}

func isReadMethod(method string) bool {
	return method == http.MethodGet || method == http.MethodHead || method == http.MethodOptions
}

func hasWebSocketUpgrade(r *http.Request) bool {
	for _, val := range r.Header.Values("Upgrade") {
		for _, tok := range strings.Split(val, ",") {
			if strings.EqualFold(strings.TrimSpace(tok), "websocket") {
				return true
			}
		}
	}
	return false
}

func impersonationSecretsPath(path string) bool {
	switch {
	case strings.HasPrefix(path, "/api/jobs/private-workspace"),
		strings.HasPrefix(path, "/api/jobs/ai-apply/credentials/password"),
		strings.HasPrefix(path, "/api/mcp/connected-apps"),
		strings.HasPrefix(path, "/api/mcp/oauth/"),
		strings.HasPrefix(path, "/api/oauth/"),
		strings.HasPrefix(path, "/api/mcp/"),
		strings.Contains(path, "/reveal/"):
		return true
	case strings.HasPrefix(path, "/api/jobs/ai-apply/accounts/") && strings.HasSuffix(path, "/password"):
		return true
	}
	return false
}

func (c *corePorts) LimitReachedBody(a jobcontract.Allowance, feature string) map[string]any {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if body, err := c.client.LimitReachedBody(ctx, a, feature); err == nil && len(body) > 0 {
		return body
	}
	body := map[string]any{
		"error":     "usage limit reached",
		"reason":    "usage_limit_reached",
		"key":       a.Key,
		"limit":     a.Limit,
		"remaining": 0,
		"period":    a.Period,
	}
	if feature != "" {
		body["feature"] = feature
	}
	if a.ResetsAt != nil {
		body["resets_at"] = *a.ResetsAt
	}
	return body
}
