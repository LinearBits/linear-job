package jobs

import (
	"context"
	"errors"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

// aiApplyClaimCandidates is how many queued runs one paced claim considers:
// enough to step past a few held employers without scanning a long queue.
const aiApplyClaimCandidates = 30

// LoadAIApplyPacing reads the platform limits, filling gaps with defaults.
func (r *Repository) LoadAIApplyPacing(ctx context.Context) (AIApplyPacingConfig, error) {
	cfg := defaultAIApplyPacing()
	rows, err := r.db.Pool().Query(ctx, `
select mode, daily_max, hourly_max, per_site_daily_max, min_gap_seconds, queue_max
from linear_job.jobtrace_ai_apply_limits`)
	if err != nil {
		return cfg, err
	}
	defer rows.Close()
	for rows.Next() {
		var l AIApplyModeLimits
		if err := rows.Scan(&l.Mode, &l.DailyMax, &l.HourlyMax, &l.PerSiteDailyMax, &l.MinGapSeconds, &l.QueueMax); err != nil {
			return cfg, err
		}
		cfg.Modes[l.Mode] = l
	}
	if err := rows.Err(); err != nil {
		return cfg, err
	}
	err = r.db.Pool().QueryRow(ctx, `
select site_min_gap_seconds, site_max_running, provider_max_running, captcha_cooldown_mins, max_cooldown_mins
from linear_job.jobtrace_ai_apply_site_policy where id`).
		Scan(&cfg.Site.SiteMinGapSeconds, &cfg.Site.SiteMaxRunning, &cfg.Site.ProviderMaxRunning,
			&cfg.Site.CaptchaCooldownMins, &cfg.Site.MaxCooldownMins)
	if errors.Is(err, pgx.ErrNoRows) {
		err = nil
	}
	return cfg, err
}

// SaveAIApplyPacing replaces the platform limits in one transaction.
func (r *Repository) SaveAIApplyPacing(ctx context.Context, cfg AIApplyPacingConfig) error {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	for _, mode := range aiApplyModes {
		l, ok := cfg.Modes[mode]
		if !ok {
			continue
		}
		if _, err := tx.Exec(ctx, `
insert into linear_job.jobtrace_ai_apply_limits
  (mode, daily_max, hourly_max, per_site_daily_max, min_gap_seconds, queue_max)
values ($1, $2, $3, $4, $5, $6)
on conflict (mode) do update set
  daily_max = excluded.daily_max, hourly_max = excluded.hourly_max,
  per_site_daily_max = excluded.per_site_daily_max, min_gap_seconds = excluded.min_gap_seconds,
  queue_max = excluded.queue_max, updated_at = now()`,
			mode, l.DailyMax, l.HourlyMax, l.PerSiteDailyMax, l.MinGapSeconds, l.QueueMax); err != nil {
			return err
		}
	}
	s := cfg.Site
	if _, err := tx.Exec(ctx, `
insert into linear_job.jobtrace_ai_apply_site_policy
  (id, site_min_gap_seconds, site_max_running, provider_max_running, captcha_cooldown_mins, max_cooldown_mins)
values (true, $1, $2, $3, $4, $5)
on conflict (id) do update set
  site_min_gap_seconds = excluded.site_min_gap_seconds, site_max_running = excluded.site_max_running,
  provider_max_running = excluded.provider_max_running, captcha_cooldown_mins = excluded.captcha_cooldown_mins,
  max_cooldown_mins = excluded.max_cooldown_mins, updated_at = now()`,
		s.SiteMinGapSeconds, s.SiteMaxRunning, s.ProviderMaxRunning, s.CaptchaCooldownMins, s.MaxCooldownMins); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// AIApplySiteCooldown is one employer site resting after pushing back.
type AIApplySiteCooldown struct {
	SiteKey  string    `json:"siteKey"`
	Until    time.Time `json:"until"`
	Reason   string    `json:"reason"`
	Strikes  int       `json:"strikes"`
	LastSeen time.Time `json:"lastStrikeAt"`
}

// ListAIApplySiteCooldowns lists sites resting now, longest rest first.
func (r *Repository) ListAIApplySiteCooldowns(ctx context.Context, limit int) ([]AIApplySiteCooldown, error) {
	rows, err := r.db.Pool().Query(ctx, `
select site_key, cooldown_until, cooldown_reason, strikes, coalesce(last_strike_at, updated_at)
from linear_job.jobtrace_ai_apply_site_pacing
where cooldown_until > now()
order by cooldown_until desc
limit $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []AIApplySiteCooldown{}
	for rows.Next() {
		var c AIApplySiteCooldown
		if err := rows.Scan(&c.SiteKey, &c.Until, &c.Reason, &c.Strikes, &c.LastSeen); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// ClearAIApplySiteCooldown lifts a site's rest and forgets its strikes.
func (r *Repository) ClearAIApplySiteCooldown(ctx context.Context, siteKey string) (bool, error) {
	tag, err := r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_ai_apply_site_pacing
set cooldown_until = null, cooldown_reason = '', strikes = 0, updated_at = now()
where site_key = $1`, siteKey)
	return tag.RowsAffected() > 0, err
}

// StrikeAIApplySite rests a site that showed a bot check or a rate limit. A
// strike within a day of the last one doubles the rest, up to the maximum.
// It returns when the site may be visited again.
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
insert into linear_job.jobtrace_ai_apply_site_pacing (site_key, strikes, last_strike_at)
values ($1, 1, now())
on conflict (site_key) do update set
  strikes = case when linear_job.jobtrace_ai_apply_site_pacing.last_strike_at < now() - interval '24 hours'
                   or linear_job.jobtrace_ai_apply_site_pacing.last_strike_at is null then 1
                 else least(linear_job.jobtrace_ai_apply_site_pacing.strikes + 1, 20) end,
  last_strike_at = now()
returning strikes`, siteKey).Scan(&strikes)
	if err != nil {
		return time.Time{}, err
	}
	var until time.Time
	if err := tx.QueryRow(ctx, `
update linear_job.jobtrace_ai_apply_site_pacing
set cooldown_until = greatest(coalesce(cooldown_until, now()), now() + make_interval(mins => $2)),
    cooldown_reason = $3, updated_at = now()
where site_key = $1
returning cooldown_until`, siteKey, cooldownMinutes(policy, strikes), clampLen(reason, 40)).Scan(&until); err != nil {
		return time.Time{}, err
	}
	return until, tx.Commit(ctx)
}

// aiApplyBlockedRetries is how many times a run that met a rate-limit or
// block page goes back to the queue before it fails.
const aiApplyBlockedRetries = 3

// RequeueBlockedAIApplyRun returns a leased run that met a rate-limit or block
// page to the queue until the site's rest ends. The visit still counts as an
// attempt; nil when the lease moved on, the run used its retries, or it may
// already have submitted (aiApplyPossibleSubmitSQL).
func (r *Repository) RequeueBlockedAIApplyRun(ctx context.Context, profileID, runID, runnerID string, hold AIApplyHold) (*AIApplyRun, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	tag, err := r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_ai_apply_runs r
set status = 'queued', runner_id = '', lease_expires_at = null, reason = '',
    hold_reason = $3, hold_until = $4, queued_at = now(), updated_at = now()
where r.profile_id = $1 and r.id = $2::uuid and r.status = 'running'
  and r.runner_id = $5 and r.lease_expires_at > now() and r.attempts < $6 and not `+aiApplyPossibleSubmitSQL,
		pid, runID, hold.Reason, hold.Until, clampLen(runnerID, 100), aiApplyBlockedRetries)
	if err != nil || tag.RowsAffected() == 0 {
		return nil, err
	}
	return r.GetAIApplyRun(ctx, profileID, runID)
}

