package jobs

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

type aiApplySiteStarts struct {
	count  int
	oldest *time.Time
}

type aiApplySitePacingRow struct {
	next     time.Time
	cooldown *time.Time
}

type aiApplySiteSnapshot struct {
	starts          map[string]aiApplySiteStarts
	siteRunning     map[string]int
	providerRunning map[string]int
	pacing          map[string]aiApplySitePacingRow
}

// loadAIApplySiteSnapshot prefetches per-site and per-provider counters for a
// batch of queued candidates in 4 queries instead of looping per candidate.
func loadAIApplySiteSnapshot(ctx context.Context, tx pgx.Tx, pid pgtype.UUID, candidates []aiApplyCandidate) (*aiApplySiteSnapshot, error) {
	snap := &aiApplySiteSnapshot{
		starts:          map[string]aiApplySiteStarts{},
		siteRunning:     map[string]int{},
		providerRunning: map[string]int{},
		pacing:          map[string]aiApplySitePacingRow{},
	}
	siteSet := map[string]struct{}{}
	providerSet := map[string]struct{}{}
	for _, c := range candidates {
		if c.siteKey != "" {
			siteSet[c.siteKey] = struct{}{}
		}
		if c.provider != "" && c.provider != "generic" {
			providerSet[c.provider] = struct{}{}
		}
	}
	if len(siteSet) == 0 {
		return snap, nil
	}
	siteKeys := make([]string, 0, len(siteSet))
	for k := range siteSet {
		siteKeys = append(siteKeys, k)
	}
	startRows, err := tx.Query(ctx, `
select site_key, count(*), min(created_at)
from jobs.jobtrace_ai_apply_starts
where profile_id = $1 and site_key = any($2::text[]) and created_at >= now() - interval '24 hours'
group by site_key`, pid, siteKeys)
	if err != nil {
		return nil, err
	}
	for startRows.Next() {
		var key string
		var row aiApplySiteStarts
		if err := startRows.Scan(&key, &row.count, &row.oldest); err != nil {
			startRows.Close()
			return nil, err
		}
		snap.starts[key] = row
	}
	startRows.Close()
	if err := startRows.Err(); err != nil {
		return nil, err
	}

	runRows, err := tx.Query(ctx, `
select site_key, count(*)
from jobs.jobtrace_ai_apply_runs
where site_key = any($1::text[]) and status = 'running' and (lease_expires_at is null or lease_expires_at > now())
group by site_key`, siteKeys)
	if err != nil {
		return nil, err
	}
	for runRows.Next() {
		var key string
		var count int
		if err := runRows.Scan(&key, &count); err != nil {
			runRows.Close()
			return nil, err
		}
		snap.siteRunning[key] = count
	}
	runRows.Close()
	if err := runRows.Err(); err != nil {
		return nil, err
	}

	if len(providerSet) > 0 {
		providers := make([]string, 0, len(providerSet))
		for p := range providerSet {
			providers = append(providers, p)
		}
		provRows, err := tx.Query(ctx, `
select ats_provider, count(*)
from jobs.jobtrace_ai_apply_runs
where ats_provider = any($1::text[]) and status = 'running' and (lease_expires_at is null or lease_expires_at > now())
group by ats_provider`, providers)
		if err != nil {
			return nil, err
		}
		for provRows.Next() {
			var key string
			var count int
			if err := provRows.Scan(&key, &count); err != nil {
				provRows.Close()
				return nil, err
			}
			snap.providerRunning[key] = count
		}
		provRows.Close()
		if err := provRows.Err(); err != nil {
			return nil, err
		}
	}

	pacingRows, err := tx.Query(ctx, `
select site_key, next_start_at, cooldown_until
from jobs.jobtrace_ai_apply_site_pacing
where site_key = any($1::text[])`, siteKeys)
	if err != nil {
		return nil, err
	}
	for pacingRows.Next() {
		var key string
		var row aiApplySitePacingRow
		if err := pacingRows.Scan(&key, &row.next, &row.cooldown); err != nil {
			pacingRows.Close()
			return nil, err
		}
		snap.pacing[key] = row
	}
	pacingRows.Close()
	if err := pacingRows.Err(); err != nil {
		return nil, err
	}
	return snap, nil
}

func snapshotHold(c aiApplyCandidate, l AIApplyModeLimits, site AIApplySitePolicy, now time.Time, snap *aiApplySiteSnapshot) *AIApplyHold {
	if snap == nil {
		return nil
	}
	if st := snap.starts[c.siteKey]; st.count >= l.PerSiteDailyMax && st.oldest != nil {
		return &AIApplyHold{aiHoldSiteDaily, st.oldest.Add(24 * time.Hour)}
	}
	if snap.siteRunning[c.siteKey] >= site.SiteMaxRunning {
		return &AIApplyHold{aiHoldSiteBusy, now.Add(aiApplyBusyRetry)}
	}
	if c.provider != "" && c.provider != "generic" && snap.providerRunning[c.provider] >= site.ProviderMaxRunning {
		return &AIApplyHold{aiHoldProviderBusy, now.Add(aiApplyBusyRetry)}
	}
	if p, ok := snap.pacing[c.siteKey]; ok {
		return sitePacingHold(p.next, p.cooldown, now)
	}
	return nil
}

// candidateHold checks one queued run against every pacing level and, when
// it may start, reserves the employer site's next slot inside tx.
func (r *Repository) candidateHold(ctx context.Context, tx pgx.Tx, pid pgtype.UUID, c aiApplyCandidate, pacing *aiApplyClaimPacing, usage aiApplyUsage, now time.Time, siteHolds map[string]*AIApplyHold, snap *aiApplySiteSnapshot) (*AIApplyHold, error) {
	l := pacing.Config.limitsFor(c.origin)
	if hold := usage.profileHold(l, c.origin, pacing.PersonalDaily, now); hold != nil {
		return hold, nil
	}
	if c.siteKey == "" {
		return nil, nil
	}
	// Per-site daily caps depend on run origin (auto/hybrid/manual), so check
	// them before consulting or populating the origin-independent siteHolds cache.
	if snap != nil {
		if st := snap.starts[c.siteKey]; st.count >= l.PerSiteDailyMax && st.oldest != nil {
			return &AIApplyHold{aiHoldSiteDaily, st.oldest.Add(24 * time.Hour)}, nil
		}
	}
	if hold, seen := siteHolds[c.siteKey]; seen {
		return hold, nil
	}
	if hold := snapshotHold(c, l, pacing.Config.Site, now, snap); hold != nil {
		if hold.Reason != aiHoldSiteDaily {
			siteHolds[c.siteKey] = hold
		}
		return hold, nil
	}
	hold, err := siteHold(ctx, tx, pid, c, l, pacing.Config.Site, now, true)
	if err != nil {
		return nil, err
	}
	if hold == nil || hold.Reason != aiHoldSiteDaily {
		siteHolds[c.siteKey] = hold
	}
	return hold, nil
}
