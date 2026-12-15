// Package ingest — curated ATS board sweeps, fast-lane, tier-1, and per-company polling.
package ingest

import (
	"context"
	"errors"
	"fmt"
	"hash/fnv"
	"log/slog"
	"net"
	"os"
	"regexp"
	"runtime/debug"
	"strconv"
	"sync"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// fastLaneBatch bounds how many subscribed boards one fast-lane pass polls.
const fastLaneBatch = 100

// RunBoardSweep polls the next batch of stalest company boards once, paced
// and skipping paused providers, exactly like a scheduled sweep. An operator's
// "Poll now" uses it so a click never fires every board back to back. It
// reports false when another sweep (scheduled or not, on any replica) holds
// the sweep lock.
func RunBoardSweep(ctx context.Context, db *database.DB) bool {
	return withBoardSweepLock(ctx, db, func() { sweepBoards(ctx, db) })
}

func runAllCompanies(ctx context.Context, db *database.DB) {
	if !withBoardSweepLock(ctx, db, func() { sweepBoards(ctx, db) }) {
		slog.Info("jobs: board sweep skipped; another sweep is running")
	}
}

const defaultPollConcurrency = 8

func pollConcurrency() int {
	if v := os.Getenv("JOBTRACE_POLL_CONCURRENCY"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			return min(n, 32)
		}
	}
	return defaultPollConcurrency
}

func companyPollLockKey(companyID string) int64 {
	h := fnv.New64a()
	_, _ = h.Write([]byte("company:" + companyID))
	return int64(h.Sum64())
}

var (
	companyPollSlotsOnce sync.Once
	companyPollSlots     chan struct{}
)