// EaseAIApplySite takes one strike off a site after a clean submission.
func (r *Repository) EaseAIApplySite(ctx context.Context, siteKey string) error {
	if siteKey == "" {
		return nil
	}
	_, err := r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_ai_apply_site_pacing
set strikes = strikes - 1, updated_at = now()
where site_key = $1 and strikes > 0`, siteKey)
	return err
}

// AIApplyUsageSummary reads the candidate's starts over the last 24 hours.
func (r *Repository) AIApplyUsageSummary(ctx context.Context, profileID string) (aiApplyUsage, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return newAIApplyUsage(), err
	}
	return loadAIApplyUsage(ctx, r.db.Pool(), pid)
}

type queryer interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

func loadAIApplyUsage(ctx context.Context, q queryer, pid pgtype.UUID) (aiApplyUsage, error) {
	usage := newAIApplyUsage()
	var now time.Time
	rows, err := q.Query(ctx, `
select origin, created_at, now() from linear_job.jobtrace_ai_apply_starts
where profile_id = $1 and created_at >= now() - interval '24 hours'`, pid)
	if err != nil {
		return usage, err
	}
	defer rows.Close()
	for rows.Next() {
		var origin string
		var at time.Time
		if err := rows.Scan(&origin, &at, &now); err != nil {
			return usage, err
		}
		usage.add(origin, at, now)
	}
	return usage, rows.Err()
}

type aiApplyCandidate struct {
	id, origin, siteKey, provider string
}

// ClaimPacedAIApplyRun releases expired leases, then leases the oldest queued
// run that pacing allows to start now. Claims for one candidate are serialized
// so at most maxRunning runs (their unspent credits) are running at once;
// errAIApplyNoHeadroom when that many already are. With nil pacing it simply
// takes the oldest queued run. When nothing may start, the returned hold names
// the soonest reason to look again, and each considered run records its hold.
func (r *Repository) ClaimPacedAIApplyRun(ctx context.Context, profileID, runnerID string, lease time.Duration, maxRunning int, pacing *aiApplyClaimPacing) (*AIApplyRun, *AIApplyHold, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, nil, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtextextended('jobs-ai-apply-claim:' || $1::text, 0))`, pid); err != nil {
		return nil, nil, err
	}
	if _, err := tx.Exec(ctx, releaseExpiredRunsSQL, pid); err != nil {
		return nil, nil, err
	}
	var running int
	if err := tx.QueryRow(ctx, `
select count(*) from linear_job.jobtrace_ai_apply_runs where profile_id = $1 and status = 'running'`, pid).Scan(&running); err != nil {
		return nil, nil, err
	}
	if running >= maxRunning {
		return nil, nil, errAIApplyNoHeadroom
	}
	limit := 1
	if pacing != nil {
		limit = aiApplyClaimCandidates
	}
	rows, err := tx.Query(ctx, `
select id::text, origin, site_key, ats_provider from linear_job.jobtrace_ai_apply_runs
where profile_id = $1 and status = 'queued' and channel = 'browser'
order by queued_at
for update skip locked
limit $2`, pid, limit)
	if err != nil {
		return nil, nil, err
	}
	candidates := []aiApplyCandidate{}
	for rows.Next() {
		var c aiApplyCandidate
		if err := rows.Scan(&c.id, &c.origin, &c.siteKey, &c.provider); err != nil {
			rows.Close()
			return nil, nil, err
		}
		candidates = append(candidates, c)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	if len(candidates) == 0 {
		return nil, nil, tx.Commit(ctx)
	}

	chosen := ""
	chosenSite, chosenOrigin := "", ""
	holds := map[string]AIApplyHold{}
	var soonest *AIApplyHold
	if pacing == nil {
		chosen, chosenSite, chosenOrigin = candidates[0].id, candidates[0].siteKey, candidates[0].origin
	} else {
		var now time.Time
		if err := tx.QueryRow(ctx, `select now()`).Scan(&now); err != nil {
			return nil, nil, err
		}
		usage, err := loadAIApplyUsage(ctx, tx, pid)
		if err != nil {
			return nil, nil, err
		}
		siteHolds := map[string]*AIApplyHold{}
		for _, c := range candidates {
			hold, err := r.candidateHold(ctx, tx, pid, c, pacing, usage, now, siteHolds)
			if err != nil {
				return nil, nil, err
			}
			if hold != nil {
				holds[c.id] = *hold
				if soonest == nil || hold.Until.Before(soonest.Until) {
					h := *hold
					soonest = &h
				}
				continue
			}
			chosen, chosenSite, chosenOrigin = c.id, c.siteKey, c.origin
			break
		}
		if err := recordAIApplyHolds(ctx, tx, holds); err != nil {
			return nil, nil, err
		}
	}
	if chosen == "" {
		return nil, soonest, tx.Commit(ctx)
	}
	if _, err := tx.Exec(ctx, `
update linear_job.jobtrace_ai_apply_runs r
set status = 'running', attempts = r.attempts + 1, total_attempts = r.total_attempts + 1,
    runner_id = $2,
    lease_expires_at = now() + make_interval(secs => $3), started_at = coalesce(r.started_at, now()),
    reason = '', hold_reason = '', hold_until = null, updated_at = now()
where r.id = $1`, chosen, clampLen(runnerID, 100), lease.Seconds()); err != nil {
		return nil, nil, err
	}
	if _, err := tx.Exec(ctx, `
insert into linear_job.jobtrace_ai_apply_starts (profile_id, origin, site_key) values ($1, $2, $3)`,
		pid, chosenOrigin, chosenSite); err != nil {
		return nil, nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, nil, err
	}
	run, err := r.GetAIApplyRun(ctx, profileID, chosen)
	return run, nil, err
}

