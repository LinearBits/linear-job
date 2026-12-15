package jobs

import (
	"container/list"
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
// clients, redemption pauses for everyone. Counters are dropped least recently
// used first when there are too many, never all at once, so flooding it with
// new addresses cannot clear a blocked client's count.
type pairingRedeemLimiter struct {
	mu       sync.Mutex
	limit    int
	window   time.Duration
	maxKeys  int
	budget   int
	order    *list.List
	keys     map[string]*list.Element
	failures []time.Time
}

type pairingRedeemCounter struct {
	key  string
	hits []time.Time
}

var defaultPairingRedeemLimiter = newPairingRedeemLimiter(pairingRedeemLimit, pairingLimitWindow, pairingRedeemKeyCap, pairingRedeemFailureBudget)

func newPairingRedeemLimiter(limit int, window time.Duration, maxKeys, budget int) *pairingRedeemLimiter {
	return &pairingRedeemLimiter{limit: limit, window: window, maxKeys: maxKeys, budget: budget, order: list.New(), keys: map[string]*list.Element{}}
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
	el, ok := l.keys[key]
	if !ok {
		el = l.order.PushFront(&pairingRedeemCounter{key: key})
		l.keys[key] = el
		for l.order.Len() > l.maxKeys {
			oldest := l.order.Back()
			l.order.Remove(oldest)
			delete(l.keys, oldest.Value.(*pairingRedeemCounter).key)
		}
	}
	l.order.MoveToFront(el)
	counter := el.Value.(*pairingRedeemCounter)
	counter.hits = recentTimes(counter.hits, now, l.window)
	if len(counter.hits) >= l.limit {
		return false
	}
	counter.hits = append(counter.hits, now)
	return true
}

// fail counts a redemption that named no live code toward the shared budget.
func (l *pairingRedeemLimiter) fail(now time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.failures = append(recentTimes(l.failures, now, l.window), now)
}

func recentTimes(times []time.Time, now time.Time, window time.Duration) []time.Time {
	kept := times[:0]
	for _, at := range times {
		if now.Sub(at) < window {
			kept = append(kept, at)
		}
	}
	return kept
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
