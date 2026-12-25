package resume

import (
	"container/list"
	"context"
	"sync"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-job/access"
)

const (
	vectorSyncRateLimit  = 20
	vectorSyncRateWindow = time.Hour
	vectorSyncMaxKeys    = 8192
)

type vectorSyncLimiter struct {
	mu      sync.Mutex
	maxKeys int
	order   *list.List
	keys    map[string]*list.Element
}

type vectorSyncCounter struct {
	key  string
	hits []time.Time
}

func (l *vectorSyncLimiter) allow(profileID string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.order == nil {
		l.order = list.New()
	}
	if l.keys == nil {
		l.keys = make(map[string]*list.Element)
	}
	capKeys := l.maxKeys
	if capKeys <= 0 {
		capKeys = vectorSyncMaxKeys
	}
	el, ok := l.keys[profileID]
	if !ok {
		el = l.order.PushFront(&vectorSyncCounter{key: profileID})
		l.keys[profileID] = el
		for l.order.Len() > capKeys {
			oldest := l.order.Back()
			l.order.Remove(oldest)
			delete(l.keys, oldest.Value.(*vectorSyncCounter).key)
		}
	} else {
		l.order.MoveToFront(el)
	}
	counter := el.Value.(*vectorSyncCounter)
	cutoff := now.Add(-vectorSyncRateWindow)
	kept := counter.hits[:0]
	for _, ts := range counter.hits {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	if len(kept) >= vectorSyncRateLimit {
		counter.hits = kept
		return false
	}
	counter.hits = append(kept, now)
	return true
}

func (h *Handler) allowVectorSync(profileID string, now time.Time) bool {
	return h.vectorSync.allow(profileID, now)
}

func (h *Handler) embedResumeChunksAuthorized(ctx context.Context, p *jobcontract.Profile, resumeID string, chunks []ResumeChunk) []ResumeChunk {
	ai, err := h.resolveAIFeatureClient(ctx, p.ID, jobcontract.FeatureResume, jobcontract.ModeBackground)
	if err != nil || ai == nil || !ai.Enabled() {
		return chunks
	}
	// Mirror ai_route.go: a personal key is always allowed; platform-key
	// fallback is restricted to profiles entitled to FlagAIResume.
	if !ai.IsPersonal() && !access.Has(ctx, h.engine, p, jobcontract.FlagAIResume) {
		return chunks
	}
	start := time.Now()
	out, embedErr := embedResumeChunksWithErr(ctx, ai, chunks, resumeID)
	h.recordResumeAIUsage(ctx, p.ID, ai, start, embedErr)
	return out
}