// candidateHold checks one queued run against every pacing level and, when
// it may start, reserves the employer site's next slot inside tx.
func (r *Repository) candidateHold(ctx context.Context, tx pgx.Tx, pid pgtype.UUID, c aiApplyCandidate, pacing *aiApplyClaimPacing, usage aiApplyUsage, now time.Time, siteHolds map[string]*AIApplyHold) (*AIApplyHold, error) {
	l := pacing.Config.limitsFor(c.origin)
	if hold := usage.profileHold(l, c.origin, pacing.PersonalDaily, now); hold != nil {
		return hold, nil
	}
	if c.siteKey == "" {
		return nil, nil
	}
	if hold, seen := siteHolds[c.siteKey]; seen {
		return hold, nil
	}
	hold, err := siteHold(ctx, tx, pid, c, l, pacing.Config.Site, now, true)
	if err != nil {
		return nil, err
	}
	siteHolds[c.siteKey] = hold
	return hold, nil
}

// siteHold checks the per-employer limits and reserves the site's next start.
// countRunning adds the open-run caps, which only browser runs have.
func siteHold(ctx context.Context, tx pgx.Tx, pid pgtype.UUID, c aiApplyCandidate, l AIApplyModeLimits, site AIApplySitePolicy, now time.Time, countRunning bool) (*AIApplyHold, error) {
	var siteToday int
	var oldest *time.Time
	if err := tx.QueryRow(ctx, `
select count(*), min(created_at) from linear_job.jobtrace_ai_apply_starts
where profile_id = $1 and site_key = $2 and created_at >= now() - interval '24 hours'`, pid, c.siteKey).Scan(&siteToday, &oldest); err != nil {
		return nil, err
	}
	if siteToday >= l.PerSiteDailyMax && oldest != nil {
		return &AIApplyHold{aiHoldSiteDaily, oldest.Add(24 * time.Hour)}, nil
	}
	if countRunning {
		if hold, err := runningHold(ctx, tx, c, site, now); hold != nil || err != nil {
			return hold, err
		}
	}
	return reserveSiteStart(ctx, tx, c.siteKey, site)
}

