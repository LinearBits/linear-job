package jobs

import (
	"strconv"
	"testing"
	"time"
)

func TestWindowLimiterKeepsABlockedKeyThroughAFlood(t *testing.T) {
	const maxKeys = 50
	l := newWindowLimiter(maxKeys)
	now := time.Now()
	for range 3 {
		l.allow("busy", 3, time.Minute, now)
	}
	for i := range maxKeys * 4 {
		if l.allow("busy", 3, time.Minute, now) {
			t.Fatalf("blocked key allowed after %d other keys", i)
		}
		l.allow("flood-"+strconv.Itoa(i), 3, time.Minute, now)
	}
	if len(l.keys) != maxKeys {
		t.Fatalf("keys = %d, want %d", len(l.keys), maxKeys)
	}
	if !l.allow("busy", 3, time.Minute, now.Add(2*time.Minute)) {
		t.Fatal("key still blocked after its window")
	}
}

func TestOAuthLimitsSurviveAKeyFlood(t *testing.T) {
	now := time.Now()
	for range 20 {
		allowRegistration("oauth-flood-victim", now)
	}
	allowOAuthEndpoint("token", "oauth-flood-victim", 1, time.Minute, now)
	for i := range 5100 {
		key := "oauth-flood-" + strconv.Itoa(i)
		allowRegistration(key, now)
		allowOAuthEndpoint("token", key, 1, time.Minute, now)
	}
	if allowRegistration("oauth-flood-victim", now) {
		t.Error("a flood of keys cleared the registration limit")
	}
	if allowOAuthEndpoint("token", "oauth-flood-victim", 1, time.Minute, now) {
		t.Error("a flood of keys cleared the endpoint limit")
	}
}
