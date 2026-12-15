// Package ingest — background poll worker that runs on a ticker.
package ingest

import (
	"context"
	"log/slog"
	"os"
	"runtime/debug"
	"strconv"
	"sync"
	"time"

	"github.com/LinearBits/linear-job/access"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/safe"
)

const defaultPollIntervalHours = 2
const defaultAggregatorPollIntervalHours = 1
const defaultLogoEnrichIntervalHours = 6
const defaultDedupeIntervalHours = 2
const defaultObservationRetentionDays = 30
const defaultFastPollIntervalMinutes = 20

// defaultPollBatch bounds how many poll-enabled companies one full-sweep pass
// polls (env JOBTRACE_POLL_BATCH). ListJobtraceCompaniesForPoll is
// self-cursoring (ordered by last_polled_at nulls first, which
// TouchJobtraceCompanyPolled advances on every poll), so a batch just polled
// sinks to the back and the next tick's batch picks up the next-stalest
// companies without any separate resume state. With the ~2,000-board seed,
// 600 a pass every 2 h refreshes each board about every 7 h.
const defaultPollBatch = 600

// PollBatch returns how many boards one full-sweep pass polls.
func PollBatch() int {
	if v := os.Getenv("JOBTRACE_POLL_BATCH"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			return min(n, 5000)
		}
	}
	return defaultPollBatch
}

// PollInterval returns the configured interval (env JOBTRACE_POLL_HOURS, default 2).
func PollInterval() time.Duration {
	return envHours("JOBTRACE_POLL_HOURS", defaultPollIntervalHours)
}

// AggregatorPollInterval returns the configured interval for the aggregator
// discovery poll (env JOBTRACE_AGGREGATOR_POLL_HOURS, default 1).
func AggregatorPollInterval() time.Duration {
	return envHours("JOBTRACE_AGGREGATOR_POLL_HOURS", defaultAggregatorPollIntervalHours)
}

// LogoEnrichInterval returns the configured interval for the company-logo
// enrichment loop (env JOBTRACE_LOGO_ENRICH_HOURS, default 6).
func LogoEnrichInterval() time.Duration {
	return envHours("JOBTRACE_LOGO_ENRICH_HOURS", defaultLogoEnrichIntervalHours)
}

// ObservationRetentionDays returns how long to keep jobtrace_observations
// (env JOBTRACE_OBSERVATION_RETENTION_DAYS, default 30).
func ObservationRetentionDays() int {
	if v := os.Getenv("JOBTRACE_OBSERVATION_RETENTION_DAYS"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			return n
		}
	}
	return defaultObservationRetentionDays
}

func envHours(envVar string, def int) time.Duration {
	if v := os.Getenv(envVar); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			return time.Duration(n) * time.Hour
		}
	}
	return time.Duration(def) * time.Hour
}

// FastPollInterval returns the sub-hour poll cadence for companies referenced by
// an active saved search (env JOBTRACE_FAST_POLL_MINUTES, default 20).
func FastPollInterval() time.Duration {
	if v := os.Getenv("JOBTRACE_FAST_POLL_MINUTES"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			return time.Duration(n) * time.Minute
		}
	}
	return time.Duration(defaultFastPollIntervalMinutes) * time.Minute
}

const defaultTier1PollIntervalMinutes = 12

// Tier1PollInterval returns the cadence for high-velocity Tier 1 companies (env JOBTRACE_TIER1_POLL_MINUTES, default 12).
func Tier1PollInterval() time.Duration {
	if v := os.Getenv("JOBTRACE_TIER1_POLL_MINUTES"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			return time.Duration(n) * time.Minute
		}
	}
	return time.Duration(defaultTier1PollIntervalMinutes) * time.Minute
}

