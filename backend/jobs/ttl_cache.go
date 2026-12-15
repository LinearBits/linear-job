package jobs

import (
	"container/list"
	"strconv"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"
)

// ttlCache memoizes an expensive public aggregate per key for ttl and collapses
// concurrent misses into one computation. A nil cache computes every time, so
// directly-constructed test Handlers keep hitting the store.
type ttlCache[T any] struct {
	ttl      time.Duration
	maxKeys  int
	mu       sync.Mutex
	entries  map[string]*list.Element
	recency  list.List
	version  uint64
	inflight singleflight.Group
}

type ttlCacheEntry[T any] struct {
	key       string
	expiresAt time.Time
	value     T
}

func newTTLCache[T any](ttl time.Duration, maxKeys int) *ttlCache[T] {
	return &ttlCache[T]{ttl: ttl, maxKeys: maxKeys, entries: make(map[string]*list.Element)}
}

func (c *ttlCache[T]) get(key string) (T, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	var zero T
	element := c.entries[key]
	if element == nil {
		return zero, false
	}
	entry := element.Value.(ttlCacheEntry[T])
	if !time.Now().Before(entry.expiresAt) {
		delete(c.entries, key)
		c.recency.Remove(element)
		return zero, false
	}
	c.recency.MoveToFront(element)
	return entry.value, true
}

func (c *ttlCache[T]) load(key string, compute func() (T, error)) (T, error) {
	if c == nil {
		return compute()
	}
	if v, ok := c.get(key); ok {
		return v, nil
	}
	c.mu.Lock()
	version := c.version
	c.mu.Unlock()
	value, err, _ := c.inflight.Do(strconv.FormatUint(version, 10)+":"+key, func() (any, error) {
		if v, ok := c.get(key); ok {
			return v, nil
		}
		computed, err := compute()
		if err != nil {
			return computed, err
		}
		c.mu.Lock()
		defer c.mu.Unlock()
		if c.version != version {
			return computed, nil
		}
		if c.maxKeys > 0 && len(c.entries) >= c.maxKeys {
			oldest := c.recency.Back()
			delete(c.entries, oldest.Value.(ttlCacheEntry[T]).key)
			c.recency.Remove(oldest)
		}
		c.entries[key] = c.recency.PushFront(ttlCacheEntry[T]{
			key: key, expiresAt: time.Now().Add(c.ttl), value: computed,
		})
		return computed, nil
	})
	if err != nil {
		var zero T
		return zero, err
	}
	return value.(T), nil
}

func (c *ttlCache[T]) invalidate() {
	if c == nil {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.version++
	clear(c.entries)
	c.recency.Init()
}
