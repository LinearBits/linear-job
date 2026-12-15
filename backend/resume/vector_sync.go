package resume

import (
	"context"
	"sync"
	"time"

	"github.com/LinearBits/linear-job/access"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

const (
	vectorSyncRateLimit  = 20
	vectorSyncRateWindow = time.Hour
)

type vectorSyncLimiter struct {
	mu   sync.Mutex
	hits map[string][]time.Time
}

func (h *Handler) allowVectorSync(profileID string, now time.Time) bool {
	h.vectorSync.mu.Lock()
	defer h.vectorSync.mu.Unlock()
	if h.vectorSync.hits == nil {
		h.vectorSync.hits = make(map[string][]time.Time)
	}
	if len(h.vectorSync.hits) > 4096 {
		cutoff := now.Add(-vectorSyncRateWindow)
		for k, times := range h.vectorSync.hits {
			if len(times) == 0 || times[len(times)-1].Before(cutoff) {
				delete(h.vectorSync.hits, k)
			}
		}
	}
	cutoff := now.Add(-vectorSyncRateWindow)
	prev := h.vectorSync.hits[profileID]
	kept := prev[:0]
	for _, ts := range prev {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	if len(kept) >= vectorSyncRateLimit {
		h.vectorSync.hits[profileID] = kept
		return false
	}
	h.vectorSync.hits[profileID] = append(kept, now)
	return true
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
