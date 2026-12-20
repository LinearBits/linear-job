package jobs

import (
	"container/list"
	"sync"
	"time"
)

// windowCounters counts recent hits per key. Counters are dropped least
// recently used first when there are too many, never all at once, so flooding
// it with new keys cannot clear the count of a key still in use. The caller
// locks.
type windowCounters struct {
	maxKeys int
	order   *list.List
	keys    map[string]*list.Element
}

type windowCounter struct {
	key  string
	hits []time.Time
}

func newWindowCounters(maxKeys int) windowCounters {
	return windowCounters{maxKeys: maxKeys, order: list.New(), keys: map[string]*list.Element{}}
}

// take records a hit for key unless it already has limit of them in window.
func (c *windowCounters) take(key string, limit int, window time.Duration, now time.Time) bool {
	el, ok := c.keys[key]
	if !ok {
		el = c.order.PushFront(&windowCounter{key: key})
		c.keys[key] = el
		for c.order.Len() > c.maxKeys {
			oldest := c.order.Back()
			c.order.Remove(oldest)
			delete(c.keys, oldest.Value.(*windowCounter).key)
		}
	}
	c.order.MoveToFront(el)
	counter := el.Value.(*windowCounter)
	counter.hits = recentTimes(counter.hits, now, window)
	if len(counter.hits) >= limit {
		return false
	}
	counter.hits = append(counter.hits, now)
	return true
}

func recentTimes(times []time.Time, now time.Time, window time.Duration) []time.Time {
	kept := times[:0]
	for _, at := range times {
		if now.Sub(at) < window {
			kept = append(kept, at)
		}
	}
	return kept
}

// windowLimiter is windowCounters shared by concurrent requests.
type windowLimiter struct {
	mu sync.Mutex
	windowCounters
}

func newWindowLimiter(maxKeys int) *windowLimiter {
	return &windowLimiter{windowCounters: newWindowCounters(maxKeys)}
}

func (l *windowLimiter) allow(key string, limit int, window time.Duration, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.take(key, limit, window, now)
}