// RunWorker starts the background poll loops (curated ATS boards and
// aggregator discovery). It blocks until ctx is done. Call in a goroutine
// from the gameserver startup.
func RunWorker(ctx context.Context, db *database.DB, enabled access.Switch) {
	if db == nil {
		slog.Info("jobs: worker disabled (no database)")
		return
	}
	RefreshSettings(ctx, db)
	var wg sync.WaitGroup
	startLoop := func(label string, startupDelay, interval time.Duration, pollFn func(context.Context, *database.DB)) {
		safe.GoWG(ctx, &wg, "ingest.poll."+label, func(ctx context.Context) {
			runPollLoop(ctx, db, enabled, label, startupDelay, interval, pollFn)
		})
	}
	// Aggregator loop starts 15s after the ATS loop so their startup runs don't burst together.
	startLoop("ATS", 30*time.Second, PollInterval(), runAllCompanies)
	// Fast lane: sub-hour poll of companies a saved search subscribes to, so a
	// new posting on a watched board is visible well inside the golden hour. The
	// 2h full sweep above is left untouched.
	startLoop("fast-lane", 20*time.Second, FastPollInterval(), runFastLane)
	// Tier 1: 12-minute high-frequency poll for top tech boards (active job count >= 5
	// or marquee tech boards).
	startLoop("tier1-ats", 10*time.Second, Tier1PollInterval(), runTier1Companies)
	startLoop("aggregator", 45*time.Second, AggregatorPollInterval(), RunAggregatorPoll)
	// Logo enrichment starts last so its first pass runs after the ATS and
	// aggregator loops have had a chance to create/update companies.
	startLoop("logo", 90*time.Second, LogoEnrichInterval(), runLogoEnrichment)
	// Canonical employer resolve + profile enrichment (wikidata/website/logo).
	startLoop("company-enrich", 2*time.Minute, CompanyEnrichInterval(), runCompanyEnrichment)
	startLoop("application-discovery", time.Minute, 15*time.Minute, runApplicationDiscovery)
	startLoop("prune", 2*time.Minute, 24*time.Hour, pruneOldObservations)
	// Close roles feeds and capped boards stopped listing; starts after the
	// first feed and board passes so their sightings land first.
	startLoop("expire", 15*time.Minute, 6*time.Hour, expireUnseenJobs)
	// Ghost scores age with time and take in member reports, so they are
	// recomputed even for postings no poll touches.
	startLoop("credibility", 20*time.Minute, 6*time.Hour, recomputeCredibility)
	// Rows stored before excerpts and requirement codes: cut and filled in
	// batches. Once done, a pass finds next to nothing.
	startLoop("content-backfill", 5*time.Minute, 24*time.Hour, backfillPostingContent)
	// Periodic cross-source and fuzzy duplicate sweep (respects manual split exclusions).
	startLoop("dedupe", 4*time.Minute, envHours("JOBTRACE_DEDUPE_HOURS", defaultDedupeIntervalHours), runPeriodicDedupeSweep)
	// Skills backfill runs in RunNormalizeWorker, which is not gated on ingest.
	// Forward-geocode active jobs missing coordinates (nearby / radius search).
	startLoop("geocode", 90*time.Second, 15*time.Minute, func(ctx context.Context, db *database.DB) {
		n, err := BackfillJobGeocode(ctx, db)
		if err != nil {
			slog.Warn("jobs: geocode backfill failed", "error", err)
			return
		}
		if n > 0 {
			slog.Info("jobs: geocode backfill", "updated", n)
		}
	})
	<-ctx.Done()
	wg.Wait()
	slog.Info("jobs: worker stopped")
}

// runPollLoop runs pollFn once after startupDelay, then on every tick of
// interval, until ctx is done. A pass is skipped while enabled is off.
func runPollLoop(ctx context.Context, db *database.DB, enabled access.Switch, label string, startupDelay, interval time.Duration, pollFn func(context.Context, *database.DB)) {
	slog.Info("jobs: worker started", "loop", label, "interval", interval)
	setLoopInterval(label, interval)
	runOnce := func() {
		if !enabled.On(ctx) {
			return
		}
		markLoopStart(label)
		// Clear Running even on panic, and recover so one bad pass (e.g. a
		// panic parsing untrusted feed JSON/HTML downstream) doesn't unwind
		// the goroutine and kill the poll loop forever.
		defer markLoopEnd(label)
		defer func() {
			if r := recover(); r != nil {
				slog.Error("jobs: poll loop panicked; recovered",
					"loop", label, "panic", r, "stack", string(debug.Stack()))
			}
		}()
		pollFn(ctx, db)
	}
	if !sleepOrDone(ctx, startupDelay) {
		return
	}
	runOnce()

	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			runOnce()
		}
	}
}

func sleepOrDone(ctx context.Context, d time.Duration) bool {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}