func runningHold(ctx context.Context, tx pgx.Tx, c aiApplyCandidate, site AIApplySitePolicy, now time.Time) (*AIApplyHold, error) {
	locks := []struct{ key, reason string }{}
	if c.provider != "" && c.provider != "generic" {
		locks = append(locks, struct{ key, reason string }{"jobs-ai-apply-provider:" + c.provider, aiHoldProviderBusy})
	}
	locks = append(locks, struct{ key, reason string }{"jobs-ai-apply-site:" + c.siteKey, aiHoldSiteBusy})
	// Try locks avoid deadlocks when a claim checks multiple held employers.
	for _, lock := range locks {
		var acquired bool
		if err := tx.QueryRow(ctx, `select pg_try_advisory_xact_lock(hashtextextended($1, 0))`, lock.key).Scan(&acquired); err != nil {
			return nil, err
		}
		if !acquired {
			// Another claim is counting the same caps right now; it settles in
			// milliseconds, so look again soon rather than holding for minutes.
			return &AIApplyHold{lock.reason, now.Add(aiApplyLockRetry)}, nil
		}
	}
	var siteRunning int
	if err := tx.QueryRow(ctx, aiApplySiteRunningCountSQL, c.siteKey).Scan(&siteRunning); err != nil {
		return nil, err
	}
	if siteRunning >= site.SiteMaxRunning {
		return &AIApplyHold{aiHoldSiteBusy, now.Add(aiApplyBusyRetry)}, nil
	}
	if c.provider != "" && c.provider != "generic" {
		var providerRunning int
		if err := tx.QueryRow(ctx, aiApplyProviderRunningCountSQL, c.provider).Scan(&providerRunning); err != nil {
			return nil, err
		}
		if providerRunning >= site.ProviderMaxRunning {
			return &AIApplyHold{aiHoldProviderBusy, now.Add(aiApplyBusyRetry)}, nil
		}
	}
	return nil, nil
}

