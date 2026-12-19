package resume

import (
	"context"
	"encoding/json"
	"fmt"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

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
