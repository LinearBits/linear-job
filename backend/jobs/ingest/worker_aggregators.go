// Package ingest — aggregator feed polling, locking, and source health recording.
package ingest

import (
	"context"
	"errors"
	"fmt"
	"hash/fnv"
	"log/slog"
	"runtime/debug"
	"strings"
	"sync"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

// RunAggregatorPoll polls every enabled feed that is due (its
// poll_interval_minutes has passed) and has its credentials, grouping results
// by employer into synthetic per-source companies and running them through the
// same upsert engine the curated ATS loop uses — via the "partial listing"
// variant, since each source's fetch is capped to its newest jobs across all
// employers combined, not any one employer's complete posting history.
// Sources are distinct hosts with no shared rate limit, so they're fetched
// back-to-back with no inter-source pacing.
func RunAggregatorPoll(ctx context.Context, db *database.DB) {
	RefreshSettings(ctx, db)
	now := time.Now()
	for _, src := range loadEnabledAggregatorSources(ctx, db) {
		if ctx.Err() != nil {
			return
		}
		if !src.due(now) {
			continue
		}
		if missing := MissingSourceCredentials(src.Source); len(missing) > 0 {
			continue
		}
		pollAggregatorSource(ctx, db, src, false)
	}
}

// SourcePollRefusal says why an operator may not poll a feed right now: no
// client, missing credentials, or a feed whose terms forbid an early poll.
func SourcePollRefusal(ctx context.Context, db *database.DB, source string) error {
	if !AggregatorSourceAllowed(source) {
		return fmt.Errorf("no client for source %q", source)
	}
	if missing := MissingSourceCredentials(source); len(missing) > 0 {
		return fmt.Errorf("set %s on the API service first", strings.Join(missing, " and "))
	}
	src := configuredSource(ctx, db, source)
	if minimum, strict := strictPacing[source]; strict && !src.LastPolledAt.IsZero() && time.Since(src.LastPolledAt) < minimum {
		return fmt.Errorf("%s allows one poll every %s; the last one was %s ago", source, minimum, time.Since(src.LastPolledAt).Round(time.Minute))
	}
	return nil
}

// PollAggregatorSourceNow polls one feed immediately for an operator, outside
// its interval, unless SourcePollRefusal objects.
func PollAggregatorSourceNow(ctx context.Context, db *database.DB, source string) error {
	if err := SourcePollRefusal(ctx, db, source); err != nil {
		return err
	}
	RefreshSettings(ctx, db)
	pollAggregatorSource(ctx, db, configuredSource(ctx, db, source), true)
	return nil
}

func ProbeAggregatorSource(ctx context.Context, db *database.DB, source string, limit int) ([]CompanyJob, error) {
	var jobs []CompanyJob
	var probeErr error
	if !withAggregatorPollLock(ctx, db, source, func() {
		if probeErr = SourcePollRefusal(ctx, db, source); probeErr != nil {
			return
		}
		if minimum := strictPacing[source]; minimum > 0 {
			tag, err := db.Pool().Exec(ctx, `
update linear_job.jobtrace_source_config set last_polled_at = now()
where source = $1 and (last_polled_at is null or last_polled_at <= now() - make_interval(secs => $2))`, source, minimum.Seconds())
			if err != nil || tag.RowsAffected() != 1 {
				probeErr = errors.New("could not reserve the source's next fetch")
				return
			}
		}
		jobs, probeErr = FetchAggregator(ctx, source, limit)
		if probeErr != nil {
			probeErr = errors.New(scrubSecrets(probeErr.Error()))
		}
	}) {
		return nil, errors.New("this source is already fetching or the source lock is unavailable")
	}
	return jobs, probeErr
}

// configuredSource is a feed's configured cap and pacing (defaults when the
// row is missing).
func configuredSource(ctx context.Context, db *database.DB, source string) enabledSource {
	for _, configured := range loadAllAggregatorSources(ctx, db) {
		if configured.Source == source {
			return configured
		}
	}
	return enabledSource{Source: source}
}

// strictPacing is the least time between two polls a feed's terms allow,
// which an operator's "poll now" must respect too.
var strictPacing = map[string]time.Duration{
	"remotive": 6 * time.Hour,
}

// pollingSources holds the feeds being polled in this process, so an
// operator's one-off poll and the scheduled loop never call a feed twice at
// once (a feed's terms may allow only a few calls a day).
var pollingSources sync.Map

// pollAggregatorSource polls one feed. A scheduled poll (operator false)
// re-reads the feed's row once it holds the feed's lock and stands down if
// another poll finished it meanwhile; an operator's poll skips the interval but
// never a feed's strict pacing.
func aggregatorLockKey(source string) int64 {
	h := fnv.New64a()
	_, _ = h.Write([]byte("jobs:agg:"))
	_, _ = h.Write([]byte(strings.ToLower(strings.TrimSpace(source))))
	return int64(h.Sum64() & 0x7fffffffffffffff)
}

func withAggregatorPollLock(ctx context.Context, db *database.DB, source string, fn func()) bool {
	if db == nil || db.Pool() == nil {
		fn()
		return true
	}
	conn, err := db.Pool().Acquire(ctx)
	if err != nil {
		slog.Warn("jobs: aggregator lock unavailable", "source", source, "error", err)
		return false
	}
	key := aggregatorLockKey(source)
	var locked bool
	if err := conn.QueryRow(ctx, `select pg_try_advisory_lock($1)`, key).Scan(&locked); err != nil || !locked {
		conn.Release()
		return false
	}
	// The pool closes sessions idle for 5 minutes, which would silently drop a
	// session lock held across a long sweep; keep this session open instead.
	_, _ = conn.Exec(ctx, `set idle_session_timeout = 0`)
	defer func() {
		unlockCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer cancel()
		if _, err := conn.Exec(unlockCtx, `select pg_advisory_unlock($1)`, key); err != nil {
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

func pollAggregatorSource(ctx context.Context, db *database.DB, src enabledSource, operator bool) {
	if _, busy := pollingSources.LoadOrStore(src.Source, true); busy {
		slog.Info("jobs: feed already polling; skipped", "source", src.Source)
		return
	}
	defer pollingSources.Delete(src.Source)
	if !withAggregatorPollLock(ctx, db, src.Source, func() {
		pollAggregatorSourceLocked(ctx, db, src, operator)
	}) {
		slog.Info("jobs: feed already polling on another worker; skipped", "source", src.Source)
	}
}

func pollAggregatorSourceLocked(ctx context.Context, db *database.DB, src enabledSource, operator bool) {
	started := time.Now()
	if fresh := configuredSource(ctx, db, src.Source); !fresh.LastPolledAt.IsZero() {
		src = fresh
		minimum, strict := strictPacing[src.Source]
		switch {
		case !operator && !src.due(time.Now()):
			return
		case operator && strict && time.Since(src.LastPolledAt) < minimum:
			return
		}
	}
	// Recover per source so a panic fetching/parsing one untrusted feed is
	// skipped rather than aborting the whole pass. A return inside this
	// closure just ends this source and moves on to the next.
	defer func() {
		if r := recover(); r != nil {
			msg := fmt.Sprintf("panic while polling: %v", r)
			recordSourceFailure(ctx, db, src.Source, msg)
			recordSourceHealthLog(ctx, db, src.Source, "error", 0, 0, 0, 0, msg, started)
			slog.Error("jobs: aggregator source panicked; recovered",
				"source", src.Source, "panic", r, "stack", string(debug.Stack()))
		}
	}()

	jobs, fetchErr := FetchAggregator(ctx, src.Source, src.Cap)
	if fetchErr != nil && len(jobs) == 0 {
		message := scrubSecrets(fetchErr.Error())
		recordSourceFailure(ctx, db, src.Source, message)
		recordSourceHealthLog(ctx, db, src.Source, "error", 0, 0, 0, 0, message, started)
		slog.Warn("jobs: aggregator fetch failed", "source", src.Source, "error", message)
		return
	}

	type group struct {
		name string
		logo string
		jobs []RawJob
	}
	groups := make(map[string]*group)
	for _, cj := range jobs {
		name := normalizeCompanyName(cj.CompanyName)
		if name == "" {
			name = "Unknown"
		}
		slug := companySlug(src.Source, name)
		g, ok := groups[slug]
		if !ok {
			g = &group{name: name}
			groups[slug] = g
		}
		if g.logo == "" {
			g.logo = strings.TrimSpace(cj.CompanyLogoURL)
		}
		g.jobs = append(g.jobs, cj.Job)
	}

	var stats FilterStats
	processingErrors := 0
	for slug, g := range groups {
		// Recover per company so one bad group is skipped, not the source.
		func() {
			defer func() {
				if r := recover(); r != nil {
					processingErrors++
					slog.Error("jobs: aggregator company panicked; recovered",
						"slug", slug, "panic", r, "stack", string(debug.Stack()))
				}
			}()
			// Filter before creating the synthetic company, so an employer
			// with no in-market tech role never gets a row.
			if _, preview := applyIngestFilters(g.jobs, nil); preview.Kept == 0 {
				_, err := db.Q.GetJobtraceCompanyBySlug(ctx, slug)
				if database.IsNoRows(err) {
					stats.Add(preview)
					return
				}
				if err != nil {
					processingErrors++
					slog.Warn("jobs: aggregator company lookup failed", "slug", slug, "error", err)
					return
				}
			}
			company, err := db.Q.UpsertJobtraceCompany(ctx, postgres.UpsertJobtraceCompanyParams{
				Name:        g.name,
				Slug:        slug,
				AtsProvider: src.Source,
				BoardToken:  "",
				PollEnabled: false,
				AutoCreated: true,
				LogoUrl:     g.logo,
			})
			if err != nil {
				processingErrors++
				slog.Warn("jobs: aggregator company upsert failed", "slug", slug, "error", err)
				return
			}
			// Link canonical employer before job upsert so cross-source dedupe
			// fingerprints and same-employer checks see canonical_company_id immediately.
			ResolveBoardBestEffort(ctx, db, company.ID)
			groupStats, err := ProcessCompanyJobsPartial(ctx, db, company.ID, g.jobs)
			stats.Add(groupStats)
			if err != nil {
				processingErrors++
				slog.Warn("jobs: aggregator company process failed", "slug", slug, "error", err)
			}
			ResolveBoardBestEffort(ctx, db, company.ID)
		}()
	}

	discovered := DiscoverBoards(ctx, db, src.Source, jobs)

	if processingErrors > 0 || fetchErr != nil {
		var issues []string
		if fetchErr != nil {
			issues = append(issues, scrubSecrets(fetchErr.Error()))
		}
		if processingErrors > 0 {
			issues = append(issues, fmt.Sprintf("%d employer groups failed", processingErrors))
		}
		msg := strings.Join(issues, ", ")
		recordSourceFailure(ctx, db, src.Source, msg)
		recordSourceHealthLog(ctx, db, src.Source, "partial", len(jobs), stats.Kept, stats.Skipped(), stats.Merged, msg, started)
	} else {
		recordSourceSuccess(ctx, db, src.Source, len(jobs), stats)
		recordSourceHealthLog(ctx, db, src.Source, "ok", len(jobs), stats.Kept, stats.Skipped(), stats.Merged, "", started)
	}
	slog.Info("jobs: aggregator source polled", "source", src.Source, "jobs", len(jobs),
		"kept", stats.Kept, "outOfMarket", stats.OutOfMarket, "notTech", stats.NotTech,
		"companies", len(groups), "discoveredBoards", discovered, "processingErrors", processingErrors)
}

func recordSourceSuccess(ctx context.Context, db *database.DB, source string, jobCount int, stats FilterStats) {
	if _, err := db.Q.RecordJobtraceSourceSuccess(ctx, postgres.RecordJobtraceSourceSuccessParams{
		Source:       source,
		JobCount:     int32(jobCount),
		KeptCount:    int32(stats.Kept),
		SkippedCount: int32(stats.Skipped()),
	}); err != nil {
		slog.Warn("jobs: could not record source success", "source", source, "error", err)
	}
}

func recordSourceFailure(ctx context.Context, db *database.DB, source, message string) {
	if _, err := db.Q.RecordJobtraceSourceFailure(ctx, postgres.RecordJobtraceSourceFailureParams{
		Source:       source,
		ErrorMessage: scrubSecrets(message),
	}); err != nil {
		slog.Warn("jobs: could not record source failure", "source", source, "error", err)
	}
}

// enabledSource pairs an aggregator source key with its DB-configured per-cycle
// fetch cap and pacing. Cap 0 means "unset" — FetchAggregator falls back to the
// hardcoded aggregatorFetchCap default in that case (used for every source in
// the hardcoded fallback below).
type enabledSource struct {
	Source       string
	Cap          int
	Interval     time.Duration
	LastPolledAt time.Time
}

// due reports whether the source's interval has passed. A few minutes of
// slack keep an hourly loop from skipping a 60-minute source by seconds.
func (s enabledSource) due(now time.Time) bool {
	if s.LastPolledAt.IsZero() {
		return true
	}
	elapsed := now.Sub(s.LastPolledAt)
	return elapsed >= strictPacing[s.Source] && elapsed >= s.Interval-5*time.Minute
}

// loadEnabledAggregatorSources returns the aggregator poll order from
// jobtrace_source_config (enabled rows, by priority) with each source's
// per-cycle fetch cap and pacing, keeping only sources FetchAggregator
// implements.
func loadEnabledAggregatorSources(ctx context.Context, db *database.DB) []enabledSource {
	rows, err := db.Q.ListEnabledAggregatorSources(ctx)
	if err != nil {
		slog.Warn("jobs: could not load enabled aggregator sources", "error", err)
		return nil
	}
	out := make([]enabledSource, 0, len(rows))
	for _, r := range rows {
		if !aggregatorSourceImplemented(r.Source) {
			slog.Warn("jobs: skipping unknown aggregator source from config", "source", r.Source)
			continue
		}
		src := enabledSource{Source: r.Source, Cap: int(r.FetchCap), Interval: time.Duration(r.PollIntervalMinutes) * time.Minute}
		if r.LastPolledAt.Valid {
			src.LastPolledAt = r.LastPolledAt.Time
		}
		out = append(out, src)
	}
	return out
}

// loadAllAggregatorSources is every configured feed, enabled or not, for an
// operator's one-off poll.
func loadAllAggregatorSources(ctx context.Context, db *database.DB) []enabledSource {
	rows, err := db.Q.ListJobtraceSourceConfig(ctx)
	if err != nil {
		slog.Warn("jobs: could not load aggregator source configs", "error", err)
		return nil
	}
	out := make([]enabledSource, 0, len(rows))
	for _, r := range rows {
		if r.Kind != "aggregator" {
			continue
		}
		src := enabledSource{Source: r.Source, Cap: int(r.FetchCap), Interval: time.Duration(r.PollIntervalMinutes) * time.Minute}
		if r.LastPolledAt.Valid {
			src.LastPolledAt = r.LastPolledAt.Time
		}
		out = append(out, src)
	}
	return out
}
