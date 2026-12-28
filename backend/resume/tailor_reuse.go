package resume

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"math"
	"sort"
	"strings"
)

// similarityReuseThreshold is the minimum overlap score required to auto-reuse
// a cached tailoring for the same base résumé revision at 0 AI tokens.
const similarityReuseThreshold = 0.85

type customizeCacheLister interface {
	ListRecentCustomizeAICache(ctx context.Context, resumeID, ownerID string, limit int) ([]ResumeAICacheEntry, error)
}

var _ customizeCacheLister = (*Repository)(nil)

// cachedTailorEnvelope wraps a stored customize patch with lightweight
// fingerprinting metadata inside jobs.resume_ai_cache.response (JSONB),
// requiring zero DB migrations while remaining backward-compatible with raw
// legacy patch entries.
type cachedTailorEnvelope struct {
	Version     int               `json:"_tailorCacheV"`
	ResumeHash  string            `json:"resumeHash"`
	Depth       string            `json:"depth"`
	Label       string            `json:"label,omitempty"`
	Fingerprint TailorFingerprint `json:"fingerprint"`
	Patch       json.RawMessage   `json:"patch"`
}

func wrapCachedTailorResponse(
	resumeHash, depth, label string,
	fp TailorFingerprint,
	patch json.RawMessage,
) json.RawMessage {
	if len(patch) == 0 || !json.Valid(patch) {
		return patch
	}
	encoded, err := json.Marshal(cachedTailorEnvelope{
		Version:     2,
		ResumeHash:  resumeHash,
		Depth:       depth,
		Label:       label,
		Fingerprint: fp,
		Patch:       patch,
	})
	if err != nil {
		return patch
	}
	return json.RawMessage(encoded)
}

func unwrapCachedTailorResponse(raw json.RawMessage) (patch json.RawMessage, env *cachedTailorEnvelope) {
	if len(raw) == 0 {
		return nil, nil
	}
	var candidate cachedTailorEnvelope
	if err := json.Unmarshal(raw, &candidate); err == nil && candidate.Version == 2 && len(candidate.Patch) > 0 && json.Valid(candidate.Patch) {
		return candidate.Patch, &candidate
	}
	return raw, nil
}

// resumeContentFingerprint hashes all chunk source paths and content hashes in
// canonical order so any edit to the résumé invalidates cross-job reuse and
// produces a stable provider prompt_cache_key.
func resumeContentFingerprint(chunks []ResumeChunk, fallbackMapping []byte) string {
	if len(chunks) == 0 {
		sum := sha256.Sum256(fallbackMapping)
		return hex.EncodeToString(sum[:])
	}
	parts := make([]string, 0, len(chunks))
	for _, ch := range chunks {
		hash := ch.ContentHash
		if hash == "" {
			sum := sha256.Sum256([]byte(ch.Content))
			hash = hex.EncodeToString(sum[:])
		}
		parts = append(parts, ch.SourcePath+"="+hash)
	}
	sort.Strings(parts)
	sum := sha256.Sum256([]byte(strings.Join(parts, "|")))
	return hex.EncodeToString(sum[:])
}

type similarTailorHit struct {
	Patch             json.RawMessage
	CacheKey          string
	SimilarityPercent int
	MatchedLabel      string
	Provider          string
	Model             string
}

func (h *Handler) findSimilarCachedTailor(
	ctx context.Context,
	resumeID, ownerID, resumeHash, depth string,
	fp TailorFingerprint,
) (similarTailorHit, bool) {
	lister, ok := h.repo.(customizeCacheLister)
	if !ok || resumeHash == "" {
		return similarTailorHit{}, false
	}
	entries, err := lister.ListRecentCustomizeAICache(ctx, resumeID, ownerID, 24)
	if err != nil {
		slog.WarnContext(ctx, "resume: list customize AI cache for similarity reuse", "resume_id", resumeID, "err", err)
		return similarTailorHit{}, false
	}
	var best similarTailorHit
	bestScore := 0.0
	for _, entry := range entries {
		patch, env := unwrapCachedTailorResponse(entry.Response)
		if env == nil || env.ResumeHash != resumeHash || len(patch) == 0 {
			continue
		}
		// A full tailoring satisfies both full and lean requests; a lean
		// tailoring satisfies lean requests only.
		if depth == "full" && env.Depth == "lean" {
			continue
		}
		score := ComputeTailorSimilarity(fp, env.Fingerprint)
		if score >= similarityReuseThreshold && score > bestScore {
			bestScore = score
			best = similarTailorHit{
				Patch:             patch,
				CacheKey:          entry.Key,
				SimilarityPercent: int(math.Round(score * 100)),
				MatchedLabel:      strings.TrimSpace(env.Label),
				Provider:          entry.Provider,
				Model:             entry.Model,
			}
		}
	}
	if bestScore < similarityReuseThreshold {
		return similarTailorHit{}, false
	}
	return best, true
}
