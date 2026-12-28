package main

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/jobcontract/httpport"
)

// corePorts adapts a Core Platform HTTP port client to the jobcontract host
// interfaces required by jobhub.New in standalone mode.
type corePorts struct {
	client *httpport.Client
}

func newCorePorts(client *httpport.Client) *corePorts {
	return &corePorts{client: client}
}

var (
	_ jobcontract.Authenticator     = (*corePorts)(nil)
	_ jobcontract.ProfileStore      = (*corePorts)(nil)
	_ jobcontract.EntitlementEngine = (*corePorts)(nil)
)

// ProfileFromRequest forwards the caller's Cookie header to Core Platform and
// fetches the authenticated profile snapshot over serviceauth-signed HTTP.
func (c *corePorts) ProfileFromRequest(ctx context.Context, r *http.Request) (*jobcontract.Profile, int, string) {
	if c == nil || c.client == nil || r == nil {
		return nil, http.StatusUnauthorized, "unauthorized"
	}
	cookie := strings.TrimSpace(r.Header.Get("Cookie"))
	if cookie == "" {
		return nil, http.StatusUnauthorized, "unauthorized"
	}
	profileID, err := c.client.ResolveSessionProfileID(ctx, cookie)
	if err != nil {
		return nil, http.StatusBadGateway, "authentication service unavailable"
	}
	if profileID == "" {
		return nil, http.StatusUnauthorized, "unauthorized"
	}
	p, err := c.client.ProfileByID(ctx, profileID)
	if err != nil {
		return nil, http.StatusBadGateway, "profile service unavailable"
	}
	if p == nil {
		return nil, http.StatusUnauthorized, "unauthorized"
	}
	return p, http.StatusOK, ""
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
	return true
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
