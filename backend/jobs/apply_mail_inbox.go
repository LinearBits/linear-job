package jobs

import (
	"context"
	"errors"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/mail"
)

type applyInboxHealth struct {
	Status  string `json:"status"`
	Active  bool   `json:"active"`
	Address string `json:"address,omitempty"`
	// Name is the display name outbound mail carries (the applicant's name).
	Name   string `json:"name,omitempty"`
	Domain string `json:"domain,omitempty"`
	Checks struct {
		OutboundSender   bool `json:"outboundSender"`
		InboundDomain    bool `json:"inboundDomain"`
		MX               bool `json:"mx"`
		WebhookSignature bool `json:"webhookSignature"`
		Forwarding       bool `json:"forwarding"`
	} `json:"checks"`
}

var errApplyInboxUnavailable = errors.New("career inbox is unavailable")

func defaultApplyInboxMXHealthy(ctx context.Context, domain string) bool {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	records, err := net.DefaultResolver.LookupMX(ctx, domain)
	return err == nil && len(records) > 0
}

type applyInboxMXEntry struct {
	healthy   bool
	expiresAt time.Time
}

type applyInboxMXCache struct {
	mu        sync.Mutex
	domain    string
	healthy   bool
	expiresAt time.Time
	entries   map[string]applyInboxMXEntry
	lookup    func(context.Context, string) bool
}

const maxApplyInboxMXEntries = 1024

func (c *applyInboxMXCache) pruneLocked(now time.Time) {
	for k, v := range c.entries {
		if !now.Before(v.expiresAt) {
			delete(c.entries, k)
		}
	}
	for len(c.entries) >= maxApplyInboxMXEntries {
		var oldestKey string
		var oldestExp time.Time
		first := true
		for k, v := range c.entries {
			if first || v.expiresAt.Before(oldestExp) {
				oldestKey = k
				oldestExp = v.expiresAt
				first = false
			}
		}
		if oldestKey == "" {
			break
		}
		delete(c.entries, oldestKey)
	}
}

func (c *applyInboxMXCache) check(ctx context.Context, domain string) bool {
	now := time.Now()
	c.mu.Lock()
	if domain == c.domain && now.Before(c.expiresAt) {
		healthy := c.healthy
		c.mu.Unlock()
		return healthy
	}
	if entry, ok := c.entries[domain]; ok && now.Before(entry.expiresAt) {
		if c.domain != domain || c.expiresAt.After(now) {
			c.domain = domain
			c.healthy = entry.healthy
			c.expiresAt = entry.expiresAt
			c.mu.Unlock()
			return entry.healthy
		}
	}
	lookup := c.lookup
	c.mu.Unlock()

	if lookup == nil {
		lookup = defaultApplyInboxMXHealthy
	}
	healthy := lookup(ctx, domain)
	if ctx.Err() == nil {
		ttl := 30 * time.Second
		if healthy {
			ttl = 5 * time.Minute
		}
		storeNow := time.Now()
		exp := storeNow.Add(ttl)
		c.mu.Lock()
		if c.entries == nil {
			c.entries = make(map[string]applyInboxMXEntry)
		}
		if _, exists := c.entries[domain]; !exists {
			c.pruneLocked(storeNow)
		}
		c.entries[domain] = applyInboxMXEntry{healthy: healthy, expiresAt: exp}
		c.domain = domain
		c.healthy = healthy
		c.expiresAt = exp
		c.mu.Unlock()
	}
	return healthy
}

func (h *Handler) currentApplyInboxHealth(ctx context.Context, profile *ApplicantProfile, accountEmail string) applyInboxHealth {
	health := applyInboxHealth{Status: "unavailable"}
	if profile != nil {
		health.Address = profile.ApplyInboxAddress
		health.Name = strings.TrimSpace(profile.FullName)
	}
	if h.mail != nil {
		health.Domain = strings.TrimSpace(h.mail.ApplyMailDomain())
		health.Checks.OutboundSender = h.mail.Available() && h.mail.SupportsExplicitFrom()
		health.Checks.InboundDomain = health.Domain != ""
		health.Checks.WebhookSignature = strings.TrimSpace(h.mail.WebhookSecret()) != ""
	}
	if health.Checks.InboundDomain && h.mail != nil && h.mail.UsesLocalResend() {
		// A local Resend stand-in delivers inbound mail itself; DNS is moot.
		health.Checks.MX = true
	} else if health.Checks.InboundDomain && h.applyInboxMXHealthy != nil {
		health.Checks.MX = h.applyInboxMXHealthy(ctx, health.Domain)
	}
	health.Checks.Forwarding = health.Checks.OutboundSender &&
		profile != nil &&
		strings.TrimSpace(accountEmail) != ""
	health.Active = profile != nil &&
		profile.ApplyInboxEnabled &&
		strings.HasSuffix(strings.ToLower(profile.ApplyInboxAddress), "@"+health.Domain) &&
		health.Checks.OutboundSender &&
		health.Checks.InboundDomain &&
		health.Checks.MX &&
		health.Checks.WebhookSignature &&
		health.Checks.Forwarding
	if health.Active {
		health.Status = "active"
	} else if profile != nil && profile.ApplyInboxEnabled {
		health.Status = "degraded"
	}
	return health
}

func (h *Handler) handleApplyInboxHealth(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	profile, err := h.repo.GetApplicantProfile(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}

	health := h.currentApplyInboxHealth(r.Context(), profile, p.Email)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"health": health})
}

// Both routes preserve the permanent alias that shields the member's personal email.
func (h *Handler) handleProvisionApplyInbox(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	profile, err := h.ensureApplyInbox(r.Context(), p.ID)
	if err != nil {
		writeApplyInboxErr(w, r, err, "inbox provisioning failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"profile": profile})
}

// writeApplyInboxErr answers a failed inbox lookup: no apply mail domain is
// an unavailable dependency (503), as provisioning has always answered; any
// other failure is a 500 with msg.
func writeApplyInboxErr(w http.ResponseWriter, r *http.Request, err error, msg string) {
	if errors.Is(err, errApplyInboxUnavailable) {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", err.Error())
		return
	}
	httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, msg)
}

func (h *Handler) ensureApplyInbox(ctx context.Context, profileID string) (ApplicantProfile, error) {
	domain := mail.DefaultCareersMailDomain
	if h.mail != nil {
		domain = h.mail.ApplyMailDomain()
	}
	if domain == "" {
		return ApplicantProfile{}, errApplyInboxUnavailable
	}
	return h.repo.EnableApplyInbox(ctx, profileID, domain)
}

func (h *Handler) careerInboxForSend(ctx context.Context, profileID string) (*ApplicantProfile, error) {
	if h.mail != nil && h.mail.ApplyMailDomain() == "" {
		return nil, errApplyInboxUnavailable
	}
	vault, err := h.repo.GetApplicantProfile(ctx, profileID)
	if err != nil || vault == nil || !mail.IsLegacyApplyAddress(vault.ApplyInboxAddress) {
		return vault, err
	}
	upgraded, err := h.ensureApplyInbox(ctx, profileID)
	if err != nil {
		return nil, err
	}
	return &upgraded, nil
}
