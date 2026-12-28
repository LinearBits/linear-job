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

// requestAuthState caches the per-request Core session lookup so
// IsImpersonating (evaluated inside Hub.memberOnlyGuard before the handler
// runs) and ProfileFromRequest share one ResolveSession HTTP call and never
// observe a stale false flag in standalone mode.
type requestAuthState struct {
	mu              sync.Mutex
	cookie          string
	sessionResolved bool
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
}

func newCorePorts(client *httpport.Client) *corePorts {
	return &corePorts{client: client}
}

var (
	_ jobcontract.HubAuthenticator  = (*corePorts)(nil)
	_ jobcontract.ProfileStore      = (*corePorts)(nil)
	_ jobcontract.EntitlementEngine = (*corePorts)(nil)
)

func (c *corePorts) resolveSessionCached(ctx context.Context, st *requestAuthState, cookie string) (*httpport.SessionIdentity, int, string) {
	if st != nil {
		st.mu.Lock()
		defer st.mu.Unlock()
		if st.sessionResolved && st.cookie == cookie {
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
	st.mu.Lock()
	resolved := st.sessionResolved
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

func (c *corePorts) GetPlatformAISettings(context.Context) (jobcontract.PlatformAISettings, error) {
	return jobcontract.PlatformAISettings{}, nil
}

func (c *corePorts) RecordAIUsageEvent(context.Context, jobcontract.AIUsageEvent) error {
	return nil
}

func (c *corePorts) GetAIProviderForProfile(context.Context, string, string) (jobcontract.AIProviderCredential, bool, error) {
	return jobcontract.AIProviderCredential{}, false, nil
}

func (c *corePorts) GetActiveAIProviderForProfile(context.Context, string) (jobcontract.AIProviderCredential, bool, error) {
	return jobcontract.AIProviderCredential{}, false, nil
}

func (c *corePorts) ListAIProviderIntegrations(context.Context, string) ([]jobcontract.AIProviderIntegrationStatus, error) {
	return []jobcontract.AIProviderIntegrationStatus{}, nil
}

func (c *corePorts) GetAIFeatureRoutesForProfile(context.Context, string) (map[string]jobcontract.AIFeatureRoute, error) {
	return map[string]jobcontract.AIFeatureRoute{}, nil
}

func (c *corePorts) GetOpenAIKeyForProfile(context.Context, string) (string, bool, error) {
	return "", false, nil
}

func (c *corePorts) IsAIPlatformEligible(context.Context, string) (bool, error) {
	return false, nil
}

func (c *corePorts) UploadToActiveStorage(context.Context, string, string, string, []byte) (jobcontract.StorageUploadResult, error) {
	return jobcontract.StorageUploadResult{}, jobcontract.ErrStorageNotConfigured
}

func (c *corePorts) Require(ctx context.Context, opts jobcontract.ResolveOptions, flag string) (int, string) {
	status, msg, err := c.client.CheckEntitlement(ctx, opts, flag)
	if err != nil {
		return http.StatusBadGateway, "entitlement service unavailable"
	}
	return status, msg
}

func (c *corePorts) MeterLimit(_ context.Context, _ jobcontract.ResolveOptions, _ string) int {
	return 0
}

func (c *corePorts) MonthlyApplyCredits(_ context.Context, _ jobcontract.ResolveOptions) int {
	return 0
}

func (c *corePorts) GrantedByAnyPlan(_ context.Context, _ string) bool {
	return false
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

func (c *corePorts) LimitReachedBody(a jobcontract.Allowance, feature string) map[string]any {
	return map[string]any{
		"error":     "limit_reached",
		"feature":   feature,
		"allowance": a.Body(),
	}
}
