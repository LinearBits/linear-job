package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"runtime/debug"
	"strings"
	"sync"

	"github.com/LinearBits/linear-bits/shared/safe"
)

type resumeEnrichmentWork struct {
	h        *Handler
	baseCtx  context.Context
	resumeID string
	mapping  json.RawMessage
}

type resumeEnrichmentSlot struct {
	cancel  context.CancelFunc
	pending *resumeEnrichmentWork
}

// resumeEnrichmentRegistry coalesces and serializes detached resume enrichment
// passes per profile so rapid saves cancel stale runs and never race on
// ApplicantProfile read-modify-write.
type resumeEnrichmentRegistry struct {
	mu    sync.Mutex
	slots map[string]*resumeEnrichmentSlot
}

func newResumeEnrichmentRegistry() *resumeEnrichmentRegistry {
	return &resumeEnrichmentRegistry{slots: map[string]*resumeEnrichmentSlot{}}
}

func (h *Handler) enrichmentRegistry() *resumeEnrichmentRegistry {
	if h == nil {
		return newResumeEnrichmentRegistry()
	}
	h.bgMu.Lock()
	defer h.bgMu.Unlock()
	if h.enrichment == nil {
		h.enrichment = newResumeEnrichmentRegistry()
	}
	return h.enrichment
}

func (r *resumeEnrichmentRegistry) enqueue(profileID string, work resumeEnrichmentWork, wg *sync.WaitGroup) {
	r.mu.Lock()
	if slot, exists := r.slots[profileID]; exists {
		slot.pending = &work
		cancel := slot.cancel
		r.mu.Unlock()
		if cancel != nil {
			cancel()
		}
		return
	}
	slot := &resumeEnrichmentSlot{}
	r.slots[profileID] = slot
	r.mu.Unlock()

	if wg != nil {
		wg.Add(1)
	}
	safe.GoFunc("jobs.resume_enrichment", func() {
		if wg != nil {
			defer wg.Done()
		}
		defer func() {
			if rec := recover(); rec != nil {
				slog.Error("jobs: resume enrichment panicked; recovered",
					"profile", profileID, "resume", work.resumeID, "panic", rec, "stack", string(debug.Stack()))
				r.mu.Lock()
				delete(r.slots, profileID)
				r.mu.Unlock()
			}
		}()
		cur := work
		for {
			r.runOne(profileID, slot, cur)
			r.mu.Lock()
			slot.cancel = nil
			if slot.pending != nil {
				cur = *slot.pending
				slot.pending = nil
				r.mu.Unlock()
				continue
			}
			delete(r.slots, profileID)
			r.mu.Unlock()
			return
		}
	})
}

func (r *resumeEnrichmentRegistry) runOne(profileID string, slot *resumeEnrichmentSlot, cur resumeEnrichmentWork) {
	detached, cancel := context.WithTimeout(context.WithoutCancel(cur.baseCtx), resumeEnrichmentTimeout)
	defer cancel()
	r.mu.Lock()
	if slot.pending != nil {
		r.mu.Unlock()
		return
	}
	slot.cancel = cancel
	r.mu.Unlock()
	defer func() {
		if rec := recover(); rec != nil {
			slog.Error("jobs: resume enrichment panicked; recovered",
				"profile", profileID, "resume", cur.resumeID, "panic", rec, "stack", string(debug.Stack()))
		}
	}()
	_, res, err := cur.h.EnrichFromResumeMapping(detached, profileID, cur.resumeID, cur.mapping, ResumeEnrichmentOptions{
		IncludeAnswers:     true,
		IncludePreferences: true,
		Force:              false,
	})
	if err != nil {
		if !errors.Is(err, context.Canceled) {
			slog.Warn("jobs: background resume enrichment failed", "profile", profileID, "resume", cur.resumeID, "error", err)
		}
		return
	}
	if len(res.ProfileFieldsFilled) > 0 || res.AnswersCreated > 0 || len(res.PreferencesFilled) > 0 {
		slog.Info("jobs: resume fan-out enrichment applied",
			"profile", profileID,
			"resume", cur.resumeID,
			"profile_fields", len(res.ProfileFieldsFilled),
			"answers_created", res.AnswersCreated,
			"preferences_filled", len(res.PreferencesFilled),
		)
	}
}

// EnrichFromResumeMappingDetached runs Parse-Once fan-out enrichment off the
// request path when a résumé mapping is parsed or updated. Per-profile runs are
// coalesced and serialized so newer saves supersede stale runs without racing.
func (h *Handler) EnrichFromResumeMappingDetached(ctx context.Context, profileID, resumeID string, mapping json.RawMessage) {
	if h == nil || h.repo == nil || strings.TrimSpace(profileID) == "" || len(bytes.TrimSpace(mapping)) == 0 {
		return
	}
	mappingCopy := append(json.RawMessage(nil), mapping...)
	h.enrichmentRegistry().enqueue(profileID, resumeEnrichmentWork{
		h:        h,
		baseCtx:  ctx,
		resumeID: resumeID,
		mapping:  mappingCopy,
	}, &h.backgroundTasks().wg)
}