// boardSweepLockKey is the Postgres advisory lock a board sweep holds
// ("JobsSwep"), so the scheduled sweep and an operator's "Poll now" never walk
// the same ordered batch in lockstep and double-write lifecycle events.
const boardSweepLockKey int64 = 0x4a6f627353776570

// dedupeSweepLockKey is the Postgres advisory lock for periodic deduplication
// sweeps ("JobsDedu") so multiple API replicas never contend on the same pairs.
const dedupeSweepLockKey int64 = 0x4a6f627344656475

func runPeriodicDedupeSweep(ctx context.Context, db *database.DB) {
	withAdvisoryLock(ctx, db, dedupeSweepLockKey, func() {
		report, err := RunDedupeSweep(ctx, db, 1000)
		if err != nil {
			slog.Warn("jobs: periodic dedupe sweep failed", "error", err)
			return
		}
		if report.MergedExact > 0 || report.MergedFuzzy > 0 {
			slog.Info("jobs: periodic dedupe sweep",
				"scanned", report.ScannedJobs,
				"mergedExact", report.MergedExact,
				"mergedFuzzy", report.MergedFuzzy)
		}
	})
}

// withBoardSweepLock runs fn while holding the sweep lock on one pooled
// connection, and reports false without running it when the lock is taken.
func withBoardSweepLock(ctx context.Context, db *database.DB, fn func()) bool {
	return withAdvisoryLock(ctx, db, boardSweepLockKey, fn)
}

func withAdvisoryLock(ctx context.Context, db *database.DB, lockKey int64, fn func()) bool {
	if db == nil || db.Pool() == nil {
		slog.Warn("jobs: advisory lock unavailable", "error", "no database pool")
		return false
	}
	conn, err := db.Pool().Acquire(ctx)
	if err != nil {
		slog.Warn("jobs: advisory lock unavailable", "error", err)
		return false
	}
	var locked bool
	if err := conn.QueryRow(ctx, `select pg_try_advisory_lock($1)`, lockKey).Scan(&locked); err != nil || !locked {
		conn.Release()
		return false
	}
	// The pool closes sessions idle for 5 minutes, which would silently drop a
	// session lock held across a long sweep; keep this session open instead.
	_, _ = conn.Exec(ctx, `set idle_session_timeout = 0`)
	defer func() {
		unlockCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer cancel()
		if _, err := conn.Exec(unlockCtx, `select pg_advisory_unlock($1)`, lockKey); err != nil {
			// Never return a connection that may still hold the lock.
			raw := conn.Hijack()
			_ = raw.Close(unlockCtx)
			return
		}
		if _, err := conn.Exec(unlockCtx, `reset idle_session_timeout`); err != nil {
			raw := conn.Hijack()
			_ = raw.Close(unlockCtx)
			return
		}
		conn.Release()
	}()
	fn()
	return true
}

// BoardSweepBusy reports whether some replica is running a board sweep.
func BoardSweepBusy(ctx context.Context, db *database.DB) bool {
	if db == nil || db.Pool() == nil {
		return false
	}
	var busy bool
	err := db.Pool().QueryRow(ctx, `
select exists(
  select 1 from pg_locks
  where locktype = 'advisory' and objsubid = 1
    and ((classid::bigint << 32) | objid::bigint) = $1
)`, boardSweepLockKey).Scan(&busy)
	return err == nil && busy
}

// pruneOldObservations deletes jobtrace_observations older than the configured TTL.
func pruneOldObservations(ctx context.Context, db *database.DB) {
	days := ObservationRetentionDays()
	// Batched: one unbounded delete over a large table ran past
	// statement_timeout and then failed every day while the table kept growing.
	const batch = 10_000
	var n int64
	for {
		tag, err := db.Pool().Exec(ctx, `
			delete from linear_job.jobtrace_observations
			where ctid in (
			  select ctid from linear_job.jobtrace_observations
			  where seen_at < now() - make_interval(days => $1::int)
			  limit $2
			)`, days, batch)
		if err != nil {
			slog.Warn("jobs: observation prune failed", "error", err, "deletedSoFar", n)
			return
		}
		n += tag.RowsAffected()
		if tag.RowsAffected() < batch || ctx.Err() != nil {
			break
		}
	}
	if n > 0 {
		slog.Info("jobs: pruned observations", "deleted", n, "retentionDays", days)
	}
}