// acquireCompanyPollSlot bounds concurrent company polls to a quarter of the
// pool (at least 2) so ingest can hold at most half the connections.
func acquireCompanyPollSlot(ctx context.Context, db *database.DB) (func(), error) {
	companyPollSlotsOnce.Do(func() {
		n := int(db.Pool().Config().MaxConns) / 4
		if n < 2 {
			n = 2
		}
		companyPollSlots = make(chan struct{}, n)
	})
	select {
	case companyPollSlots <- struct{}{}:
		return func() { <-companyPollSlots }, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// ErrCompanyPollBusy reports that another poll holds a board's lock.
var ErrCompanyPollBusy = errors.New("the board is already being polled")

// withCompanyPollLock acquires a per-company advisory lock so runFastLane and
// sweepBoards cannot concurrently double-poll and race on lifecycle events.
// It reports whether fn ran.
func withCompanyPollLock(ctx context.Context, db *database.DB, companyID string, fn func()) bool {
	return lockCompanyPoll(ctx, db, companyID, fn) == nil
}

// lockCompanyPoll runs fn under the company's poll lock. It returns
// ErrCompanyPollBusy while another poll holds the board, the context's error
// when no poll slot freed up in time, or the lock query's own error.
func lockCompanyPoll(ctx context.Context, db *database.DB, companyID string, fn func()) error {
	if db == nil || db.Pool() == nil {
		fn()
		return nil
	}
	// Each poll pins a lock connection and needs a second one for its upsert
	// transaction. Sweep + fast lane ran up to 16 at once (~32 connections),
	// starving API traffic on a 30-connection pool. Waiting here holds none.
	release, err := acquireCompanyPollSlot(ctx, db)
	if err != nil {
		return fmt.Errorf("wait for a company poll slot: %w", err)
	}
	defer release()
	key := companyPollLockKey(companyID)
	conn, err := db.Pool().Acquire(ctx)
	if err != nil {
		return fmt.Errorf("acquire company poll lock connection: %w", err)
	}
	var locked bool
	if err := conn.QueryRow(ctx, `select pg_try_advisory_lock($1)`, key).Scan(&locked); err != nil {
		conn.Release()
		return fmt.Errorf("take company poll lock: %w", err)
	}
	if !locked {
		conn.Release()
		return ErrCompanyPollBusy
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
	return nil
}

// PollCompany polls one board for an operator under the same per-company lock
// and pool slot the scheduled loops take, so a "poll now" never runs alongside
// a sweep of that board and double-writes its lifecycle events. It returns
// ErrCompanyPollBusy, without polling, while another poll holds the board.
func PollCompany(ctx context.Context, db *database.DB, companyID, atsProvider, boardToken string) error {
	var pollErr error
	if err := lockCompanyPoll(ctx, db, companyID, func() {
		pollErr = ProcessCompany(ctx, db, companyID, atsProvider, boardToken)
	}); err != nil {
		return err
	}
	return pollErr
}

// providerPacer enforces a minimum spacing between fetches to the same ATS host
// without serializing unrelated providers behind a global 2s sleep.
type providerPacer struct {
	mu   sync.Mutex
	last map[string]time.Time
}

func newProviderPacer() *providerPacer {
	return &providerPacer{last: make(map[string]time.Time)}
}

func (p *providerPacer) wait(ctx context.Context, provider string, gap time.Duration) bool {
	if gap <= 0 {
		return true
	}
	p.mu.Lock()
	prev := p.last[provider]
	now := time.Now()
	var wait time.Duration
	if !prev.IsZero() && now.Before(prev.Add(gap)) {
		wait = prev.Add(gap).Sub(now)
	}
	p.last[provider] = now.Add(wait)
	p.mu.Unlock()
	if wait > 0 {
		return sleepOrDone(ctx, wait)
	}
	return true
}

func sweepBoards(ctx context.Context, db *database.DB) {
	RefreshSettings(ctx, db)
	companies, err := db.Q.ListJobtraceCompaniesForPoll(ctx, int32(PollBatch()))
	if err != nil {
		slog.Warn("jobs: could not load companies", "error", err)
		return
	}
	disabled := DisabledATSProviders(ctx, db)
	tallies := map[string]*providerTally{}
	var tallyMu sync.Mutex
	defer func() { recordProviderHealth(context.WithoutCancel(ctx), db, tallies) }()
	slog.Info("jobs: polling companies", "count", len(companies), "concurrency", pollConcurrency())

	pacer := newProviderPacer()
	sem := make(chan struct{}, pollConcurrency())
	var wg sync.WaitGroup

	for _, c := range companies {
		if ctx.Err() != nil {
			break
		}
		if disabled[c.AtsProvider] {
			continue
		}
		c := c
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer func() {
				if rec := recover(); rec != nil {
					slog.Error("jobs: board worker panicked; recovered", "company", c.ID, "panic", rec, "stack", string(debug.Stack()))
				}
			}()
			select {
			case sem <- struct{}{}:
				defer func() { <-sem }()
			case <-ctx.Done():
				return
			}
			if !pacer.wait(ctx, c.AtsProvider, 350*time.Millisecond) {
				return
			}
			tallyMu.Lock()
			tally := tallies[c.AtsProvider]
			if tally == nil {
				tally = &providerTally{}
				tallies[c.AtsProvider] = tally
			}
			tallyMu.Unlock()

			withCompanyPollLock(ctx, db, c.ID, func() {
				// Recover per company so one panicking board is skipped, not the whole pass.
				defer func() {
					if r := recover(); r != nil {
						panicErr := fmt.Errorf("panic: %v", r)
						tallyMu.Lock()
						tally.fail(panicErr.Error())
						tallyMu.Unlock()
						recordPollHealth(context.WithoutCancel(ctx), db, c.ID, panicErr)
						slog.Error("jobs: company poll panicked; recovered",
							"slug", c.Slug, "panic", r, "stack", string(debug.Stack()))
					}
				}()
				if err := ProcessCompany(ctx, db, c.ID, c.AtsProvider, c.BoardToken); err != nil {
					if ctx.Err() == nil {
						tallyMu.Lock()
						tally.fail(err.Error())
						tallyMu.Unlock()
					}
					slog.Log(ctx, pollFailureLevel(err), "jobs: company poll error", "slug", c.Slug, "error", err)
					return
				}
				tallyMu.Lock()
				tally.ok++
				tallyMu.Unlock()
			})
		}()
	}
	wg.Wait()
}

const tier1CompaniesQuery = `
		select c.id::text, c.ats_provider, c.board_token
		from linear_job.jobtrace_companies c
		where c.poll_enabled and not c.auto_created
		  and (exists (select 1 from linear_job.jobtrace_jobs j where j.company_id = c.id and j.status = 'active' and not j.hidden and j.is_canonical and j.owner_profile_id is null offset 4 limit 1) or c.slug in (
		    'stripe', 'openai', 'anthropic', 'datadog', 'airbnb', 'uber', 'coinbase',
		    'figma', 'linear', 'vercel', 'snowflake', 'palantir', 'notion', 'github'
		  ))
		  and coalesce(greatest(c.last_polled_at, c.last_attempted_at), '-infinity') < now() - make_interval(secs => $1)
		order by greatest(c.last_polled_at, c.last_attempted_at) nulls first
		limit 150`

func runTier1Companies(ctx context.Context, db *database.DB) {
	RefreshSettings(ctx, db)
	// Query high-velocity or marquee tech boards needing fresh sightings
	rows, err := db.Pool().Query(ctx, tier1CompaniesQuery, Tier1PollInterval().Seconds())
	if err != nil {
		slog.Warn("jobs: could not load tier1 companies", "error", err)
		return
	}
	defer rows.Close()

	type tier1Comp struct {
		ID          string
		AtsProvider string
		BoardToken  string
	}
	var companies []tier1Comp
	for rows.Next() {
		var c tier1Comp
		if err := rows.Scan(&c.ID, &c.AtsProvider, &c.BoardToken); err != nil {
			slog.Warn("jobs: could not scan tier1 company", "error", err)
			return
		}
		companies = append(companies, c)
	}
	if err := rows.Err(); err != nil {
		slog.Warn("jobs: could not read tier1 companies", "error", err)
		return
	}
	rows.Close()
	if len(companies) == 0 {
		return
	}

	disabled := DisabledATSProviders(ctx, db)
	slog.Info("jobs: tier1 polling high-velocity tech boards", "count", len(companies))

	pacer := newProviderPacer()
	sem := make(chan struct{}, pollConcurrency())
	var wg sync.WaitGroup
	for _, c := range companies {
		if ctx.Err() != nil {
			break
		}
		if disabled[c.AtsProvider] {
			continue
		}
		c := c
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer func() {
				if rec := recover(); rec != nil {
					slog.Error("jobs: tier1 poll worker panicked; recovered", "company", c.ID, "panic", rec, "stack", string(debug.Stack()))
				}
			}()
			select {
			case sem <- struct{}{}:
				defer func() { <-sem }()
			case <-ctx.Done():
				return
			}
			if !pacer.wait(ctx, c.AtsProvider, 250*time.Millisecond) {
				return
			}
			withCompanyPollLock(ctx, db, c.ID, func() {
				defer func() {
					if r := recover(); r != nil {
						recordPollHealth(context.WithoutCancel(ctx), db, c.ID, fmt.Errorf("panic: %v", r))
						slog.Error("jobs: tier1 poll panicked; recovered",
							"company", c.ID, "panic", r, "stack", string(debug.Stack()))
					}
				}()
				if err := ProcessCompany(ctx, db, c.ID, c.AtsProvider, c.BoardToken); err != nil {
					slog.Log(ctx, pollFailureLevel(err), "jobs: tier1 poll error", "company", c.ID, "error", err)
				}
			})
		}()
	}
	wg.Wait()
}

// providerTally counts one sweep's board polls on one ATS provider.
type providerTally struct {
	ok, failed int
	lastError  string
}

func (t *providerTally) fail(message string) {
	t.failed++
	t.lastError = message
}

// recordProviderHealth stamps each ATS provider's jobtrace_source_config row
// after a sweep, so the console can say when its boards last polled. A
// provider records an error only when every one of its boards in the batch
// failed, and at least two did: one dead board in a small provider's slice of
// the rotating batch is the board's problem, shown on the board.
func recordProviderHealth(ctx context.Context, db *database.DB, tallies map[string]*providerTally) {
	for provider, tally := range tallies {
		if tally.ok == 0 && tally.failed == 0 {
			continue
		}
		message := ""
		if tally.ok == 0 && tally.failed >= 2 {
			message = scrubSecrets(fmt.Sprintf("all %d boards polled failed; last: %s", tally.failed, tally.lastError))
		}
		if _, err := db.Pool().Exec(ctx, `
update linear_job.jobtrace_source_config
set last_polled_at = now(),
    last_succeeded_at = case when $2 > 0 then now() else last_succeeded_at end,
    last_error = left($3, 500),
    updated_at = now()
where source = $1 and kind = 'ats'`, provider, tally.ok, message); err != nil {
			slog.Warn("jobs: could not record ATS provider health", "provider", provider, "error", err)
		}
	}
}

// runFastLane polls the boards of companies referenced by an active saved
// search on a shorter cadence than the full sweep. A company enters this lane
// only while a saved search targets it, so the extra poll load stays bounded to
// what users actually watch.
func runFastLane(ctx context.Context, db *database.DB) {
	RefreshSettings(ctx, db)
	companies, err := db.Q.ListFastLaneCompanies(ctx)
	if err != nil {
		slog.Warn("jobs: could not load fast-lane companies", "error", err)
		return
	}
	if len(companies) == 0 {
		return
	}
	if len(companies) > fastLaneBatch {
		companies = companies[:fastLaneBatch]
	}
	disabled := DisabledATSProviders(ctx, db)
	slog.Info("jobs: fast-lane polling subscribed companies", "count", len(companies))

	pacer := newProviderPacer()
	sem := make(chan struct{}, pollConcurrency())
	var wg sync.WaitGroup
	for _, c := range companies {
		if ctx.Err() != nil {
			break
		}
		if disabled[c.AtsProvider] {
			continue
		}
		c := c
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer func() {
				if rec := recover(); rec != nil {
					slog.Error("jobs: fast-lane poll worker panicked; recovered", "company", c.ID, "panic", rec, "stack", string(debug.Stack()))
				}
			}()
			select {
			case sem <- struct{}{}:
				defer func() { <-sem }()
			case <-ctx.Done():
				return
			}
			if !pacer.wait(ctx, c.AtsProvider, 250*time.Millisecond) {
				return
			}
			withCompanyPollLock(ctx, db, c.ID, func() {
				defer func() {
					if r := recover(); r != nil {
						recordPollHealth(context.WithoutCancel(ctx), db, c.ID, fmt.Errorf("panic: %v", r))
						slog.Error("jobs: fast-lane poll panicked; recovered",
							"company", c.ID, "panic", r, "stack", string(debug.Stack()))
					}
				}()
				if err := ProcessCompany(ctx, db, c.ID, c.AtsProvider, c.BoardToken); err != nil {
					slog.Log(ctx, pollFailureLevel(err), "jobs: fast-lane poll error", "company", c.ID, "error", err)
				}
			})
		}()
	}
	wg.Wait()
}

// upstreamStatusError matches the "HTTP 403 from <url>" the board fetchers return.
var upstreamStatusError = regexp.MustCompile(`\bHTTP \d{3} from \S`)

// pollFailureLevel keeps a board's own refusal out of Sentry: Rippling answers
// Railway's egress with 403 on every board, and ProcessCompany already records
// each failure in poll health. Anything else (our database, a parse bug) stays
// a warning.
func pollFailureLevel(err error) slog.Level {
	var netErr net.Error
	switch {
	case err == nil:
		return slog.LevelInfo
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded), errors.As(err, &netErr):
		return slog.LevelInfo
	case upstreamStatusError.MatchString(err.Error()):
		return slog.LevelInfo
	default:
		return slog.LevelWarn
	}
}
