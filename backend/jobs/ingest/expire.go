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

// ExpireUnseenJobs marks gone the active roles no source has listed for
// `days` days. A complete board listing marks a closed role gone on the next
// poll, but a feed or a capped board (Workday, SmartRecruiters, Eightfold,
// Oracle HCM, Amazon, SuccessFactors) is a partial
// sample, so a role that left it would otherwise stay active forever.
//
// A role only expires while its source is demonstrably alive: the board was
// polled in the last two days, or, for a feed's employer, the feed polled
// successfully in the last two days and fetched something (a parser broken by
// a feed change "succeeds" with nothing). So a pause in ingest, a failing
// board, a broken feed or a feed switched off never closes roles nobody could
// re-check. Employer postings (ats_provider 'manual') are never expired here.
//
// A capped source only shows its newest roles: a feed whose last poll filled
// its fetch cap, and Workday, SmartRecruiters, Eightfold, Oracle HCM, Amazon and
// SuccessFactors boards (newest 300 to 2,000), and the iCIMS, Phenom and
// Taleo boards read from one page or a few detail pages.
// A role there can drop out of the window while still open, so it gets three
// times the limit.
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
    and j.status = 'active'
    and case
          when c.auto_created then sc.kind = 'aggregator' and sc.enabled
                               and sc.last_succeeded_at > now() - interval '2 days'
                               and sc.last_error = ''
                               and sc.last_job_count > 0
          else c.poll_enabled
               and coalesce(sc.enabled, true)
               and c.last_polled_at > now() - interval '2 days'
               and coalesce(c.last_poll_status, 'ok') = 'ok'
        end
    and j.last_seen_at < now() - make_interval(days => case
          when c.auto_created and sc.last_job_count >= sc.fetch_cap then $1 * 3
          when not c.auto_created and c.ats_provider in ('workday', 'smartrecruiters', 'eightfold', 'oraclehcm', 'amazon', 'successfactors', 'icims', 'phenom', 'taleo') then $1 * 3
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
	// Promote active sibling duplicates and migrate provenance whenever a canonical primary expires.
	_, err = tx.Exec(ctx, `
with dead_canon as (
  select id from linear_job.jobtrace_jobs
  where status = 'gone' and not hidden
    and exists (
      select 1 from linear_job.jobtrace_jobs s
      where s.canonical_job_id = jobtrace_jobs.id and s.status = 'active' and not s.hidden
        and s.owner_profile_id is null
    )
), next_canon as (
  select distinct on (s.canonical_job_id)
    s.canonical_job_id as old_id,
    s.id as winner_id
  from linear_job.jobtrace_jobs s
  join dead_canon d on d.id = s.canonical_job_id
  -- As FindReplacementCanonicalSibling: a private clip never parents a cluster.
  where s.status = 'active' and not s.hidden and s.owner_profile_id is null
  order by s.canonical_job_id, s.source_priority desc, length(s.description) desc, s.last_seen_at desc
), upd_jobs as (
  update linear_job.jobtrace_jobs j
  set is_canonical = (j.id = n.winner_id),
      canonical_job_id = case when j.id = n.winner_id then null else n.winner_id end
  from next_canon n
  where j.id = n.old_id or j.canonical_job_id = n.old_id or j.id = n.winner_id
  returning j.id
), ins_sources as (
  insert into linear_job.jobtrace_job_sources
    (canonical_job_id, source_job_id, source, company_name, external_id, apply_url, first_seen_at, last_seen_at)
  select
    n.winner_id, s.source_job_id, s.source, s.company_name, s.external_id, s.apply_url, s.first_seen_at, s.last_seen_at
  from linear_job.jobtrace_job_sources s
  join next_canon n on n.old_id = s.canonical_job_id
  on conflict (canonical_job_id, source_job_id) do update set
    last_seen_at = greatest(jobtrace_job_sources.last_seen_at, excluded.last_seen_at)
  returning id
)
delete from linear_job.jobtrace_job_sources s
using next_canon n
where s.canonical_job_id = n.old_id`)
	if err != nil {
		return 0, err
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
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
