package jobs

import (
	"context"
	"sort"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgtype"
)

// QueryATSProviderHealth is the platform's board reliability over the last 30
// days: aggregate counts per ATS provider, never any member's own rows.
func (r *Repository) QueryATSProviderHealth(ctx context.Context) ([]ATSProviderHealth, error) {
	rows, err := r.db.Pool().Query(ctx, `
select
  coalesce(nullif(trim(ats_provider), ''), 'other') as provider,
  count(*)::int as total_runs,
  count(*) filter (where status = 'submitted')::int as submitted_runs,
  count(*) filter (where status = 'failed')::int as failed_runs,
  count(*) filter (where status = 'needs_user')::int as needs_user_runs,
  avg(extract(epoch from (finished_at - started_at))) filter (where status = 'submitted' and started_at is not null and finished_at is not null and finished_at >= started_at)
from linear_job.jobtrace_ai_apply_runs
where queued_at >= now() - interval '30 days'
  and status in ('submitted', 'failed', 'needs_user')
group by 1
order by total_runs desc, case when coalesce(nullif(trim(ats_provider), ''), 'other') in ('generic', 'other') then 1 else 0 end asc, 1 asc
limit 25`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	providers := make([]ATSProviderHealth, 0, 12)
	for rows.Next() {
		var item ATSProviderHealth
		var avgSec pgtype.Float8
		if err := rows.Scan(&item.ATSProvider, &item.TotalRuns, &item.SubmittedRuns, &item.FailedRuns, &item.NeedsUserRuns, &avgSec); err != nil {
			return nil, err
		}
		item.Label = firstNonBlank(atsLabels[item.ATSProvider], atsTitleCaser.String(item.ATSProvider))
		item.SuccessRate = safeRate(item.SubmittedRuns, item.TotalRuns)
		if avgSec.Valid && avgSec.Float64 > 0 {
			v := float64(int(avgSec.Float64*10)) / 10
			item.AvgSeconds = &v
		}
		providers = append(providers, item)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	cooling := map[string]int{}
	cRows, err := r.db.Pool().Query(ctx, `
select split_part(site_key, ':', 1), count(*)::int
from linear_job.jobtrace_ai_apply_site_pacing
where cooldown_until > now()
group by 1`)
	if err != nil {
		return nil, err
	}
	defer cRows.Close()
	for cRows.Next() {
		var provider string
		var n int
		if err := cRows.Scan(&provider, &n); err != nil {
			return nil, err
		}
		cooling[provider] = n
	}
	if err := cRows.Err(); err != nil {
		return nil, err
	}
	for i := range providers {
		providers[i].ActiveSites = cooling[providers[i].ATSProvider]
	}
	sort.SliceStable(providers, func(i, j int) bool {
		if providers[i].TotalRuns != providers[j].TotalRuns {
			return providers[i].TotalRuns > providers[j].TotalRuns
		}
		iFallback := providers[i].ATSProvider == "generic" || providers[i].ATSProvider == "other"
		jFallback := providers[j].ATSProvider == "generic" || providers[j].ATSProvider == "other"
		if iFallback != jFallback {
			return !iFallback
		}
		return providers[i].ATSProvider < providers[j].ATSProvider
	})
	return providers, nil
}

// QuerySiteCooldowns lists employer portals resting after a CAPTCHA or rate
// limit. Site keys are "provider:tenant" (aiApplySiteKey), so the provider is
// the key's first part. A member sees only portals their own runs used; allSites (operators)
// lists every resting portal.
func (r *Repository) QuerySiteCooldowns(ctx context.Context, profileID string, allSites bool) ([]SiteCooldownHealth, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select p.site_key, split_part(p.site_key, ':', 1), p.strikes, p.cooldown_reason, p.cooldown_until
from linear_job.jobtrace_ai_apply_site_pacing p
where p.cooldown_until > now()
  and ($2 or exists (
    select 1 from linear_job.jobtrace_ai_apply_runs runs
    where runs.profile_id = $1 and runs.site_key = p.site_key
  ))
order by p.cooldown_until desc
limit 25`, pid, allSites)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cooldowns := make([]SiteCooldownHealth, 0, 8)
	for rows.Next() {
		var c SiteCooldownHealth
		var until pgtype.Timestamptz
		if err := rows.Scan(&c.SiteKey, &c.ATSProvider, &c.Strikes, &c.LastReason, &until); err != nil {
			return nil, err
		}
		c.CooldownUntil = pgTimestamptzPtr(until)
		cooldowns = append(cooldowns, c)
	}
	return cooldowns, rows.Err()
}
