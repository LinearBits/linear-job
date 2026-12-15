package jobs

import (
	"context"
	"testing"
	"time"
)

func TestApplyInboxMXCacheReusesHealthAndRechecksFailuresSooner(t *testing.T) {
	checks := 0
	cache := &applyInboxMXCache{lookup: func(_ context.Context, domain string) bool {
		checks++
		return domain == "healthy.example"
	}}
	ctx := context.Background()
	first, second := cache.check(ctx, "healthy.example"), cache.check(ctx, "healthy.example")
	if !first || !second || checks != 1 {
		t.Fatalf("healthy MX lookup was not reused: %d checks", checks)
	}
	if time.Until(cache.expiresAt) < 4*time.Minute {
		t.Fatal("healthy MX result expired too soon")
	}
	first, second = cache.check(ctx, "missing.example"), cache.check(ctx, "missing.example")
	if first || second || checks != 2 {
		t.Fatalf("failed MX lookup was not briefly reused: %d checks", checks)
	}
	if time.Until(cache.expiresAt) > time.Minute {
		t.Fatal("failed MX result was cached too long")
	}
	cache.expiresAt = time.Now().Add(-time.Second)
	cache.check(ctx, "missing.example")
	if checks != 3 {
		t.Fatal("expired MX result was not rechecked")
	}
}

func TestApplyInboxMXCacheDoesNotStoreCanceledLookup(t *testing.T) {
	checks := 0
	cache := &applyInboxMXCache{lookup: func(ctx context.Context, _ string) bool {
		checks++
		return ctx.Err() == nil
	}}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if cache.check(ctx, "careers.example") {
		t.Fatal("canceled lookup appeared healthy")
	}
	if !cache.check(context.Background(), "careers.example") || checks != 2 {
		t.Fatalf("canceled lookup was cached: %d checks", checks)
	}
}

func TestApplyInboxMXCacheKeepsMultipleDomainsWithoutHoldingLockAcrossIO(t *testing.T) {
	checks := map[string]int{}
	inFirst := make(chan struct{})
	releaseFirst := make(chan struct{})
	cache := &applyInboxMXCache{lookup: func(_ context.Context, domain string) bool {
		checks[domain]++
		if domain == "slow.example" {
			close(inFirst)
			<-releaseFirst
		}
		return true
	}}

	doneSlow := make(chan bool, 1)
	go func() {
		doneSlow <- cache.check(context.Background(), "slow.example")
	}()
	<-inFirst

	// A lookup for another domain must not block on slow.example's network call.
	doneFast := make(chan bool, 1)
	go func() {
		doneFast <- cache.check(context.Background(), "fast.example")
	}()
	select {
	case ok := <-doneFast:
		if !ok {
			t.Fatal("fast domain lookup failed")
		}
	case <-time.After(2 * time.Second):
		close(releaseFirst)
		t.Fatal("fast domain lookup blocked behind slow lookup mutex")
	}

	close(releaseFirst)
	if !<-doneSlow {
		t.Fatal("slow domain lookup failed")
	}
	// Revisiting slow.example after fast.example must hit per-domain cache.
	if !cache.check(context.Background(), "slow.example") || checks["slow.example"] != 1 {
		t.Fatalf("per-domain cache thrashing: checks=%v", checks)
	}
}
