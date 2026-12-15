package ingest

import (
	"context"
	"log/slog"
	"os"
	"strconv"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// defaultUnseenExpiryDays is how long a role may go unseen before ingest
// treats it as closed (env JOBTRACE_UNSEEN_EXPIRY_DAYS).
const defaultUnseenExpiryDays = 21

// UnseenExpiryDays returns the configured unseen-role expiry.
func UnseenExpiryDays() int {
	if v := os.Getenv("JOBTRACE_UNSEEN_EXPIRY_DAYS"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			return n
		}
	}
	return defaultUnseenExpiryDays
}

// sourceAliveSQL is true while a role's board or feed is demonstrably
// alive: the board was polled in the last two days, or, for a feed's
// employer, the feed polled successfully in the last two days and fetched
// something (a parser broken by a feed change "succeeds" with nothing).
const sourceAliveSQL = `case
          when c.auto_created then sc.kind = 'aggregator' and sc.enabled
                               and sc.last_succeeded_at > now() - interval '2 days'
                               and sc.last_error = ''
                               and sc.last_job_count > 0
          else c.poll_enabled
               and coalesce(sc.enabled, true)
               and c.last_polled_at > now() - interval '2 days'
               and coalesce(c.last_poll_status, 'ok') = 'ok'
        end`

// cappedSourceSQL is true for a source that only shows its newest roles: a
// feed whose last poll filled its fetch cap, and Workday, SmartRecruiters,
// Eightfold, Oracle HCM, Amazon and SuccessFactors boards (newest 300 to
// 2,000), and the iCIMS, Phenom and Taleo boards read from one page or a few
// detail pages.
const cappedSourceSQL = `(c.auto_created and sc.last_job_count >= sc.fetch_cap)
          or (not c.auto_created and c.ats_provider in ('workday', 'smartrecruiters', 'eightfold', 'oraclehcm', 'amazon', 'successfactors', 'icims', 'phenom', 'taleo'))`

// ExpireUnseenJobs closes the active roles no source has listed for `days`
// days. A complete board listing marks a closed role gone on the next poll,
// but a feed or a capped board is a partial sample, so a role that left it
// would otherwise stay active forever.
//
// While its source is alive (sourceAliveSQL) such a role is gone, and so is
// an unverified role its revived source still does not list. A capped
// source's role can drop out of the window while still open, so it gets
// three times the limit.
//
// A role whose source is dead, paused, switched off or failing could stay
// active forever with nobody able to re-check it. After twice the limit
// (three times on a capped source) it leaves the active set: gone when its
// board keeps answering 404 or 410 (the board was removed), unverified
// otherwise. A later sighting makes either active again. Employer postings
// (ats_provider 'manual'), Job Companion captures ('extension') and private
// clips are never expired here.
//
// When a cluster's primary leaves the active set, its newest active sibling
// becomes primary and inherits its sightings, first-seen date, match scores,
// saved-search alerts and reports.
func ExpireUnseenJobs(ctx context.Context, db *database.DB, days int) (int64, error) {
	if db == nil || days <= 0 {
		return 0, nil
	}
	tx, err := db.Pool().Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	tag, err := tx.Exec(ctx, `
with expired as (
  update linear_job.jobtrace_jobs j
  set status = 'gone', disappeared_at = now()
  from linear_job.jobtrace_companies c
  left join linear_job.jobtrace_source_config sc
    on sc.source = c.ats_provider
  where c.id = j.company_id
    and c.ats_provider <> 'manual'
    and j.status in ('active', 'unverified')
    and `+sourceAliveSQL+`
    and j.last_seen_at < now() - make_interval(days => case
          when `+cappedSourceSQL+` then $1 * 3
          else $1
        end)
  returning j.id, j.last_seen_at
)
insert into linear_job.jobtrace_events (job_id, kind, payload)
select id, 'disappeared',
       jsonb_build_object('lastSeen', to_char(last_seen_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                          'reason', 'unseen')
from expired`, days)
	if err != nil {
		return 0, err
	}
	stranded, err := tx.Exec(ctx, `
with expired as (
  update linear_job.jobtrace_jobs j
  set status = case
        when not c.auto_created and c.last_poll_status = 'error'
             and c.consecutive_failures >= $2 and coalesce(c.last_error, '') ~ 'HTTP (404|410)([^0-9]|$)'
        then 'gone'
        else 'unverified'
      end,
      disappeared_at = now()
  from linear_job.jobtrace_companies c
  left join linear_job.jobtrace_source_config sc
    on sc.source = c.ats_provider
  where c.id = j.company_id
    and c.ats_provider not in ('manual', 'extension')
    and j.status = 'active'
    and j.owner_profile_id is null
    and not coalesce(`+sourceAliveSQL+`, false)
    and j.last_seen_at < now() - make_interval(days => case
          when coalesce(`+cappedSourceSQL+`, false) then $1 * 3
          else $1 * 2
        end)
  returning j.id, j.last_seen_at, j.status
)
insert into linear_job.jobtrace_events (job_id, kind, payload)
select id, 'disappeared',
       jsonb_build_object('lastSeen', to_char(last_seen_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                          'reason', case status when 'gone' then 'source_removed' else 'source_unverifiable' end,
                          'status', status)
from expired`, days, discoveredBoardFailureLimit)
	if err != nil {
		return 0, err
	}
	if err := promoteSiblingsOfClosedPrimaries(ctx, tx); err != nil {
		return 0, err
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	return tag.RowsAffected() + stranded.RowsAffected(), nil
}

// expireUnseenJobs is the prune loop's pass.
func expireUnseenJobs(ctx context.Context, db *database.DB) {
	n, err := ExpireUnseenJobs(ctx, db, UnseenExpiryDays())
	if err != nil {
		slog.Warn("jobs: unseen-role expiry failed", "error", err)
		return
	}
	if n > 0 {
		slog.Info("jobs: expired unseen roles", "count", n, "days", UnseenExpiryDays())
	}
}
