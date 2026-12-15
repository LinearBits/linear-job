package jobs

import (
	"fmt"
	"testing"
	"time"
)

func TestTTLCacheEvictsOnlyTheLeastRecentlyUsedEntry(t *testing.T) {
	cache := newTTLCache[int](time.Minute, 2)
	computes := 0
	get := func(key string) int {
		t.Helper()
		v, err := cache.load(key, func() (int, error) {
			computes++
			return computes, nil
		})
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	get("popular")
	get("rare")
	get("popular")
	get("new")
	if got := get("popular"); got != 1 {
		t.Fatalf("popular key was needlessly recomputed: got %d", got)
	}
	if got := get("rare"); got != 4 {
		t.Fatalf("least recently used key survived: got %d", got)
	}
}

func TestPulseCacheKeysExactlyAndStaysBounded(t *testing.T) {
	c := newTTLCache[MarketPulse](pulseCacheTTL, maxPulseCacheEntries)
	calls := 0
	compute := func(open int) func() (MarketPulse, error) {
		return func() (MarketPulse, error) {
			calls++
			return MarketPulse{AllMarketsOpen: open}, nil
		}
	}
	us, _ := c.load("7d|United States", compute(547))
	lower, _ := c.load("7d|united states", compute(0))
	again, _ := c.load("7d|United States", compute(-1))
	if us.AllMarketsOpen != 547 || lower.AllMarketsOpen != 0 || again.AllMarketsOpen != 547 || calls != 2 {
		t.Fatalf("a different spelling must not share the canonical entry: us=%d lower=%d again=%d calls=%d",
			us.AllMarketsOpen, lower.AllMarketsOpen, again.AllMarketsOpen, calls)
	}
	for i := 0; i < maxPulseCacheEntries*3; i++ {
		_, _ = c.load(fmt.Sprintf("7d|junk-%d", i), compute(i))
	}
	if n := len(c.entries); n > maxPulseCacheEntries {
		t.Fatalf("cache grew to %d entries, cap is %d", n, maxPulseCacheEntries)
	}
}

// An operator's catalog change reaches every market read, not only the board.
func TestInvalidateMarketCachesClearsPulseTrendsAndStats(t *testing.T) {
	h := NewHandler(nil, nil, nil, nil, nil, nil)
	_, _ = h.pulseCache.load("7d|", func() (MarketPulse, error) { return MarketPulse{AllMarketsOpen: 1}, nil })
	_, _ = h.trendsCache.load("t", func() (GlobalTrendsDTO, error) { return GlobalTrendsDTO{}, nil })
	_, _ = h.statsCache.load("s", func() (Stats, error) { return Stats{}, nil })
	h.invalidateMarketCaches()
	if len(h.pulseCache.entries)+len(h.trendsCache.entries)+len(h.statsCache.entries) != 0 {
		t.Fatalf("market caches survived invalidation: pulse=%d trends=%d stats=%d",
			len(h.pulseCache.entries), len(h.trendsCache.entries), len(h.statsCache.entries))
	}
}
