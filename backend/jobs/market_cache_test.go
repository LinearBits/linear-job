package jobs

import (
	"sync"
	"testing"
	"time"
)

func TestPulseCacheComputesDifferentWindowsConcurrently(t *testing.T) {
	cache := newTTLCache[MarketPulse](pulseCacheTTL, maxPulseCacheEntries)
	entered := make(chan string, 2)
	release := make(chan struct{})
	var group sync.WaitGroup
	var once sync.Once
	releaseAll := func() { once.Do(func() { close(release) }) }
	defer func() {
		releaseAll()
		group.Wait()
	}()
	for _, window := range []string{"7d", "30d"} {
		group.Add(1)
		go func(window string) {
			defer group.Done()
			pulse, err := cache.load(window, func() (MarketPulse, error) {
				entered <- window
				<-release
				return MarketPulse{Window: window}, nil
			})
			if err != nil || pulse.Window != window {
				t.Errorf("window %s returned %+v, %v", window, pulse, err)
			}
		}(window)
	}
	for range 2 {
		select {
		case <-entered:
		case <-time.After(time.Second):
			t.Fatal("a distinct market window waited for another computation")
		}
	}
	releaseAll()
}

func TestPulseCacheSharesSameWindowComputation(t *testing.T) {
	cache := newTTLCache[MarketPulse](pulseCacheTTL, maxPulseCacheEntries)
	const callers = 8
	var group sync.WaitGroup
	var computes int
	var mu sync.Mutex
	for range callers {
		group.Add(1)
		go func() {
			defer group.Done()
			pulse, err := cache.load("7d", func() (MarketPulse, error) {
				mu.Lock()
				computes++
				mu.Unlock()
				return MarketPulse{Window: "7d"}, nil
			})
			if err != nil || pulse.Window != "7d" {
				t.Errorf("shared window returned %+v, %v", pulse, err)
			}
		}()
	}
	group.Wait()
	if computes != 1 {
		t.Fatalf("compute calls = %d, want one", computes)
	}
}
