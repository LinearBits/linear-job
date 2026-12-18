package resume

import (
	"fmt"
	"testing"
	"time"
)

func TestVectorSyncLimiterEnforcesWindowAndBoundsKeysLRU(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 12, 18, 9, 0, 0, 0, time.UTC)

	h := &Handler{}
	for i := 0; i < vectorSyncRateLimit; i++ {
		if !h.allowVectorSync("profile-a", now.Add(time.Duration(i)*time.Second)) {
			t.Fatalf("attempt %d should be allowed", i)
		}
	}
	if h.allowVectorSync("profile-a", now.Add(30*time.Second)) {
		t.Fatal("attempt past vectorSyncRateLimit within window must be rejected")
	}
	if !h.allowVectorSync("profile-b", now.Add(30*time.Second)) {
		t.Fatal("distinct profile must have independent quota")
	}
	// After the 1-hour window expires, profile-a may sync again.
	if !h.allowVectorSync("profile-a", now.Add(vectorSyncRateWindow+time.Second)) {
		t.Fatal("attempt after rate window expiry should be allowed")
	}

	// Verify O(1) LRU eviction with small cap: touching key-1 keeps it hot
	// while key-2 (least recently used) is evicted when key-4 arrives.
	small := &vectorSyncLimiter{maxKeys: 3}
	for i := 0; i < vectorSyncRateLimit; i++ {
		small.allow("key-1", now)
	}
	small.allow("key-2", now)
	small.allow("key-3", now)
	// Touch key-1 (even though blocked, it remains most-recently-seen so a flood of 2 new keys doesn't evict it first).
	if small.allow("key-1", now) {
		t.Fatal("key-1 should still be rate-limited")
	}
	small.allow("key-4", now)

	if small.order.Len() != 3 || len(small.keys) != 3 {
		t.Fatalf("expected bounded size 3, got list=%d map=%d", small.order.Len(), len(small.keys))
	}
	if _, exists := small.keys["key-2"]; exists {
		t.Fatal("expected least-recently-used key-2 to be evicted")
	}
	if small.allow("key-1", now) {
		t.Fatal("hot rate-limited key-1 must remain tracked and blocked")
	}

	// Verify hard vectorSyncMaxKeys cap under flood (>8192 unique keys).
	flood := &Handler{}
	for i := 0; i < vectorSyncMaxKeys+500; i++ {
		if !flood.allowVectorSync(fmt.Sprintf("flood-%d", i), now) {
			t.Fatalf("first hit for flood-%d should succeed", i)
		}
	}
	if got := len(flood.vectorSync.keys); got != vectorSyncMaxKeys {
		t.Fatalf("keys len = %d, want exact cap %d", got, vectorSyncMaxKeys)
	}
	if got := flood.vectorSync.order.Len(); got != vectorSyncMaxKeys {
		t.Fatalf("order len = %d, want exact cap %d", got, vectorSyncMaxKeys)
	}
}
