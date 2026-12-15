package jobhub

import (
	"context"
	"sync/atomic"
	"testing"
	"time"
)

// Two replicas campaigning for the same lock: only one runs the work, and the
// other takes over once the first stops.
func TestRunAsLeaderRunsWorkOnOneReplicaAtATime(t *testing.T) {
	env := newHubEnv(t)
	const key int64 = 0x4a6f627354657374
	var running, maxRunning, runs atomic.Int32
	work := func(ctx context.Context) {
		runs.Add(1)
		n := running.Add(1)
		for {
			if m := maxRunning.Load(); n <= m || maxRunning.CompareAndSwap(m, n) {
				break
			}
		}
		<-ctx.Done()
		running.Add(-1)
	}
	firstCtx, stopFirst := context.WithCancel(env.ctx)
	secondCtx, stopSecond := context.WithCancel(env.ctx)
	defer stopSecond()
	firstDone := make(chan struct{})
	go func() {
		defer close(firstDone)
		runAsLeader(firstCtx, env.db.Pool(), key, 50*time.Millisecond, work)
	}()
	waitFor(t, func() bool { return runs.Load() == 1 })
	go runAsLeader(secondCtx, env.db.Pool(), key, 50*time.Millisecond, work)
	time.Sleep(300 * time.Millisecond)
	if runs.Load() != 1 {
		t.Fatalf("runs = %d while the first replica leads, want 1", runs.Load())
	}
	stopFirst()
	<-firstDone
	waitFor(t, func() bool { return runs.Load() == 2 })
	if maxRunning.Load() != 1 {
		t.Fatalf("max concurrent leaders = %d, want 1", maxRunning.Load())
	}
}

func TestRunAsLeaderBacksOffWhenWorkReturns(t *testing.T) {
	env := newHubEnv(t)
	ctx, cancel := context.WithCancel(env.ctx)
	runs := make(chan struct{}, 2)
	done := make(chan struct{})
	go func() {
		defer close(done)
		runAsLeader(ctx, env.db.Pool(), 0x4a6f627352657472, 200*time.Millisecond, func(ctx context.Context) {
			select {
			case runs <- struct{}{}:
			case <-ctx.Done():
			}
		})
	}()
	t.Cleanup(func() {
		cancel()
		<-done
	})
	select {
	case <-runs:
	case <-time.After(3 * time.Second):
		t.Fatal("worker did not acquire leadership")
	}
	select {
	case <-runs:
		t.Fatal("worker immediately reacquired leadership after returning")
	case <-time.After(50 * time.Millisecond):
	}
	select {
	case <-runs:
	case <-time.After(time.Second):
		t.Fatal("worker did not retry after returning")
	}
}

func waitFor(t *testing.T, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatal("condition not met within 5s")
		}
		time.Sleep(10 * time.Millisecond)
	}
}
