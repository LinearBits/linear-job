package jobs

import (
	"context"
	"net/http"
	"testing"
	"time"
)

func TestHandler_BackgroundTasksBoundedDeduplicatedAndAwaitShutdown(t *testing.T) {
	h := NewHandler(nil, nil, nil, nil, nil, nil)
	ctx, cancel := context.WithCancel(context.Background())
	awaitDone := make(chan struct{})
	go func() {
		defer close(awaitDone)
		h.AwaitBackgroundTasks(ctx)
	}()

	// Wait briefly until AwaitBackgroundTasks installs bgBaseCtx so spawned
	// tasks observe shutdown cancellation.
	deadline := time.Now().Add(time.Second)
	for {
		h.bg.mu.Lock()
		ready := h.bg.baseCtx != nil
		h.bg.mu.Unlock()
		if ready || time.Now().After(deadline) {
			break
		}
		time.Sleep(time.Millisecond)
	}

	started := make(chan string, maxConcurrentCompanyBackgroundTasks)
	release := make(chan struct{})
	for i := range maxConcurrentCompanyBackgroundTasks {
		id := string(rune('a' + i))
		status, msg := h.startCompanyBackgroundTask("poll", id, time.Minute, "test panic", func(tctx context.Context) {
			started <- id
			select {
			case <-release:
			case <-tctx.Done():
			}
		})
		if status != 0 {
			t.Fatalf("unexpected rejection starting %s: %d %s", id, status, msg)
		}
	}
	for range maxConcurrentCompanyBackgroundTasks {
		<-started
	}

	// Duplicate company task returns 409 Conflict.
	if status, _ := h.startCompanyBackgroundTask("poll", "a", time.Minute, "test panic", func(context.Context) {}); status != http.StatusConflict {
		t.Fatalf("expected 409 for duplicate company task, got %d", status)
	}
	// Extra distinct company hits concurrency ceiling and returns 429.
	if status, _ := h.startCompanyBackgroundTask("poll", "overflow", time.Minute, "test panic", func(context.Context) {}); status != http.StatusTooManyRequests {
		t.Fatalf("expected 429 when semaphore saturated, got %d", status)
	}

	// Shutdown cancels active task contexts and AwaitBackgroundTasks drains them.
	cancel()
	select {
	case <-awaitDone:
	case <-time.After(2 * time.Second):
		close(release)
		t.Fatal("AwaitBackgroundTasks did not drain after cancel")
	}

	// Tasks spawned after shutdown are rejected cleanly.
	if status, _ := h.startCompanyBackgroundTask("logo", "after", time.Minute, "test panic", func(context.Context) {}); status != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 after shutdown, got %d", status)
	}
}
