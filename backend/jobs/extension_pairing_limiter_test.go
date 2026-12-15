package jobs

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestPairingRedeemLimiterIsNotResetByAFloodOfAddresses(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 12, 15, 10, 0, 0, 0, time.UTC)
	limiter := newPairingRedeemLimiter(2, time.Minute, 3, 1000)
	for range 2 {
		if !limiter.allow("attacker", now) {
			t.Fatal("first attempts were refused")
		}
	}
	for i := range 100 {
		if !limiter.allow(fmt.Sprintf("198.51.100.%d", i), now) {
			t.Fatalf("fresh address %d refused", i)
		}
		if limiter.allow("attacker", now) {
			t.Fatalf("attacker's count was cleared after %d new addresses", i+1)
		}
	}
	if !limiter.allow("attacker", now.Add(time.Minute)) {
		t.Fatal("window never slid")
	}
}

func TestPairingRedeemLimiterEvictsOnlyTheLeastRecentlyUsed(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 12, 15, 10, 0, 0, 0, time.UTC)
	limiter := newPairingRedeemLimiter(1, time.Minute, 2, 1000)
	limiter.allow("idle", now)
	limiter.allow("busy", now)
	limiter.allow("newcomer", now)
	if limiter.allow("busy", now) {
		t.Fatal("a recently used counter was dropped")
	}
	if len(limiter.keys) != 2 || limiter.keys["idle"] != nil {
		t.Fatalf("kept %d counters, idle kept: %v", len(limiter.keys), limiter.keys["idle"] != nil)
	}
}

func TestPairingRedeemFailureBudgetPausesEveryone(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 12, 15, 10, 0, 0, 0, time.UTC)
	limiter := newPairingRedeemLimiter(10, time.Minute, 100, 3)
	for range 3 {
		limiter.fail(now)
	}
	if limiter.allow("203.0.113.9", now.Add(time.Second)) {
		t.Fatal("redeem stayed open after the failure budget ran out")
	}
	if !limiter.allow("203.0.113.9", now.Add(time.Minute)) {
		t.Fatal("redeem stayed paused after the window")
	}
}

func TestPairingLimitKeyGroupsIPv6By48(t *testing.T) {
	t.Parallel()
	key := func(remote string) string {
		req := httptest.NewRequest(http.MethodPost, "/", nil)
		req.RemoteAddr = remote
		return pairingLimitKey(req)
	}
	if a, b := key("[2001:db8:1:1::1]:4000"), key("[2001:db8:1:ffff::2]:4000"); a != "2001:db8:1::/48" || a != b {
		t.Fatalf("one /48 got keys %q and %q", a, b)
	}
	if key("[2001:db8:2::1]:4000") == key("[2001:db8:1::1]:4000") {
		t.Fatal("two /48s shared a key")
	}
	if got := key("[::ffff:203.0.113.5]:4000"); got != "203.0.113.5" || key("203.0.113.5:4000") != got {
		t.Fatalf("IPv4 key = %q", got)
	}
}

func TestPairingRedeemPausesForEveryoneAfterTooManyFailures(t *testing.T) {
	t.Parallel()
	store := newConnectionTestStore()
	mux := connectionTestMux(store, fakeAuth{}, func(h *Handler) {
		h.ext.pairingLimiter = newPairingRedeemLimiter(10, time.Minute, 100, 3)
	})
	redeem := func(remote, code string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/tokens/redeem", strings.NewReader(`{"code":"`+code+`"}`))
		req.RemoteAddr = remote
		return serve(mux, req)
	}
	for i, code := range []string{"bad", "ABCD-EFGH", "WXYZ-2345"} {
		if res := redeem(fmt.Sprintf("192.0.2.%d:4000", i+10), code); res.Code != http.StatusBadRequest {
			t.Fatalf("failure %d = %d: %s", i, res.Code, res.Body.String())
		}
	}
	res := redeem("198.51.100.200:4000", "ABCD-EFGH")
	if res.Code != http.StatusTooManyRequests || res.Header().Get("Retry-After") == "" {
		t.Fatalf("after the failure budget = %d %v", res.Code, res.Header())
	}
	if store.redeemHash != pairingCodeHash("WXYZ2345") {
		t.Fatal("the paused request reached the store")
	}
}
