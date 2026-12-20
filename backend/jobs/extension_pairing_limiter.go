package jobs

import (
	"net/http"
	"net/netip"
	"sync"
	"time"

	"github.com/LinearBits/linear-bits/shared/clientip"
)

const (
	pairingRedeemKeyCap        = 50_000
	pairingRedeemFailureBudget = 300
)

// pairingRedeemLimiter guards pairing-code redemption, which has no session:
// each client network gets pairingRedeemLimit attempts a window, and once
// pairingRedeemFailureBudget redemptions fail within a window across all
// clients, redemption pauses for everyone.
type pairingRedeemLimiter struct {
	mu     sync.Mutex
	limit  int
	window time.Duration
	budget int
	windowCounters
	failures []time.Time
}

var defaultPairingRedeemLimiter = newPairingRedeemLimiter(pairingRedeemLimit, pairingLimitWindow, pairingRedeemKeyCap, pairingRedeemFailureBudget)

func newPairingRedeemLimiter(limit int, window time.Duration, maxKeys, budget int) *pairingRedeemLimiter {
	return &pairingRedeemLimiter{limit: limit, window: window, budget: budget, windowCounters: newWindowCounters(maxKeys)}
}

func (h *Handler) pairingRedeemLimiter() *pairingRedeemLimiter {
	if h.ext.pairingLimiter != nil {
		return h.ext.pairingLimiter
	}
	return defaultPairingRedeemLimiter
}

// allow records an attempt from key and reports whether it may proceed.
func (l *pairingRedeemLimiter) allow(key string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.failures = recentTimes(l.failures, now, l.window)
	if len(l.failures) >= l.budget {
		return false
	}
	return l.take(key, l.limit, l.window, now)
}

// fail counts a redemption that named no live code toward the shared budget.
func (l *pairingRedeemLimiter) fail(now time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.failures = append(recentTimes(l.failures, now, l.window), now)
}

// pairingLimitKey is the client's network: its IPv4 address, or its IPv6 /48,
// the largest block one site is routinely assigned.
func pairingLimitKey(r *http.Request) string {
	ip := clientip.From(r)
	addr, err := netip.ParseAddr(ip)
	if err != nil {
		return ip
	}
	addr = addr.Unmap()
	if addr.Is4() {
		return addr.String()
	}
	prefix, err := addr.WithZone("").Prefix(48)
	if err != nil {
		return ip
	}
	return prefix.String()
}
