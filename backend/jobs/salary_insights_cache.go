package jobs

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"
)

const (
	// salarySnapshotFreshFor is how long a computed market is served as current;
	// after it the snapshot is still served (marked stale) while a recompute runs.
	salarySnapshotFreshFor = 15 * time.Minute
	// salarySnapshotMaxServeAge bounds how old a snapshot may be and still be
	// served instantly; older ones are recomputed first and shown only when the
	// recompute does not finish within the request's wait.
	salarySnapshotMaxServeAge = 24 * time.Hour
	// salarySnapshotComputeTimeout caps one background recompute.
	salarySnapshotComputeTimeout = 60 * time.Second
	// salarySnapshotComputeSlots bounds concurrent recomputes per process: each
	// fans out into several analytics queries, and under load unbounded cold
	// computes were what pushed requests past their timeout.
	salarySnapshotComputeSlots    = 2
	salaryInsightsCacheMaxEntries = 128
	// salarySnapshotTouchEvery throttles requested_at writes per market.
	salarySnapshotTouchEvery = 5 * time.Minute

	salaryInsightsCacheControl      = "public, max-age=300, stale-while-revalidate=3600"
	salaryInsightsStaleCacheControl = "public, max-age=15"
)

// salaryInsightsWaitBudget is the longest a request waits for a market that
// has no snapshot yet before answering 503 with Retry-After; the compute
// carries on and the retry finds it. A variable so tests can shorten it.
var salaryInsightsWaitBudget = 12 * time.Second

// salaryInsightsCache keeps computed market snapshots in memory (the database
// table is the durable copy), deduplicates recomputes per market and bounds
// how many run at once. The zero value (nil) disables caching so
// directly-constructed test Handlers compute on every request.
type salaryInsightsCache struct {
	mu      sync.Mutex
	entries map[string]*salarySnapshotEntry
	group   singleflight.Group
	loads   singleflight.Group
	slots   chan struct{}
	now     func() time.Time
}

type salarySnapshotEntry struct {
	snapshot   salaryInsightsSnapshot
	freshUntil time.Time
	// expiresAt is when the snapshot stops being served without a recompute
	// attempt first (salarySnapshotMaxServeAge after it was generated).
	expiresAt time.Time
	touchedAt time.Time
	usedAt    time.Time
}

func newSalaryInsightsCache() *salaryInsightsCache {
	return &salaryInsightsCache{
		entries: make(map[string]*salarySnapshotEntry),
		slots:   make(chan struct{}, salarySnapshotComputeSlots),
		now:     time.Now,
	}
}

// salaryInsightsCacheKey names one market. Title searches are answered from
// the market's snapshot, so callers clear TitleQuery before keying.
func salaryInsightsCacheKey(filter SalaryInsightsFilter) string {
	return fmt.Sprintf(
		"%s|%s|%d|%s|%s",
		strings.TrimSpace(filter.Country),
		strings.ToUpper(strings.TrimSpace(filter.Currency)),
		filter.WindowDays,
		strings.ToLower(strings.TrimSpace(filter.TitleQuery)),
		strings.TrimSpace(filter.Role),
	)
}

func (c *salaryInsightsCache) clock() time.Time {
	if c.now != nil {
		return c.now()
	}
	return time.Now()
}

// lookup returns a copy of the market's entry. Snapshots are never mutated
// after they are stored, so sharing their slices is safe.
func (c *salaryInsightsCache) lookup(key string) (salarySnapshotEntry, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	entry, ok := c.entries[key]
	if !ok {
		return salarySnapshotEntry{}, false
	}
	entry.usedAt = c.clock()
	return *entry, true
}

// remember stores a snapshot that is age old (0 when just computed) unless
// the entry already holds a newer one, and returns what the entry now holds.
func (c *salaryInsightsCache) remember(
	key string,
	snapshot salaryInsightsSnapshot,
	age time.Duration,
) salarySnapshotEntry {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := c.clock()
	if current, ok := c.entries[key]; ok &&
		current.snapshot.Insights.GeneratedAt.After(snapshot.Insights.GeneratedAt) {
		current.usedAt = now
		return *current
	}
	if _, ok := c.entries[key]; !ok && len(c.entries) >= salaryInsightsCacheMaxEntries {
		c.evictLocked()
	}
	entry := &salarySnapshotEntry{
		snapshot:   snapshot,
		freshUntil: now.Add(salarySnapshotFreshFor - age),
		expiresAt:  now.Add(salarySnapshotMaxServeAge - age),
		usedAt:     now,
	}
	if previous, ok := c.entries[key]; ok {
		entry.touchedAt = previous.touchedAt
	}
	c.entries[key] = entry
	return *entry
}

// evictLocked drops the least recently used market. Callers hold c.mu.
func (c *salaryInsightsCache) evictLocked() {
	var oldestKey string
	var oldest time.Time
	for key, entry := range c.entries {
		if oldestKey == "" || entry.usedAt.Before(oldest) {
			oldestKey, oldest = key, entry.usedAt
		}
	}
	delete(c.entries, oldestKey)
}

// touchDue reports whether the market's requested_at should be written now,
// recording the touch when it is.
func (c *salaryInsightsCache) touchDue(key string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	entry, ok := c.entries[key]
	if !ok {
		return false
	}
	now := c.clock()
	if !entry.touchedAt.IsZero() && now.Sub(entry.touchedAt) < salarySnapshotTouchEvery {
		return false
	}
	entry.touchedAt = now
	return true
}

// acquire takes one of the compute slots, or gives up when ctx ends.
func (c *salaryInsightsCache) acquire(ctx context.Context) error {
	select {
	case c.slots <- struct{}{}:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (c *salaryInsightsCache) release() {
	<-c.slots
}
