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

func (c *ttlCache[T]) loadContext(ctx context.Context, key string, compute func(context.Context) (T, error)) (T, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if c == nil || c.inner == nil {
		return compute(ctx)
	}
	return c.inner.GetOrLoad(
		ctx,
		key,
		key,
		func(T) time.Duration { return c.ttl },
		compute,
	)
}
