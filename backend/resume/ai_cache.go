package resume

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log/slog"
	"sort"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
)

// Résumé AI operations whose provider output is cached (migration 401).
const (
	aiCacheOpPolish    = "polish"
	aiCacheOpEdit      = "edit"
	aiCacheOpRedesign  = "redesign"
	aiCacheOpCustomize = "customize"
)

// resumeAICacheKeyVersion is folded into every key, so a change to the prompt
// or the post-processing that makes old output wrong can retire it at once.
const resumeAICacheKeyVersion = "v1"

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
		slog.Warn("resume: read AI cache", "resume_id", resumeID, "err", err)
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
		slog.Warn("resume: write AI cache", "resume_id", entry.ResumeID, "operation", entry.Operation, "err", err)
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
	if raw, hit := h.cachedAIResponse(ctx, resumeID, profileID, key, fresh); hit {
		if finishErr := finish(raw); finishErr == nil {
			return true, nil
		}
	}
	start := time.Now()
	raw, err := call()
	h.recordResumeAIUsage(ctx, profileID, ai, start, err)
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
	recorder, ok := h.profiles.(aiUsageRecorder)
	if !ok {
		return
	}
	status, errMsg := "ok", ""
	if err != nil {
		status, errMsg = "error", err.Error()
	}
	_ = recorder.RecordAIUsageEvent(ctx, profile.AIUsageEvent{
		ProfileID:    profileID,
		Feature:      profile.FeatureResume,
		Provider:     ai.Provider(),
		Model:        ai.Model(),
		Status:       status,
		LatencyMs:    int(time.Since(start).Milliseconds()),
		ErrorMessage: errMsg,
	})
}

// GetResumeAICache returns an unexpired cached response owned by ownerID.
func (r *Repository) GetResumeAICache(ctx context.Context, resumeID, ownerID, cacheKey string) (json.RawMessage, bool, error) {
	if r == nil || r.db == nil {
		return nil, false, nil
	}
	rid, ok := database.ResourceUUID(resumeID)
	if !ok {
		return nil, false, nil
	}
	uid, ok := database.ResourceUUID(ownerID)
	if !ok {
		return nil, false, nil
	}
	var response []byte
	err := r.db.Pool().QueryRow(ctx, `
		/* resume-ai-cache-get */
		select response
		from linear_job.resume_ai_cache
		where resume_id = $1 and owner_profile_id = $2 and cache_key = $3 and expires_at > now()
	`, rid, uid, cacheKey).Scan(&response)
	if database.IsNoRows(err) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, fmt.Errorf("read resume AI cache: %w", err)
	}
	return json.RawMessage(response), true, nil
}

// PutResumeAICache upserts a response for 14 days. The insert only lands on a
// résumé the owner still owns, and the same statement prunes the résumé's other
// expired rows so the table stays bounded between retention sweeps.
func (r *Repository) PutResumeAICache(ctx context.Context, entry ResumeAICacheEntry) error {
	if r == nil || r.db == nil {
		return nil
	}
	rid, ok := database.ResourceUUID(entry.ResumeID)
	if !ok {
		return nil
	}
	uid, ok := database.ResourceUUID(entry.OwnerID)
	if !ok {
		return nil
	}
	_, err := r.db.Pool().Exec(ctx, `
		/* resume-ai-cache-put */
		with pruned as (
			delete from linear_job.resume_ai_cache
			where resume_id = $1 and cache_key <> $3 and expires_at <= now()
		)
		insert into linear_job.resume_ai_cache
			(resume_id, owner_profile_id, cache_key, operation, provider, model, response, created_at, expires_at)
		select res.id, res.owner_profile_id, $3, $4, $5, $6, $7::jsonb, now(), now() + interval '14 days'
		from linear_job.resumes res
		where res.id = $1 and res.owner_profile_id = $2 and res.deleted_at is null
		on conflict (resume_id, cache_key) do update set
			owner_profile_id = excluded.owner_profile_id,
			operation = excluded.operation,
			provider = excluded.provider,
			model = excluded.model,
			response = excluded.response,
			created_at = excluded.created_at,
			expires_at = excluded.expires_at
	`, rid, uid, entry.Key, entry.Operation, entry.Provider, entry.Model, string(entry.Response))
	if err != nil {
		return fmt.Errorf("write resume AI cache: %w", err)
	}
	return nil
}
