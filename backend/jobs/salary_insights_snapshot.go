package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/access"
	"github.com/LinearBits/linear-bits/shared/safe"
	"github.com/jackc/pgx/v5"
)

const (
	// salarySnapshotRefreshEvery is the refresher's pass interval. A pass
	// recomputes markets requested in the last salarySnapshotActiveFor whose
	// snapshot would turn stale before the next pass.
	salarySnapshotRefreshEvery = 10 * time.Minute
	salarySnapshotActiveFor    = 2 * time.Hour
	salarySnapshotRefreshBatch = 8
	salarySnapshotRetention    = 30 * 24 * time.Hour
	salarySnapshotWarmDelay    = 45 * time.Second
	salarySnapshotClaimFor     = 5 * time.Minute
)

// errSalaryInsightsPreparing means a market has no snapshot yet and its first
// compute did not finish within the request's wait.
var errSalaryInsightsPreparing = errors.New("salary insights are still being prepared")

// salarySnapshotComputer computes one market's snapshot (TitleQuery ignored).
type salarySnapshotComputer interface {
	SalaryInsightsSnapshot(context.Context, SalaryInsightsFilter) (salaryInsightsSnapshot, error)
}

// salarySnapshotStore persists snapshots so they survive restarts, are shared
// by replicas and remain servable when a recompute fails.
type salarySnapshotStore interface {
	LoadSalarySnapshot(context.Context, string) (salaryInsightsSnapshot, time.Duration, bool, error)
	SaveSalarySnapshot(context.Context, string, SalaryInsightsFilter, salaryInsightsSnapshot, time.Duration) error
	TouchSalarySnapshot(context.Context, string) error
	ClaimDueSalarySnapshots(ctx context.Context, olderThan, requestedWithin time.Duration, limit int) ([]SalaryInsightsFilter, error)
	PruneSalarySnapshots(ctx context.Context, unrequestedFor time.Duration) (int64, error)
}

func (h *Handler) salaryComputer() salarySnapshotComputer {
	computer, ok := h.repo.(salarySnapshotComputer)
	if !ok || computer == nil {
		return nil
	}
	return computer
}

func (h *Handler) salarySnapshotStore() salarySnapshotStore {
	store, ok := h.repo.(salarySnapshotStore)
	if !ok || store == nil {
		return nil
	}
	return store
}

// salaryMarketFilter is the market a request reads: its title search, if
// any, is answered from the market's snapshot.
func salaryMarketFilter(filter SalaryInsightsFilter) SalaryInsightsFilter {
	filter.Country = strings.TrimSpace(filter.Country)
	filter.Currency = strings.ToUpper(strings.TrimSpace(filter.Currency))
	if filter.Currency == "" {
		filter.Currency = "USD"
	}
	if !validSalaryInsightsWindow(filter.WindowDays) {
		filter.WindowDays = defaultSalaryInsightsWindow
	}
	filter.Role = strings.TrimSpace(filter.Role)
	filter.TitleQuery = ""
	return filter
}

