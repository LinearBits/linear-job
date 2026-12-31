package jobs

import (
	"context"
	"time"
)

// StrikeAIApplySite rests a site that showed a bot check or a rate limit. A
// strike within a day of the last one doubles the rest, up to the maximum, and
// ignores duplicate strikes while an active cooldown is already in force.
func (r *Repository) StrikeAIApplySite(ctx context.Context, siteKey, reason string, policy AIApplySitePolicy) (time.Time, error) {
	if siteKey == "" {
		return time.Time{}, nil
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return time.Time{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var strikes int
	err = tx.QueryRow(ctx, `
insert into jobs.jobtrace_ai_apply_site_pacing (site_key, strikes, last_strike_at)
values ($1, 1, now())
on conflict (site_key) do update set
  strikes = case
    when jobs.jobtrace_ai_apply_site_pacing.cooldown_until is not null
      and jobs.jobtrace_ai_apply_site_pacing.cooldown_until > now()
      then jobs.jobtrace_ai_apply_site_pacing.strikes
    when jobs.jobtrace_ai_apply_site_pacing.last_strike_at < now() - interval '24 hours'
      or jobs.jobtrace_ai_apply_site_pacing.last_strike_at is null
      then 1
    else least(jobs.jobtrace_ai_apply_site_pacing.strikes + 1, 20)
  end,
  last_strike_at = case
    when jobs.jobtrace_ai_apply_site_pacing.cooldown_until is not null
      and jobs.jobtrace_ai_apply_site_pacing.cooldown_until > now()
      then jobs.jobtrace_ai_apply_site_pacing.last_strike_at
    else now()
  end
returning strikes`, siteKey).Scan(&strikes)
	if err != nil {
		return time.Time{}, err
	}
	var until time.Time
	if err := tx.QueryRow(ctx, `
update jobs.jobtrace_ai_apply_site_pacing
set cooldown_until = case
      when cooldown_until is not null and cooldown_until > now() then cooldown_until
      else now() + make_interval(mins => $2)
    end,
    cooldown_reason = case
      when cooldown_until is not null and cooldown_until > now() and cooldown_reason <> '' then cooldown_reason
      else $3
    end,
    updated_at = now()
where site_key = $1
returning cooldown_until`, siteKey, cooldownMinutes(policy, strikes), clampLen(reason, 40)).Scan(&until); err != nil {
		return time.Time{}, err
	}
	return until, tx.Commit(ctx)
}

// EaseAIApplySite takes one strike off a site after a clean submission.
func (r *Repository) EaseAIApplySite(ctx context.Context, siteKey string) error {
	if siteKey == "" {
		return nil
	}
	_, err := r.db.Pool().Exec(ctx, `
update jobs.jobtrace_ai_apply_site_pacing
set strikes = strikes - 1, updated_at = now()
where site_key = $1 and strikes > 0`, siteKey)
	return err
}