// reserveSiteStart takes the site's next start slot. Only a site that is due
// is locked (FOR UPDATE SKIP LOCKED), so a claim never waits on, or holds,
// the pacing rows of employers it cannot use: two customers' claims cannot
// deadlock and a busy employer never stalls claims elsewhere.
func reserveSiteStart(ctx context.Context, tx pgx.Tx, siteKey string, site AIApplySitePolicy) (*AIApplyHold, error) {
	var next, now time.Time
	var cooldown *time.Time
	err := tx.QueryRow(ctx, `
select next_start_at, cooldown_until, now() from linear_job.jobtrace_ai_apply_site_pacing where site_key = $1`, siteKey).
		Scan(&next, &cooldown, &now)
	if errors.Is(err, pgx.ErrNoRows) {
		// First visit: a concurrent first visit makes this a no-op, and the
		// locked read below decides.
		if _, err := tx.Exec(ctx, `
insert into linear_job.jobtrace_ai_apply_site_pacing (site_key, next_start_at)
values ($1, now()) on conflict (site_key) do nothing`, siteKey); err != nil {
			return nil, err
		}
	} else if err != nil {
		return nil, err
	} else if hold := sitePacingHold(next, cooldown, now); hold != nil {
		return hold, nil
	}
	err = tx.QueryRow(ctx, `
select next_start_at, cooldown_until, now() from linear_job.jobtrace_ai_apply_site_pacing
where site_key = $1 for update skip locked`, siteKey).Scan(&next, &cooldown, &now)
	if errors.Is(err, pgx.ErrNoRows) {
		// Another claim is starting there right now.
		return &AIApplyHold{aiHoldSitePacing, time.Now().Add(time.Duration(max(site.SiteMinGapSeconds, 5)) * time.Second)}, nil
	}
	if err != nil {
		return nil, err
	}
	if hold := sitePacingHold(next, cooldown, now); hold != nil {
		return hold, nil
	}
	_, err = tx.Exec(ctx, `
update linear_job.jobtrace_ai_apply_site_pacing
set next_start_at = now() + make_interval(secs => $2), updated_at = now()
where site_key = $1`, siteKey, site.SiteMinGapSeconds)
	return nil, err
}

func sitePacingHold(next time.Time, cooldown *time.Time, now time.Time) *AIApplyHold {
	if cooldown != nil && cooldown.After(now) {
		return &AIApplyHold{aiHoldSiteCooldown, *cooldown}
	}
	if next.After(now) {
		return &AIApplyHold{aiHoldSitePacing, next}
	}
	return nil
}

// recordAIApplyHolds stores why each considered run is waiting.
func recordAIApplyHolds(ctx context.Context, tx pgx.Tx, holds map[string]AIApplyHold) error {
	if len(holds) == 0 {
		return nil
	}
	ids := make([]string, 0, len(holds))
	reasons := make([]string, 0, len(holds))
	untils := make([]time.Time, 0, len(holds))
	for id, h := range holds {
		ids = append(ids, id)
		reasons = append(reasons, h.Reason)
		untils = append(untils, h.Until)
	}
	_, err := tx.Exec(ctx, `
update linear_job.jobtrace_ai_apply_runs r
set hold_reason = h.reason, hold_until = h.until, updated_at = now()
from unnest($1::uuid[], $2::text[], $3::timestamptz[]) as h(id, reason, until)
where r.id = h.id and r.status = 'queued'
  and (r.hold_reason is distinct from h.reason or r.hold_until is distinct from h.until)`, ids, reasons, untils)
	return err
}

