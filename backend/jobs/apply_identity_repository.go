package jobs

import (
	"context"
	"errors"
	"sort"
	"strings"
	"time"
)

// ListProfilesMissingApplyIdentity reserves the least recently tried members
// who still need an apply inbox or site username.
func (r *Repository) ListProfilesMissingApplyIdentity(ctx context.Context, limit int) ([]applyIdentityCandidate, error) {
	if r.profileLookup == nil {
		return nil, errors.New("profile lookup is required")
	}
	if limit <= 0 {
		return nil, nil
	}
	type pending struct {
		profileID   string
		displayName string
		createdAt   time.Time
		attemptedAt *time.Time
	}
	var candidates []pending
	const pageSize = 200
	afterID := ""
	for {
		page, err := r.profileLookup.ListProfileSummariesWithEmail(ctx, afterID, pageSize)
		if err != nil {
			return nil, err
		}
		if len(page) == 0 {
			break
		}
		ids := make([]string, len(page))
		byID := make(map[string]pending, len(page))
		for i, p := range page {
			ids[i] = p.ID
			byID[p.ID] = pending{
				profileID:   p.ID,
				displayName: p.DisplayName,
				createdAt:   p.CreatedAt,
			}
			afterID = p.ID
		}
		rows, err := r.db.Pool().Query(ctx, `
select id::text, attempted_at
from (
  select unnest($1::uuid[]) as id
) p
left join linear_job.jobtrace_applicant_profile a on a.profile_id = p.id
left join linear_job.jobtrace_ai_apply_settings s on s.profile_id = p.id
left join linear_job.jobtrace_apply_identity_attempts r on r.profile_id = p.id
where (
  coalesce(a.apply_inbox_address, '') = ''
  or a.apply_inbox_enabled is not true
  or s.site_username is null
  or a.apply_inbox_local_part ~ '^u_[0-9a-f]{32}$'
  or lower(a.apply_inbox_address) like '%@apply.%'
)`, ids)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var id string
			var attemptedAt *time.Time
			if err := rows.Scan(&id, &attemptedAt); err != nil {
				rows.Close()
				return nil, err
			}
			if item, ok := byID[id]; ok {
				item.attemptedAt = attemptedAt
				candidates = append(candidates, item)
			}
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return nil, err
		}
		if len(page) < pageSize {
			break
		}
	}
	if len(candidates) == 0 {
		return nil, nil
	}
	sort.Slice(candidates, func(i, j int) bool {
		ai, aj := candidates[i].attemptedAt, candidates[j].attemptedAt
		if (ai == nil) != (aj == nil) {
			return ai == nil
		}
		if ai != nil && aj != nil && !ai.Equal(*aj) {
			return ai.Before(*aj)
		}
		if !candidates[i].createdAt.Equal(candidates[j].createdAt) {
			return candidates[i].createdAt.Before(candidates[j].createdAt)
		}
		return strings.Compare(candidates[i].profileID, candidates[j].profileID) < 0
	})
	if len(candidates) > limit {
		candidates = candidates[:limit]
	}
	selectedIDs := make([]string, len(candidates))
	for i, c := range candidates {
		selectedIDs[i] = c.profileID
	}
	if _, err := r.db.Pool().Exec(ctx, `
insert into linear_job.jobtrace_apply_identity_attempts (profile_id, attempted_at)
select unnest($1::uuid[]), now()
on conflict (profile_id) do update set attempted_at = excluded.attempted_at`, selectedIDs); err != nil {
		return nil, err
	}
	out := make([]applyIdentityCandidate, len(candidates))
	for i, c := range candidates {
		out[i] = applyIdentityCandidate{ProfileID: c.profileID, DisplayName: c.displayName}
	}
	return out, nil
}
