package jobs

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// gatedPacingStore blocks its first read until release closes; each read
// returns a config whose SiteMinGapSeconds is gap(call number).
type gatedPacingStore struct {
	Store
	aiApplyPacingStore
	release chan struct{}
	calls   atomic.Int32
	gap     func(call int32) int
}

func (s *gatedPacingStore) LoadAIApplyPacing(context.Context) (AIApplyPacingConfig, error) {
	call := s.calls.Add(1)
	if call == 1 {
		<-s.release
	}
	cfg := defaultAIApplyPacing()
	cfg.Site.SiteMinGapSeconds = s.gap(call)
	return cfg, nil
}

func newGatedPacingHandler(t *testing.T, gap func(int32) int) (*Handler, *gatedPacingStore) {
	t.Helper()
	invalidateAIApplyPacing()
	t.Cleanup(invalidateAIApplyPacing)
	store := &gatedPacingStore{release: make(chan struct{}), gap: gap}
	return &Handler{repo: store}, store
}

func waitForPacingCalls(t *testing.T, store *gatedPacingStore, n int32) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for store.calls.Load() < n {
		if time.Now().After(deadline) {
			t.Fatalf("pacing reads = %d, want %d", store.calls.Load(), n)
		}
		time.Sleep(time.Millisecond)
	}
}

func TestAIApplyPacingMissesShareOneRead(t *testing.T) {
	h, store := newGatedPacingHandler(t, func(int32) int { return 111 })
	var wg sync.WaitGroup
	gaps := make(chan int, 9)
	ask := func() {
		defer wg.Done()
		cfg, _, _ := h.aiApplyPacing(context.Background())
		gaps <- cfg.Site.SiteMinGapSeconds
	}
	wg.Add(1)
	go ask()
	waitForPacingCalls(t, store, 1)
	for range 8 {
		wg.Add(1)
		go ask()
	}
	time.Sleep(50 * time.Millisecond)
	close(store.release)
	wg.Wait()
	close(gaps)
	for gap := range gaps {
		if gap != 111 {
			t.Fatalf("a caller got gap %d, want the shared read's 111", gap)
		}
	}
	if cfg, _, _ := h.aiApplyPacing(context.Background()); cfg.Site.SiteMinGapSeconds != 111 {
		t.Fatalf("cached gap = %d", cfg.Site.SiteMinGapSeconds)
	}
	if got := store.calls.Load(); got != 1 {
		t.Fatalf("pacing reads = %d for concurrent misses, want 1", got)
	}
}

func TestAIApplyPacingReadFromBeforeASaveIsNotCached(t *testing.T) {
	h, store := newGatedPacingHandler(t, func(call int32) int {
		if call == 1 {
			return 1 // read before the admin save
		}
		return 2
	})
	stale := make(chan int, 1)
	go func() {
		cfg, _, _ := h.aiApplyPacing(context.Background())
		stale <- cfg.Site.SiteMinGapSeconds
	}()
	waitForPacingCalls(t, store, 1)
	invalidateAIApplyPacing()
	if cfg, _, _ := h.aiApplyPacing(context.Background()); cfg.Site.SiteMinGapSeconds != 2 {
		t.Fatalf("a request after the save got gap %d, want 2", cfg.Site.SiteMinGapSeconds)
	}
	close(store.release)
	<-stale
	if cfg, _, _ := h.aiApplyPacing(context.Background()); cfg.Site.SiteMinGapSeconds != 2 {
		t.Fatalf("the read from before the save replaced the cache: gap %d, want 2", cfg.Site.SiteMinGapSeconds)
	}
	if got := store.calls.Load(); got != 2 {
		t.Fatalf("pacing reads = %d, want 2", got)
	}
}

func TestAIApplyPacingWaiterLeavesOnItsOwnContext(t *testing.T) {
	h, store := newGatedPacingHandler(t, func(int32) int { return 111 })
	leader := make(chan struct{})
	go func() {
		defer close(leader)
		h.aiApplyPacing(context.Background())
	}()
	waitForPacingCalls(t, store, 1)
	gone, cancel := context.WithCancel(context.Background())
	cancel()
	done := make(chan struct{})
	go func() {
		defer close(done)
		if _, _, paced := h.aiApplyPacing(gone); !paced {
			t.Error("pacing store not used")
		}
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Error("a canceled caller kept waiting on the shared read")
	}
	close(store.release)
	<-leader
}

type failingPacingStore struct {
	Store
	aiApplyPacingStore
	cfg AIApplyPacingConfig
	err error
}

func (s *failingPacingStore) LoadAIApplyPacing(context.Context) (AIApplyPacingConfig, error) {
	return s.cfg, s.err
}

func TestAIApplyPacingKeepsTheLastLimitsWhenTheReadFails(t *testing.T) {
	forget := func() {
		invalidateAIApplyPacing()
		pacingCache.Lock()
		pacingCache.known = false
		pacingCache.Unlock()
	}
	forget()
	t.Cleanup(forget)
	store := &failingPacingStore{cfg: defaultAIApplyPacing(), err: errors.New("database unavailable")}
	store.cfg.Site.SiteMinGapSeconds = 987
	h := &Handler{repo: store}
	if cfg, _, _ := h.aiApplyPacing(context.Background()); cfg.Site != defaultAIApplyPacing().Site {
		t.Fatalf("never loaded = %+v, want the defaults", cfg.Site)
	}
	store.err = nil
	if cfg, _, _ := h.aiApplyPacing(context.Background()); cfg.Site.SiteMinGapSeconds != 987 {
		t.Fatalf("loaded gap = %d", cfg.Site.SiteMinGapSeconds)
	}
	invalidateAIApplyPacing()
	store.err = errors.New("database unavailable")
	if cfg, _, _ := h.aiApplyPacing(context.Background()); cfg.Site.SiteMinGapSeconds != 987 {
		t.Fatalf("gap after a failed read = %d, want the admin's last setting", cfg.Site.SiteMinGapSeconds)
	}
}
