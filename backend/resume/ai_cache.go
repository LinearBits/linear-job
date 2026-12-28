package resume

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"sort"
	"strings"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
)

// Résumé AI operations whose provider output is cached (migration 401).
const (
	aiCacheOpPolish      = "polish"
	aiCacheOpEdit        = "edit"
	aiCacheOpRedesign    = "redesign"
	aiCacheOpCustomize   = "customize"
	aiCacheOpCoverLetter = "cover_letter"
)

// resumeAICacheKeyVersion is folded into every key, so a change to the prompt
// or the post-processing that makes old output wrong can retire it at once.
const resumeAICacheKeyVersion = "v2"

// ResumeAICacheEntry is one cached provider response for a résumé.
type ResumeAICacheEntry struct {
	ResumeID  string
	OwnerID   string
	Key       string
	Operation string
	Provider  string
	Model     string
	Response  json.RawMessage
}

// resumeAICacheStore is implemented by *Repository; fakes without it simply
// never hit the cache.
type resumeAICacheStore interface {
	GetResumeAICache(ctx context.Context, resumeID, ownerID, cacheKey string) (json.RawMessage, bool, error)
	PutResumeAICache(ctx context.Context, entry ResumeAICacheEntry) error
}

var _ resumeAICacheStore = (*Repository)(nil)

// resumeAICacheRequest is everything that decides what the provider is asked.
// Payload is the exact context sent (the chunk patch context, or the full
// mapping for a full-scope call), which also covers fields the chunks leave
// out, such as the current template.
type resumeAICacheRequest struct {
	Operation      string
	Provider       string
	Model          string
	Scope          string
	Section        string
	Instruction    string
	Focus          string
	TargetRole     string
	JobDescription string
	TemplateHint   string
	Chunks         []ResumeChunk
	Payload        []byte
}

// resumeAICacheKey is a sha256 over the operation, provider, model, the request
// fields, the sorted content hashes (with their source paths, so a reordered
// résumé cannot reuse an index-addressed patch) of the selected chunks, and a
// digest of the exact provider payload.
func resumeAICacheKey(req resumeAICacheRequest) string {
	hashes := make([]string, 0, len(req.Chunks))
	for _, ch := range req.Chunks {
		hash := ch.ContentHash
		if hash == "" {
			sum := sha256.Sum256([]byte(ch.Content))
			hash = hex.EncodeToString(sum[:])
		}
		hashes = append(hashes, ch.SourcePath+"="+hash)
	}
	sort.Strings(hashes)
	payload := sha256.Sum256(req.Payload)
	parts := []string{
		resumeAICacheKeyVersion,
		strings.ToLower(strings.TrimSpace(req.Operation)),
		strings.ToLower(strings.TrimSpace(req.Provider)),
		strings.TrimSpace(req.Model),
		strings.ToLower(strings.TrimSpace(req.Scope)),
		strings.ToLower(strings.TrimSpace(req.Section)),
		strings.TrimSpace(req.Instruction),
		strings.TrimSpace(req.Focus),
		strings.TrimSpace(req.TargetRole),
		strings.TrimSpace(req.JobDescription),
		strings.TrimSpace(req.TemplateHint),
		strings.Join(hashes, ","),
		hex.EncodeToString(payload[:]),
	}
	// A JSON array keeps field boundaries unambiguous whatever the text holds.
	encoded, _ := json.Marshal(parts)
	sum := sha256.Sum256(encoded)
	return hex.EncodeToString(sum[:])
}

// cachedAIResponse returns a stored provider response for key, or a miss. A
// read failure is logged and treated as a miss: the cache saves money, it never
// blocks the request.
func (h *Handler) cachedAIResponse(ctx context.Context, resumeID, ownerID, key string, fresh bool) (json.RawMessage, bool) {
	if fresh || key == "" {
		return nil, false
	}
	store, ok := h.repo.(resumeAICacheStore)
	if !ok {
		return nil, false
	}
	response, hit, err := store.GetResumeAICache(ctx, resumeID, ownerID, key)
	if err != nil {
		slog.WarnContext(ctx, "resume: read AI cache", "resume_id", resumeID, "err", err)
		return nil, false
	}
	if !hit || !json.Valid(response) {
		return nil, false
	}
	return response, true
}

