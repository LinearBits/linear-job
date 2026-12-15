package jobhub

import (
	"context"
	"log/slog"
	"time"

	"github.com/LinearBits/linear-bits/shared/safe"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ingestLeaderLockKey is the Postgres advisory lock the ingest leader holds
// ("JobsIngs"). Only the replica holding it polls ATS boards, embeds jobs and
// runs autopilot, so adding API replicas never multiplies third-party polling
// or AI spend.
const ingestLeaderLockKey int64 = 0x4a6f6273496e6773

const (
	leaderRetryInterval  = time.Minute
	leaderHealthInterval = 30 * time.Second
	leaderProbeTimeout   = 5 * time.Second
)

// runAsLeader runs work for as long as this process holds the session-level
// advisory lock key, and campaigns for it every retry while another replica
// does. Losing the lock connection cancels work and starts a new campaign.
func runAsLeader(ctx context.Context, pool *pgxpool.Pool, key int64, retry time.Duration, work func(context.Context)) {
	for {
		err := leadOnce(ctx, pool, key, work)
		if err != nil && ctx.Err() == nil {
			slog.Warn("jobs: leader lock", "key", key, "error", err)
		}
		if err := safe.SleepContext(ctx, retry); err != nil {
			return
		}
	}
}

// leadOnce takes one connection out of the pool, tries the lock on it and, on
// success, runs work until work returns, ctx ends or the connection fails.
// Closing that connection is what releases the lock, so it never returns to
// the pool still holding it.
func leadOnce(ctx context.Context, pool *pgxpool.Pool, key int64, work func(context.Context)) error {
	lockCtx, stopLock := context.WithTimeout(ctx, leaderProbeTimeout)
	defer stopLock()
	pooled, err := pool.Acquire(lockCtx)
	if err != nil {
		return err
	}
	conn := pooled.Hijack()
	defer func() {
		closeCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = conn.Close(closeCtx)
	}()
	var locked bool
	err = conn.QueryRow(lockCtx, `select pg_try_advisory_lock($1)`, key).Scan(&locked)
	stopLock()
	if err != nil || !locked {
		return err
	}
	slog.Info("jobs: ingest leadership acquired")
	workCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	done := make(chan struct{})
	safe.Go(workCtx, "jobhub.leader.work", func(ctx context.Context) {
		defer close(done)
		work(ctx)
	})
	health := time.NewTicker(leaderHealthInterval)
	defer health.Stop()
	for {
		select {
		case <-done:
			return nil
		case <-ctx.Done():
			cancel()
			<-done
			return nil
		case <-health.C:
			probeCtx, stopProbe := context.WithTimeout(ctx, leaderProbeTimeout)
			err := conn.Ping(probeCtx)
			stopProbe()
			if err != nil {
				cancel()
				<-done
				return err
			}
		}
	}
}