// salarySnapshot returns the market's snapshot without running the
// aggregation on the request path whenever any snapshot exists:
//
//   - fresh (younger than salarySnapshotFreshFor): served as is;
//   - stale: served at once, marked stale, while one recompute runs;
//   - missing, or older than salarySnapshotMaxServeAge: computed, waiting at
//     most wait; past that the old snapshot is served if there is one, or
//     errSalaryInsightsPreparing while the compute finishes in the background.
//
// touch records the request so the refresher keeps this market fresh.
func (h *Handler) salarySnapshot(
	ctx context.Context,
	filter SalaryInsightsFilter,
	wait time.Duration,
	touch bool,
) (salaryInsightsSnapshot, bool, error) {
	computer := h.salaryComputer()
	if computer == nil {
		return salaryInsightsSnapshot{}, false, errors.New("salary insights unavailable")
	}
	filter = salaryMarketFilter(filter)
	cache := h.salaryCache
	if cache == nil {
		computeCtx, cancel := context.WithTimeout(ctx, salarySnapshotComputeTimeout)
		defer cancel()
		snapshot, err := computer.SalaryInsightsSnapshot(computeCtx, filter)
		snapshot.Insights = normalizeSalaryInsights(snapshot.Insights)
		return snapshot, false, err
	}
	key := salaryInsightsCacheKey(filter)
	store := h.salarySnapshotStore()

	entry, found := cache.lookup(key)
	if store != nil && (!found || !cache.clock().Before(entry.freshUntil)) {
		if err := ctx.Err(); err != nil {
			return salaryInsightsSnapshot{}, false, err
		}
		// Another replica may have refreshed the snapshot. Share the durable
		// read so a cold market serves one copy of the payload from Postgres.
		loaded := cache.loads.DoChan(key, func() (any, error) {
			if current, ok := cache.lookup(key); ok && cache.clock().Before(current.freshUntil) {
				return current, nil
			}
			loadCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
			defer cancel()
			defer safe.Recover(loadCtx, "jobs.salary_snapshot.load")
			stored, age, ok, err := store.LoadSalarySnapshot(loadCtx, key)
			if err != nil {
				slog.Warn("jobs: salary snapshot load failed", "market", key, "error", err)
			} else if ok {
				return cache.remember(key, stored, age), nil
			}
			return nil, nil
		})
		select {
		case res := <-loaded:
			if current, ok := cache.lookup(key); ok {
				entry, found = current, true
			} else if durable, ok := res.Val.(salarySnapshotEntry); ok {
				entry, found = durable, true
			}
		case <-ctx.Done():
			return salaryInsightsSnapshot{}, false, ctx.Err()
		}
	}
	if touch && found && store != nil && cache.touchDue(key) {
		safe.GoFunc("jobs.salary_snapshot.touch", func() {
			touchCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			if err := store.TouchSalarySnapshot(touchCtx, key); err != nil {
				slog.Debug("jobs: salary snapshot touch failed", "market", key, "error", err)
			}
		})
	}
	now := cache.clock()
	if found && now.Before(entry.freshUntil) {
		return entry.snapshot, false, nil
	}

	// Stale, too old or missing: one recompute per market, shared by every
	// caller; DoChan starts it without tying it to this request.
	result := cache.group.DoChan(key, func() (any, error) {
		return h.computeSalarySnapshot(filter)
	})
	if found && now.Before(entry.expiresAt) {
		return entry.snapshot, true, nil
	}
	timer := time.NewTimer(wait)
	defer timer.Stop()
	select {
	case res := <-result:
		if res.Err == nil {
			if snapshot, ok := res.Val.(salaryInsightsSnapshot); ok {
				return snapshot, false, nil
			}
		}
		if found {
			return entry.snapshot, true, nil
		}
		if res.Err != nil {
			return salaryInsightsSnapshot{}, false, res.Err
		}
		return salaryInsightsSnapshot{}, false, errors.New("salary snapshot has an unexpected type")
	case <-timer.C:
		if found {
			return entry.snapshot, true, nil
		}
		return salaryInsightsSnapshot{}, false, errSalaryInsightsPreparing
	case <-ctx.Done():
		return salaryInsightsSnapshot{}, false, ctx.Err()
	}
}

// computeSalarySnapshot runs the aggregation for one market inside a compute
// slot, keeps the result in memory and persists it. It never uses a request's
// context: a closed tab must not throw away work other visitors wait on.
func (h *Handler) computeSalarySnapshot(filter SalaryInsightsFilter) (salaryInsightsSnapshot, error) {
	computer := h.salaryComputer()
	if computer == nil {
		return salaryInsightsSnapshot{}, errors.New("salary insights unavailable")
	}
	key := salaryInsightsCacheKey(filter)
	ctx, cancel := context.WithTimeout(context.Background(), salarySnapshotComputeTimeout)
	defer cancel()
	if err := h.salaryCache.acquire(ctx); err != nil {
		return salaryInsightsSnapshot{}, fmt.Errorf("salary snapshot queue: %w", err)
	}
	defer h.salaryCache.release()
	started := time.Now()
	snapshot, err := computer.SalaryInsightsSnapshot(ctx, filter)
	if err != nil {
		slog.Warn("jobs: salary snapshot compute failed", "market", key, "error", err)
		return salaryInsightsSnapshot{}, err
	}
	elapsed := time.Since(started)
	snapshot.Insights = normalizeSalaryInsights(snapshot.Insights)
	snapshot.Insights.Stale = false
	snapshot.Insights.TitleQuery = ""
	snapshot.Insights.TitleMatches = 0
	if snapshot.TitleIndex == nil {
		snapshot.TitleIndex = []SalaryTitleInsight{}
	}
	h.salaryCache.remember(key, snapshot, 0)
	// An empty market costs next to nothing to recompute; persisting it would
	// only let arbitrary country strings grow the table.
	if store := h.salarySnapshotStore(); store != nil && snapshot.Insights.Total > 0 {
		saveCtx, cancelSave := context.WithTimeout(context.Background(), 10*time.Second)
		if err := store.SaveSalarySnapshot(saveCtx, key, filter, snapshot, elapsed); err != nil {
			slog.Warn("jobs: salary snapshot save failed", "market", key, "error", err)
		}
		cancelSave()
	}
	slog.Info("jobs: salary snapshot computed", "market", key, "ms", elapsed.Milliseconds(),
		"titles", len(snapshot.TitleIndex))
	return snapshot, nil
}

