package resume

import (
	"context"
	"encoding/json"
	"fmt"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// ListRecentCustomizeAICache returns the most recent unexpired cached
// customize responses for a résumé owned by ownerID, newest first, so
// high-similarity tailoring requests on the same résumé can auto-reuse a prior
// patch at 0 AI tokens without adding any database schema migration.
func (r *Repository) ListRecentCustomizeAICache(
	ctx context.Context,
	resumeID, ownerID string,
	limit int,
) ([]ResumeAICacheEntry, error) {
	if r == nil || r.db == nil {
		return nil, nil
	}
	rid, ok := database.ResourceUUID(resumeID)
	if !ok {
		return nil, nil
	}
	uid, ok := database.ResourceUUID(ownerID)
	if !ok {
		return nil, nil
	}
	if limit <= 0 || limit > 48 {
		limit = 24
	}
	rows, err := r.db.Pool().Query(ctx, `
		/* resume-ai-cache-list-customize */
		select cache_key, operation, provider, model, response
		from linear_job.resume_ai_cache
		where resume_id = $1
		  and owner_profile_id = $2
		  and operation = 'customize'
		  and expires_at > now()
		order by created_at desc
		limit $3
	`, rid, uid, limit)
	if err != nil {
		return nil, fmt.Errorf("list resume customize AI cache: %w", err)
	}
	defer rows.Close()

	out := make([]ResumeAICacheEntry, 0, limit)
	for rows.Next() {
		var entry ResumeAICacheEntry
		var raw []byte
		entry.ResumeID = resumeID
		entry.OwnerID = ownerID
		if scanErr := rows.Scan(&entry.Key, &entry.Operation, &entry.Provider, &entry.Model, &raw); scanErr != nil {
			return nil, fmt.Errorf("scan resume customize AI cache: %w", scanErr)
		}
		if json.Valid(raw) {
			entry.Response = json.RawMessage(raw)
			out = append(out, entry)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate resume customize AI cache: %w", err)
	}
	return out, nil
}