// TakeAIApplySlot checks every pacing level for one send that happens now
// (an email application) and records the start, or returns the hold. Email
// has no open-run caps: the message is sent at once.
func (r *Repository) TakeAIApplySlot(ctx context.Context, profileID, origin, siteKey string, pacing *aiApplyClaimPacing) (*AIApplyHold, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtextextended('jobs-ai-apply-claim:' || $1::text, 0))`, pid); err != nil {
		return nil, err
	}
	var now time.Time
	if err := tx.QueryRow(ctx, `select now()`).Scan(&now); err != nil {
		return nil, err
	}
	usage, err := loadAIApplyUsage(ctx, tx, pid)
	if err != nil {
		return nil, err
	}
	l := pacing.Config.limitsFor(origin)
	if hold := usage.profileHold(l, origin, pacing.PersonalDaily, now); hold != nil {
		return hold, nil
	}
	if siteKey != "" {
		hold, err := siteHold(ctx, tx, pid, aiApplyCandidate{origin: origin, siteKey: siteKey, provider: "email"}, l, pacing.Config.Site, now, false)
		if err != nil || hold != nil {
			return hold, err
		}
	}
	if _, err := tx.Exec(ctx, `
insert into linear_job.jobtrace_ai_apply_starts (profile_id, origin, site_key) values ($1, $2, $3)`, pid, origin, siteKey); err != nil {
		return nil, err
	}
	return nil, tx.Commit(ctx)
}

// ReleaseAIApplyStart gives back the newest start at a site, for a send that
// was refused before anything left (an incomplete kit, no credits).
func (r *Repository) ReleaseAIApplyStart(ctx context.Context, profileID, siteKey string) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
delete from linear_job.jobtrace_ai_apply_starts
 where id = (select id from linear_job.jobtrace_ai_apply_starts
              where profile_id = $1 and site_key = $2 and created_at >= now() - interval '10 minutes'
              order by created_at desc, id desc limit 1)`, pid, siteKey)
	return err
}

// SetAIApplyRunHold records why a queued run waits; a run the email pacer
// had leased returns to the queue.
func (r *Repository) SetAIApplyRunHold(ctx context.Context, profileID, runID string, hold AIApplyHold) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_ai_apply_runs
set status = 'queued', runner_id = '', lease_expires_at = null,
    attempts = case when status = 'running' then greatest(attempts - 1, 0) else attempts end,
    total_attempts = case when status = 'running' then greatest(total_attempts - 1, 0) else total_attempts end,
    hold_reason = $3, hold_until = $4, updated_at = now()
where profile_id = $1 and id = $2::uuid
  and (status = 'queued' or (status = 'running' and runner_id = $5))`, pid, runID, hold.Reason, hold.Until, aiApplyEmailPacer)
	return err
}

// aiApplyEmailPacer is the runner id the email pacer leases deferred email
// runs under.
const aiApplyEmailPacer = "email-pacer"

type dueEmailRun struct {
	ID, ProfileID, ApplicationID, Origin, SiteKey, ApplyURL string
}

// ClaimDueAIApplyEmailRuns leases deferred email runs whose hold has passed.
func (r *Repository) ClaimDueAIApplyEmailRuns(ctx context.Context, limit int) ([]dueEmailRun, error) {
	rows, err := r.db.Pool().Query(ctx, `
with due as (
  select id from linear_job.jobtrace_ai_apply_runs
  where channel = 'email'
    and ((status = 'queued' and (hold_until is null or hold_until <= now()))
         or (status = 'running' and runner_id = $2 and lease_expires_at < now()))
  order by coalesce(hold_until, queued_at)
  for update skip locked
  limit $1
)
update linear_job.jobtrace_ai_apply_runs r
set status = 'running', runner_id = $2, lease_expires_at = now() + interval '10 minutes',
    attempts = r.attempts + 1, total_attempts = r.total_attempts + 1,
    started_at = coalesce(r.started_at, now()), updated_at = now()
from due where r.id = due.id
returning r.id::text, r.profile_id::text, r.application_id::text, r.origin, r.site_key, r.apply_url`, limit, aiApplyEmailPacer)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []dueEmailRun{}
	for rows.Next() {
		var d dueEmailRun
		if err := rows.Scan(&d.ID, &d.ProfileID, &d.ApplicationID, &d.Origin, &d.SiteKey, &d.ApplyURL); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

// PruneAIApplyStarts deletes ledger rows older than every pacing window.
func (r *Repository) PruneAIApplyStarts(ctx context.Context, limit int) (int64, error) {
	tag, err := r.db.Pool().Exec(ctx, `
delete from linear_job.jobtrace_ai_apply_starts
 where id in (select id from linear_job.jobtrace_ai_apply_starts
               where created_at < now() - interval '3 days' limit $1)`, limit)
	return tag.RowsAffected(), err
}