// defaultSalaryMarket is the market the Salaries page opens on.
func defaultSalaryMarket() SalaryInsightsFilter {
	return SalaryInsightsFilter{Currency: "USD", WindowDays: defaultSalaryInsightsWindow}
}

// RunSalaryInsightsRefresher keeps salary snapshots warm: the default market
// always, and every market requested recently before it turns stale, one
// recompute at a time. Markets nobody asked for in salarySnapshotRetention
// are dropped.
func (h *Handler) RunSalaryInsightsRefresher(ctx context.Context, enabled access.Switch) {
	if h == nil || h.salaryCache == nil || h.salaryComputer() == nil {
		return
	}
	timer := time.NewTimer(salarySnapshotWarmDelay)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
			if enabled.On(ctx) {
				pass, cancel := context.WithTimeout(ctx, salarySnapshotRefreshEvery-time.Minute)
				h.refreshSalarySnapshots(pass)
				cancel()
			}
			timer.Reset(salarySnapshotRefreshEvery)
		}
	}
}

// refreshSalarySnapshots is one refresher pass; it returns how many markets it
// recomputed or confirmed.
func (h *Handler) refreshSalarySnapshots(ctx context.Context) int {
	done := 0
	if _, _, err := h.salarySnapshot(ctx, defaultSalaryMarket(), salarySnapshotComputeTimeout, false); err != nil {
		if ctx.Err() == nil {
			slog.Warn("jobs: default salary snapshot unavailable", "error", err)
		}
	} else {
		done++
	}
	store := h.salarySnapshotStore()
	if store == nil {
		return done
	}
	due, err := store.ClaimDueSalarySnapshots(
		ctx, salarySnapshotFreshFor-salarySnapshotRefreshEvery, salarySnapshotActiveFor, salarySnapshotRefreshBatch,
	)
	if err != nil {
		slog.Warn("jobs: salary snapshot claim failed", "error", err)
	}
	for _, filter := range due {
		filter = salaryMarketFilter(filter)
		result := h.salaryCache.group.DoChan(salaryInsightsCacheKey(filter), func() (any, error) {
			return h.computeSalarySnapshot(filter)
		})
		select {
		case res := <-result:
			if res.Err == nil {
				done++
			}
		case <-ctx.Done():
			return done
		}
	}
	if _, err := store.PruneSalarySnapshots(ctx, salarySnapshotRetention); err != nil && ctx.Err() == nil {
		slog.Warn("jobs: salary snapshot prune failed", "error", err)
	}
	return done
}

const salarySnapshotLoadQuery = `
select payload, greatest(extract(epoch from (now() - generated_at)), 0)::double precision
from linear_job.jobtrace_salary_insight_snapshots
where cache_key = $1`

// LoadSalarySnapshot reads a market's stored snapshot and its age by the
// database clock.
func (r *Repository) LoadSalarySnapshot(
	ctx context.Context,
	key string,
) (salaryInsightsSnapshot, time.Duration, bool, error) {
	var payload []byte
	var ageSeconds float64
	err := r.db.Pool().QueryRow(ctx, salarySnapshotLoadQuery, key).Scan(&payload, &ageSeconds)
	if errors.Is(err, pgx.ErrNoRows) {
		return salaryInsightsSnapshot{}, 0, false, nil
	}
	if err != nil {
		return salaryInsightsSnapshot{}, 0, false, fmt.Errorf("load salary snapshot: %w", err)
	}
	var snapshot salaryInsightsSnapshot
	if err := json.Unmarshal(payload, &snapshot); err != nil {
		return salaryInsightsSnapshot{}, 0, false, fmt.Errorf("decode salary snapshot: %w", err)
	}
	snapshot.Insights = normalizeSalaryInsights(snapshot.Insights)
	if snapshot.TitleIndex == nil {
		snapshot.TitleIndex = []SalaryTitleInsight{}
	}
	return snapshot, time.Duration(ageSeconds * float64(time.Second)), true, nil
}

