package jobs

import (
	"context"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5"

	database "github.com/LinearBits/linear-job/internal/jobdb"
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

// CancelOpenAIApplyRuns stops every open run and counts the ones that ended
// canceled. A run that may already have reached the employer is not counted: it
// is left delivering, or waits for the candidate, as when they cancel it.
func (r *Repository) CancelOpenAIApplyRuns(ctx context.Context, profileID, reason string) (int, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select id::text, channel from jobs.jobtrace_ai_apply_runs
where profile_id = $1 and status in ('queued', 'running', 'needs_user')`, pid)
	if err != nil {
		return 0, err
	}
	type openRun struct{ ID, Channel string }
	open, err := pgx.CollectRows(rows, pgx.RowToStructByPos[openRun])
	if err != nil {
		return 0, err
	}
	canceled := 0
	reason = clampLen(strings.TrimSpace(reason), 200)
	var failures []error
	for _, run := range open {
		var ended *AIApplyRun
		if run.Channel == "email" {
			ended, err = r.CancelEmailAIApplyRun(ctx, profileID, run.ID, reason)
		} else {
			ended, err = r.FinishAIApplyRun(ctx, profileID, run.ID, aiRunCanceled, reason, "", false,
				[]string{aiRunQueued, aiRunRunning, aiRunNeedsUser}, "")
		}
		if err != nil && !errors.Is(err, errEmailApplyDelivering) {
			failures = append(failures, err)
		} else if ended != nil && ended.Status == aiRunCanceled {
			canceled++
		}
	}
	return canceled, errors.Join(failures...)
}
