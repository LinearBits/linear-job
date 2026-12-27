package jobs

import (
	"context"
	"errors"
	"strings"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5"
)

func (r *Repository) GetAIApplyCredentials(ctx context.Context, profileID string) (AIApplyCredentialsRecord, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return AIApplyCredentialsRecord{}, err
	}
	var out AIApplyCredentialsRecord
	err = r.db.Pool().QueryRow(ctx, `
select coalesce(site_username, ''), site_password_enc, site_password_set_at
from jobs.jobtrace_ai_apply_settings
where profile_id = $1`, pid).Scan(&out.Username, &out.PasswordEnc, &out.PasswordSetAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return AIApplyCredentialsRecord{}, nil
	}
	return out, err
}

func (r *Repository) UpsertAIApplyCredentials(ctx context.Context, profileID string, username *string, passwordEnc []byte, clearPassword bool) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	var uname any
	if username != nil {
		uname = *username
	}
	var pwEnc any
	if !clearPassword && len(passwordEnc) > 0 {
		pwEnc = passwordEnc
	}
	_, err = r.db.Pool().Exec(ctx, `
insert into jobs.jobtrace_ai_apply_settings (profile_id, site_username, site_password_enc, site_password_set_at)
values ($1, $2::text, $3::bytea, case when $3::bytea is not null then now() else null end)
on conflict (profile_id) do update set
  site_username = coalesce($2::text, jobs.jobtrace_ai_apply_settings.site_username),
  site_password_enc = case
    when $4::boolean then null
    when $3::bytea is not null then $3::bytea
    else jobs.jobtrace_ai_apply_settings.site_password_enc
  end,
  site_password_set_at = case
    when $4::boolean then null
    when $3::bytea is not null then now()
    else jobs.jobtrace_ai_apply_settings.site_password_set_at
  end,
  updated_at = now()`, pid, uname, pwEnc, clearPassword)
	return err
}

func (r *Repository) CancelOpenAIApplyRuns(ctx context.Context, profileID, reason string) (int, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, err
	}
	tag, err := r.db.Pool().Exec(ctx, `
update jobs.jobtrace_ai_apply_runs
set status = 'canceled',
    reason = $2,
    lease_expires_at = null,
    finished_at = now(),
    updated_at = now()
where profile_id = $1
  and status in ('queued', 'running', 'needs_user')`, pid, clampLen(strings.TrimSpace(reason), 200))
	if err != nil {
		return 0, err
	}
	return int(tag.RowsAffected()), nil
}