// The upsert never replaces a newer snapshot (two replicas finishing out of
// order) and leaves requested_at alone: only visitors move it.
const salarySnapshotSaveQuery = `
insert into linear_job.jobtrace_salary_insight_snapshots (
  cache_key, country, currency, window_days, role, payload, generated_at, compute_ms
) values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
on conflict (cache_key) do update set
  payload = excluded.payload,
  generated_at = excluded.generated_at,
  compute_ms = excluded.compute_ms,
  refresh_claimed_until = null,
  updated_at = now()
where linear_job.jobtrace_salary_insight_snapshots.generated_at <= excluded.generated_at`

// SaveSalarySnapshot stores a market's snapshot.
func (r *Repository) SaveSalarySnapshot(
	ctx context.Context,
	key string,
	filter SalaryInsightsFilter,
	snapshot salaryInsightsSnapshot,
	elapsed time.Duration,
) error {
	payload, err := json.Marshal(snapshot)
	if err != nil {
		return fmt.Errorf("encode salary snapshot: %w", err)
	}
	_, err = r.db.Pool().Exec(ctx, salarySnapshotSaveQuery,
		key, filter.Country, filter.Currency, filter.WindowDays, filter.Role,
		string(payload), snapshot.Insights.GeneratedAt, int(elapsed.Milliseconds()),
	)
	if err != nil {
		return fmt.Errorf("save salary snapshot: %w", err)
	}
	return nil
}

// TouchSalarySnapshot records that a visitor asked for the market.
func (r *Repository) TouchSalarySnapshot(ctx context.Context, key string) error {
	_, err := r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_salary_insight_snapshots
set requested_at = now()
where cache_key = $1 and requested_at < now() - interval '1 minute'`, key)
	return err
}

// ClaimDueSalarySnapshots claims up to limit recently requested markets whose
// snapshot is older than olderThan, most recently requested first. A claim
// lasts salarySnapshotClaimFor, so replicas share the work instead of
// repeating it.
func (r *Repository) ClaimDueSalarySnapshots(
	ctx context.Context,
	olderThan, requestedWithin time.Duration,
	limit int,
) ([]SalaryInsightsFilter, error) {
	rows, err := r.db.Pool().Query(ctx, `
update linear_job.jobtrace_salary_insight_snapshots s
set refresh_claimed_until = now() + make_interval(secs => $4::double precision)
where s.cache_key in (
  select d.cache_key
  from linear_job.jobtrace_salary_insight_snapshots d
  where d.requested_at > now() - make_interval(secs => $2::double precision)
    and d.generated_at < now() - make_interval(secs => $1::double precision)
    and (d.refresh_claimed_until is null or d.refresh_claimed_until < now())
  order by d.requested_at desc
  limit $3
  for update skip locked
)
returning s.country, s.currency, s.window_days, s.role`,
		olderThan.Seconds(), requestedWithin.Seconds(), limit, salarySnapshotClaimFor.Seconds(),
	)
	if err != nil {
		return nil, fmt.Errorf("claim salary snapshots: %w", err)
	}
	defer rows.Close()
	out := make([]SalaryInsightsFilter, 0, limit)
	for rows.Next() {
		var filter SalaryInsightsFilter
		if err := rows.Scan(&filter.Country, &filter.Currency, &filter.WindowDays, &filter.Role); err != nil {
			return nil, fmt.Errorf("claim salary snapshots: %w", err)
		}
		out = append(out, filter)
	}
	return out, rows.Err()
}

// PruneSalarySnapshots drops markets nobody has requested for unrequestedFor.
func (r *Repository) PruneSalarySnapshots(ctx context.Context, unrequestedFor time.Duration) (int64, error) {
	tag, err := r.db.Pool().Exec(ctx, `
delete from linear_job.jobtrace_salary_insight_snapshots
where requested_at < now() - make_interval(secs => $1::double precision)`, unrequestedFor.Seconds())
	if err != nil {
		return 0, fmt.Errorf("prune salary snapshots: %w", err)
	}
	return tag.RowsAffected(), nil
}
