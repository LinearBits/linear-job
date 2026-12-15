package employer

import (
	"net/http"
	"testing"
	"time"
)

func TestF063NotificationStreamConcurrencyCapAndIdleBackoff(t *testing.T) {
	h := &Handler{}
	const pid = "profile-sse-1"

	releases := make([]func(), 0, maxNotificationStreamsPerProfile)
	for i := 0; i < maxNotificationStreamsPerProfile; i++ {
		rel, ok := h.acquireNotificationStream(pid)
		if !ok || rel == nil {
			t.Fatalf("stream %d should be accepted", i+1)
		}
		releases = append(releases, rel)
	}
	if _, ok := h.acquireNotificationStream(pid); ok {
		t.Fatalf("stream %d should be rejected once per-profile cap (%d) is reached", maxNotificationStreamsPerProfile+1, maxNotificationStreamsPerProfile)
	}
	// Another profile still has its own budget.
	relOther, okOther := h.acquireNotificationStream("profile-sse-2")
	if !okOther || relOther == nil {
		t.Fatal("separate profile should not be affected by another profile's cap")
	}
	relOther()

	// Releasing one slot allows a new stream and cleans up when count hits 0.
	releases[0]()
	relNew, okNew := h.acquireNotificationStream(pid)
	if !okNew || relNew == nil {
		t.Fatal("stream after release should succeed")
	}
	relNew()
	for _, rel := range releases[1:] {
		rel()
	}
	h.streamMu.Lock()
	remaining := len(h.activeStreams)
	h.streamMu.Unlock()
	if remaining != 0 {
		t.Fatalf("activeStreams map leaked %d entries after full release", remaining)
	}

	// Adaptive idle backoff: 2s -> 4s -> 8s -> 15s cap, then resets to 2s on delivery.
	d := notificationStreamPollMin
	d = nextNotificationPollInterval(d, 0)
	if d != 4*time.Second {
		t.Fatalf("first idle backoff = %v, want 4s", d)
	}
	d = nextNotificationPollInterval(d, 0)
	if d != 8*time.Second {
		t.Fatalf("second idle backoff = %v, want 8s", d)
	}
	d = nextNotificationPollInterval(d, 0)
	if d != notificationStreamPollMax {
		t.Fatalf("capped idle backoff = %v, want %v", d, notificationStreamPollMax)
	}
	d = nextNotificationPollInterval(d, 1)
	if d != notificationStreamPollMin {
		t.Fatalf("post-delivery poll interval = %v, want %v", d, notificationStreamPollMin)
	}
}

func TestF068ManualERPSyncInFlightMutexAndCooldown(t *testing.T) {
	now := time.Date(2026, 12, 14, 10, 0, 0, 0, time.UTC)
	h := &Handler{now: func() time.Time { return now }}
	const orgID = "org-sync-1"

	release, status, _ := h.beginManualERPSync(orgID)
	if status != 0 || release == nil {
		t.Fatalf("initial sync guard failed: status=%d", status)
	}
	// Concurrent sync for same org returns 409 Conflict.
	if _, conflictStatus, _ := h.beginManualERPSync(orgID); conflictStatus != http.StatusConflict {
		t.Fatalf("concurrent sync status = %d, want 409", conflictStatus)
	}
	// Separate org can sync concurrently.
	releaseOther, otherStatus, _ := h.beginManualERPSync("org-sync-2")
	if otherStatus != 0 || releaseOther == nil {
		t.Fatalf("other org sync status = %d, want 0", otherStatus)
	}
	releaseOther(false)

	// Completing starts cooldown -> immediate retry returns 429 Too Many Requests.
	release(true)
	if _, coolStatus, _ := h.beginManualERPSync(orgID); coolStatus != http.StatusTooManyRequests {
		t.Fatalf("cooldown sync status = %d, want 429", coolStatus)
	}
	// After cooldown elapses, sync is allowed again.
	now = now.Add(erpManualSyncCooldown)
	release2, okStatus, _ := h.beginManualERPSync(orgID)
	if okStatus != 0 || release2 == nil {
		t.Fatalf("post-cooldown sync status = %d, want 0", okStatus)
	}
	release2(false)
}