// storeAIResponse records a provider response; failures are logged only.
func (h *Handler) storeAIResponse(ctx context.Context, entry ResumeAICacheEntry) {
	if entry.Key == "" || len(entry.Response) == 0 || !json.Valid(entry.Response) {
		return
	}
	store, ok := h.repo.(resumeAICacheStore)
	if !ok {
		return
	}
	if err := store.PutResumeAICache(ctx, entry); err != nil {
		slog.WarnContext(ctx, "resume: write AI cache", "resume_id", entry.ResumeID, "operation", entry.Operation, "err", err)
	}
}

// runCachedResumeAI runs one résumé AI operation through the response cache.
// finish turns provider output into the handler's result. On a hit the stored
// output is finished without a provider call or a usage event; if it no longer
// applies, the call is made as on a miss. On a miss the provider is called, the
// usage event recorded, and the raw output stored only once finish accepts it,
// so a reply the handler could not use is never served again. The usage event
// reflects the provider call alone: a billed reply the handler then rejects is
// still an "ok" call.
func (h *Handler) runCachedResumeAI(
	ctx context.Context,
	profileID, resumeID string,
	ai *resumeopenai.Client,
	operation, key string,
	fresh bool,
	call func() (json.RawMessage, error),
	finish func(json.RawMessage) error,
) (cached bool, err error) {
	return h.runCachedResumeAIWithUsage(ctx, profileID, resumeID, ai, operation, key, fresh,
		func() (json.RawMessage, int, int, error) {
			raw, callErr := call()
			return raw, 0, 0, callErr
		}, finish)
}

// runCachedResumeAIWithUsage matches runCachedResumeAI while recording the
// provider's real prompt/completion tokens in the single usage event alongside
// the actual call latency.
func (h *Handler) runCachedResumeAIWithUsage(
	ctx context.Context,
	profileID, resumeID string,
	ai *resumeopenai.Client,
	operation, key string,
	fresh bool,
	call func() (json.RawMessage, int, int, error),
	finish func(json.RawMessage) error,
) (cached bool, err error) {
	if raw, hit := h.cachedAIResponse(ctx, resumeID, profileID, key, fresh); hit {
		if finishErr := finish(raw); finishErr == nil {
			return true, nil
		}
	}
	start := time.Now()
	raw, promptTokens, completionTokens, err := call()
	h.recordResumeAIUsageTokens(ctx, profileID, ai, start, promptTokens, completionTokens, err)
	if err != nil {
		return false, err
	}
	if err := finish(raw); err != nil {
		return false, err
	}
	h.storeAIResponse(ctx, ResumeAICacheEntry{
		ResumeID: resumeID, OwnerID: profileID, Key: key, Operation: operation,
		Provider: ai.Provider(), Model: ai.Model(), Response: raw,
	})
	return false, nil
}

// recordResumeAIUsage writes the metadata-only usage event for one provider call.
func (h *Handler) recordResumeAIUsage(ctx context.Context, profileID string, ai *resumeopenai.Client, start time.Time, err error) {
	h.recordResumeAIUsageTokens(ctx, profileID, ai, start, 0, 0, err)
}

// recordResumeAIUsageTokens writes a usage event including reported token counts.
func (h *Handler) recordResumeAIUsageTokens(
	ctx context.Context,
	profileID string,
	ai *resumeopenai.Client,
	start time.Time,
	promptTokens, completionTokens int,
	err error,
) {
	recorder, ok := h.profiles.(aiUsageRecorder)
	if !ok || ai == nil {
		return
	}
	status, errMsg := "ok", ""
	if err != nil {
		status, errMsg = "error", err.Error()
	}
	// A call that ran out of time has a finished context, and still counts.
	recordErr := recorder.RecordAIUsageEvent(context.WithoutCancel(ctx), profile.AIUsageEvent{
		ProfileID:        profileID,
		Feature:          profile.FeatureResume,
		Provider:         ai.Provider(),
		Model:            ai.Model(),
		Status:           status,
		PromptTokens:     promptTokens,
		CompletionTokens: completionTokens,
		LatencyMs:        int(time.Since(start).Milliseconds()),
		ErrorMessage:     errMsg,
	})
	if recordErr != nil {
		slog.WarnContext(ctx, "resume: AI usage event was not recorded", "profile", profileID, "error", recordErr)
	}
}
