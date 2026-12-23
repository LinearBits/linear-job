package jobs

import "context"

// ListProfilesMissingApplyIdentity reserves the least recently tried members
// who still need an apply inbox or site username.
func (r *Repository) ListProfilesMissingApplyIdentity(ctx context.Context, limit int) ([]applyIdentityCandidate, error) {
	rows, err := r.db.Pool().Query(ctx, `
with candidates as (
select p.id, coalesce(p.display_name, '') as display_name
from public.profiles p
left join linear_job.jobtrace_applicant_profile a on a.profile_id = p.id
left join linear_job.jobtrace_ai_apply_settings s on s.profile_id = p.id
left join linear_job.jobtrace_apply_identity_attempts r on r.profile_id = p.id
where coalesce(p.email, '') <> ''
  and (coalesce(a.apply_inbox_address, '') = '' or a.apply_inbox_enabled is not true or s.site_username is null or a.apply_inbox_local_part ~ '^u_[0-9a-f]{32}$' or lower(a.apply_inbox_address) like '%@apply.%')
order by r.attempted_at asc nulls first, p.created_at, p.id
limit $1
for update of p skip locked
), attempts as (
  insert into linear_job.jobtrace_apply_identity_attempts (profile_id, attempted_at)
  select id, now() from candidates
  on conflict (profile_id) do update set attempted_at = excluded.attempted_at
  returning profile_id
)
select c.id::text, c.display_name from candidates c join attempts r on r.profile_id = c.id`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []applyIdentityCandidate
	for rows.Next() {
		var c applyIdentityCandidate
		if err := rows.Scan(&c.ProfileID, &c.DisplayName); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}
