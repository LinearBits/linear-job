package jobs

import (
	"context"
	"time"

	"github.com/LinearBits/linear-bits/shared/ttlcache"
)

// ttlCache adapts the shared bounded LRU+TTL singleflight cache to jobs'
// nil-safe helper contract (a nil cache computes directly so bare test
// Handlers keep hitting the store).
type ttlCache[T any] struct {
	ttl   time.Duration
	inner *ttlcache.TTLCache[string, T]
}

func newTTLCache[T any](ttl time.Duration, maxKeys int) *ttlCache[T] {
	return &ttlCache[T]{ttl: ttl, inner: ttlcache.New[string, T](maxKeys)}
}

func (c *ttlCache[T]) get(key string) (T, bool) {
	if c == nil || c.inner == nil {
		var zero T
		return zero, false
	}
	return c.inner.Get(key)
}

func (c *ttlCache[T]) load(key string, compute func() (T, error)) (T, error) {
	if c == nil || c.inner == nil {
		return compute()
	}
	return c.inner.GetOrLoad(
		context.Background(),
		key,
		key,
		func(T) time.Duration { return c.ttl },
		func(context.Context) (T, error) { return compute() },
	)
}

func (c *ttlCache[T]) invalidate() {
	if c == nil || c.inner == nil {
		return
	}
	c.inner.Clear()
}
