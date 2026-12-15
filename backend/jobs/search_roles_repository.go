package jobs

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const searchRoleColumns = `r.id::text, r.name, coalesce(r.resume_id::text, ''), r.is_default, r.paused, r.position,
	r.targeting, r.created_at,
	(select count(*) from linear_job.jobtrace_applications a
	  where a.profile_id = r.profile_id and (a.role_id = r.id or (r.is_default and a.role_id is null)))::int`

func scanSearchRole(row pgx.Row) (SearchRole, error) {
	var role SearchRole
	var targeting []byte
	if err := row.Scan(&role.ID, &role.Name, &role.ResumeID, &role.IsDefault, &role.Paused, &role.Position,
		&targeting, &role.CreatedAt, &role.ApplicationCount); err != nil {
		return SearchRole{}, err
	}
	if len(targeting) > 2 {
		_ = json.Unmarshal(targeting, &role.Targeting)
	}
	if !role.IsDefault {
		role.Targeting = targetingOf(withTargeting(defaultApplyPreferences(), role.Targeting))
	}
	return role, nil
}

func (r *Repository) EnsureDefaultSearchRole(ctx context.Context, profileID string) (SearchRole, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return SearchRole{}, err
	}
	if _, err := r.db.Pool().Exec(ctx, `
insert into linear_job.jobtrace_search_roles (profile_id, name, is_default, position)
values ($1, $2, true, 0)
on conflict (profile_id) where is_default do nothing`, pid, defaultSearchRole); err != nil {
		return SearchRole{}, err
	}
	return scanSearchRole(r.db.Pool().QueryRow(ctx, `select `+searchRoleColumns+`
  from linear_job.jobtrace_search_roles r where r.profile_id = $1 and r.is_default`, pid))
}

func (r *Repository) ListSearchRoles(ctx context.Context, profileID string) ([]SearchRole, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `select `+searchRoleColumns+`
  from linear_job.jobtrace_search_roles r where r.profile_id = $1
 order by r.is_default desc, r.position, r.created_at`, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SearchRole{}
	for rows.Next() {
		role, err := scanSearchRole(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, role)
	}
	return out, rows.Err()
}

func (r *Repository) GetSearchRole(ctx context.Context, profileID, roleID string) (*SearchRole, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	role, err := scanSearchRole(r.db.Pool().QueryRow(ctx, `select `+searchRoleColumns+`
  from linear_job.jobtrace_search_roles r where r.profile_id = $1 and r.id = $2::uuid`, pid, roleID))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &role, nil
}

func (r *Repository) CreateSearchRole(ctx context.Context, profileID, name, resumeID string, targeting RoleTargeting) (SearchRole, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return SearchRole{}, err
	}
	raw, err := json.Marshal(targeting)
	if err != nil {
		return SearchRole{}, err
	}
	// The handler's limit and name checks read before this write; two
	// creates at once would both pass them. A per-profile lock makes the
	// re-check and the insert one step.
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return SearchRole{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtext('jobtrace_search_roles:' || $1::text))`, pid); err != nil {
		return SearchRole{}, err
	}
	var count int
	var nameTaken bool
	if err := tx.QueryRow(ctx, `
select count(*)::int, coalesce(bool_or(lower(name) = lower($2)), false)
  from linear_job.jobtrace_search_roles where profile_id = $1`, pid, name).Scan(&count, &nameTaken); err != nil {
		return SearchRole{}, err
	}
	if count >= maxSearchRoles {
		return SearchRole{}, errSearchRoleLimit
	}
	if nameTaken {
		return SearchRole{}, errSearchRoleNameTaken
	}
	var id string
	if err := tx.QueryRow(ctx, `
insert into linear_job.jobtrace_search_roles (profile_id, name, resume_id, targeting, position)
values ($1, $2, nullif($3, '')::uuid, $4::jsonb,
        coalesce((select max(position) + 1 from linear_job.jobtrace_search_roles where profile_id = $1), 1))
returning id::text`, pid, name, resumeID, string(raw)).Scan(&id); err != nil {
		return SearchRole{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return SearchRole{}, err
	}
	role, err := r.GetSearchRole(ctx, profileID, id)
	if err != nil || role == nil {
		return SearchRole{}, errors.Join(err, errors.New("role vanished after insert"))
	}
	return *role, nil
}

func (r *Repository) UpdateSearchRole(ctx context.Context, profileID, roleID string, name, resumeID *string, paused *bool, targeting *RoleTargeting) (*SearchRole, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	if _, err := database.ParseUUID(roleID); err != nil {
		return nil, nil
	}
	var rawTargeting *string
	if targeting != nil {
		raw, err := json.Marshal(targeting)
		if err != nil {
			return nil, err
		}
		s := string(raw)
		rawTargeting = &s
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if name != nil {
		// The same per-profile lock as create, so a rename and a create (or two
		// renames) cannot both take one name.
		if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtext('jobtrace_search_roles:' || $1::text))`, pid); err != nil {
			return nil, err
		}
		var taken bool
		if err := tx.QueryRow(ctx, `
select exists (select 1 from linear_job.jobtrace_search_roles
                where profile_id = $1 and id <> $2::uuid and lower(name) = lower($3))`, pid, roleID, *name).Scan(&taken); err != nil {
			return nil, err
		}
		if taken {
			return nil, errSearchRoleNameTaken
		}
	}
	tag, err := tx.Exec(ctx, `
update linear_job.jobtrace_search_roles
   set name = coalesce($3, name),
       resume_id = case when $4::text is null then resume_id else nullif($4, '')::uuid end,
       paused = coalesce($5, paused),
       targeting = case when $6::text is null or is_default then targeting else $6::jsonb end,
       updated_at = now()
 where profile_id = $1 and id = $2::uuid`, pid, roleID, name, resumeID, paused, rawTargeting)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 0 {
		return nil, nil
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return r.GetSearchRole(ctx, profileID, roleID)
}

func (r *Repository) DeleteSearchRole(ctx context.Context, profileID, roleID string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	if _, err := database.ParseUUID(roleID); err != nil {
		return false, nil
	}
	tag, err := r.db.Pool().Exec(ctx, `
delete from linear_job.jobtrace_search_roles where profile_id = $1 and id = $2::uuid and not is_default`, pid, roleID)
	return tag.RowsAffected() == 1, err
}

func (r *Repository) SetApplicationRole(ctx context.Context, profileID, applicationID, roleID string) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_applications a
   set role_id = r.id,
       -- The role's résumé is the one that applies for its matches; a résumé
       -- the candidate already picked for this application stays.
       resume_id = coalesce(a.resume_id, r.resume_id)
  from linear_job.jobtrace_search_roles r
 where a.profile_id = $1 and a.id = $2::uuid and r.profile_id = $1 and r.id = $3::uuid and a.role_id is null`,
		pid, applicationID, roleID)
	return err
}
