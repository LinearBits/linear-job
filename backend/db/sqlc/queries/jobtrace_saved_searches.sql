-- Saved search subscriptions and their per-(search, job) alert ledger.
-- The projection is kept identical across Create/Get/Update so the repository
-- can reuse one row->domain converter; List adds an aggregate hit count.
-- quiet_start/quiet_end are plain nullable hour-of-day ints (null = never mutes).

-- name: CreateSavedSearch :one
insert into linear_job.jobtrace_saved_searches
  (profile_id, name, filter, resume_id, match_floor, channels, cadence,
   quiet_start, quiet_end, timezone, daily_cap, active, priority_alerts_enabled_at)
values (
  sqlc.arg(profile_id)::uuid,
  sqlc.arg(name),
  sqlc.arg(filter)::jsonb,
  sqlc.narg(resume_id)::uuid,
  sqlc.arg(match_floor),
  sqlc.arg(channels)::text[],
  sqlc.arg(cadence),
  sqlc.narg(quiet_start)::int,
  sqlc.narg(quiet_end)::int,
  sqlc.arg(timezone),
  sqlc.arg(daily_cap),
  sqlc.arg(active),
  sqlc.narg(priority_alerts_enabled_at)::timestamptz
)
returning
  id::text as id,
  profile_id::text as profile_id,
  name,
  filter,
  coalesce(resume_id::text, '')::text as resume_id,
  match_floor,
  channels,
  cadence,
  quiet_start,
  quiet_end,
  timezone,
  daily_cap,
  last_alert_at,
  cursor_at,
  coalesce(cursor_job_id::text, '')::text as cursor_job_id,
  active,
  priority_alerts_enabled_at,
  created_at,
  updated_at;

-- name: GetSavedSearch :one
select
  id::text as id,
  profile_id::text as profile_id,
  name,
  filter,
  coalesce(resume_id::text, '')::text as resume_id,
  match_floor,
  channels,
  cadence,
  quiet_start,
  quiet_end,
  timezone,
  daily_cap,
  last_alert_at,
  cursor_at,
  coalesce(cursor_job_id::text, '')::text as cursor_job_id,
  active,
  priority_alerts_enabled_at,
  created_at,
  updated_at
from linear_job.jobtrace_saved_searches
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid;

-- name: ListSavedSearches :many
-- List with a per-search alert count for the panel's "unseen"/history badge.
select
  s.id::text as id,
  s.profile_id::text as profile_id,
  s.name,
  s.filter,
  coalesce(s.resume_id::text, '')::text as resume_id,
  s.match_floor,
  s.channels,
  s.cadence,
  s.quiet_start,
  s.quiet_end,
  s.timezone,
  s.daily_cap,
  s.last_alert_at,
  s.cursor_at,
  coalesce(s.cursor_job_id::text, '')::text as cursor_job_id,
  s.active,
  s.priority_alerts_enabled_at,
  s.created_at,
  s.updated_at,
  (select count(*) from linear_job.jobtrace_saved_search_hits h where h.search_id = s.id)::bigint as hit_count
from linear_job.jobtrace_saved_searches s
where s.profile_id = sqlc.arg(profile_id)::uuid
order by s.created_at desc;

-- name: UpdateSavedSearch :one
-- Full-row update; the handler fetches, overlays the PATCH, and writes the
-- merged result so partial semantics live in Go rather than in SQL coalesces.
update linear_job.jobtrace_saved_searches set
  name        = sqlc.arg(name),
  filter      = sqlc.arg(filter)::jsonb,
  resume_id   = sqlc.narg(resume_id)::uuid,
  match_floor = sqlc.arg(match_floor),
  channels    = sqlc.arg(channels)::text[],
  cadence     = sqlc.arg(cadence),
  quiet_start = sqlc.narg(quiet_start)::int,
  quiet_end   = sqlc.narg(quiet_end)::int,
  timezone    = sqlc.arg(timezone),
  daily_cap   = sqlc.arg(daily_cap),
  active      = sqlc.arg(active),
  priority_alerts_enabled_at = case
    when sqlc.arg(cadence) <> 'instant' or sqlc.arg(channels)::text[] <> array['inbox']::text[]
      or coalesce(webhook_url, '') <> '' then null
    when not sqlc.arg(priority_alerts_set)::bool then priority_alerts_enabled_at
    when sqlc.narg(priority_alerts_enabled_at)::timestamptz is null then null
    else coalesce(priority_alerts_enabled_at, sqlc.narg(priority_alerts_enabled_at)::timestamptz)
  end,
  updated_at  = now()
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid
returning
  id::text as id,
  profile_id::text as profile_id,
  name,
  filter,
  coalesce(resume_id::text, '')::text as resume_id,
  match_floor,
  channels,
  cadence,
  quiet_start,
  quiet_end,
  timezone,
  daily_cap,
  last_alert_at,
  cursor_at,
  coalesce(cursor_job_id::text, '')::text as cursor_job_id,
  active,
  priority_alerts_enabled_at,
  created_at,
  updated_at;

-- name: DeleteSavedSearch :execrows
delete from linear_job.jobtrace_saved_searches
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid;

-- name: CountSavedSearchesForProfile :one
select count(*)::bigint
from linear_job.jobtrace_saved_searches
where profile_id = sqlc.arg(profile_id)::uuid;

-- name: ListDueSavedSearches :many
-- Every active, alerting search; the dispatcher decides cadence due-ness in Go
-- against last_alert_at so one 5-minute tick serves instant/hourly/daily.
-- Keyset-paginated by id, capped per tick so the query stays bounded as the
-- active-search set grows: the caller resumes from the last id it saw, cycling
-- back to the start once a pass returns fewer than the cap. Ordering by id
-- rather than a due-ness-linked column (last_alert_at, updated_at) is
-- deliberate — those only advance for rows the dispatcher actually finds due,
-- so not-yet-due rows would otherwise pile up at the front and crowd out due
-- ones every tick; a plain id sweep gives every search an equal, bounded-
-- latency turn regardless of cadence.
select
  id::text as id,
  profile_id::text as profile_id,
  name,
  filter,
  coalesce(resume_id::text, '')::text as resume_id,
  match_floor,
  channels,
  cadence,
  quiet_start,
  quiet_end,
  timezone,
  daily_cap,
  last_alert_at,
  cursor_at,
  coalesce(cursor_job_id::text, '')::text as cursor_job_id,
  active,
  priority_alerts_enabled_at,
  created_at,
  updated_at
from linear_job.jobtrace_saved_searches
where active and cadence <> 'off'
  and id > sqlc.arg(cursor)::uuid
order by id asc
limit sqlc.arg(lim)::int;

-- name: ListPrioritySavedSearchChecks :many
select id::text as id, profile_id::text as profile_id
from linear_job.jobtrace_saved_searches
where active and cadence = 'instant' and channels = array['inbox']::text[]
  and priority_alerts_enabled_at is not null and coalesce(webhook_url, '') = ''
  and (priority_alerts_checked_at is null or priority_alerts_checked_at <= sqlc.arg(due_before)::timestamptz)
order by priority_alerts_checked_at asc nulls first, id
limit sqlc.arg(lim)::int;

-- name: ClaimPrioritySavedSearchCheck :execrows
update linear_job.jobtrace_saved_searches
set priority_alerts_checked_at = sqlc.arg(checked_at)::timestamptz
where id = sqlc.arg(id)::uuid
  and active and cadence = 'instant' and channels = array['inbox']::text[]
  and priority_alerts_enabled_at is not null and coalesce(webhook_url, '') = ''
  and (priority_alerts_checked_at is null or priority_alerts_checked_at <= sqlc.arg(due_before)::timestamptz);

-- name: InsertSavedSearchHit :execrows
-- Dedupe first: only a newly inserted row (return value 1) is notifiable.
insert into linear_job.jobtrace_saved_search_hits (search_id, job_id, score)
values (sqlc.arg(search_id)::uuid, sqlc.arg(job_id)::uuid, sqlc.narg(score)::int)
on conflict (search_id, job_id) do nothing;

-- name: InsertPrioritySavedSearchHit :execrows
insert into linear_job.jobtrace_saved_search_hits (search_id, job_id, score, priority_in_app)
values (sqlc.arg(search_id)::uuid, sqlc.arg(job_id)::uuid, sqlc.narg(score)::int, true)
on conflict (search_id, job_id) do nothing;

-- name: CountSavedSearchHitsSince :one
-- Rolling daily-cap accounting per search.
select count(*)::bigint
from linear_job.jobtrace_saved_search_hits
where search_id = sqlc.arg(search_id)::uuid
  and alerted_at >= sqlc.arg(since)::timestamptz;

-- name: MarkSavedSearchAlerted :exec
-- Advance the cadence clock and the watermark. greatest() keeps cursor_at
-- monotonic so a held/empty pass never rewinds it.
update linear_job.jobtrace_saved_searches
set last_alert_at = now(),
    cursor_job_id = case
      when (cursor_at, coalesce(cursor_job_id, '00000000-0000-0000-0000-000000000000'::uuid))
        < (sqlc.arg(cursor_at)::timestamptz, coalesce(sqlc.narg(cursor_job_id)::uuid, '00000000-0000-0000-0000-000000000000'::uuid))
      then sqlc.narg(cursor_job_id)::uuid
      else cursor_job_id
    end,
    cursor_at = greatest(cursor_at, sqlc.arg(cursor_at)::timestamptz),
    updated_at = now()
where id = sqlc.arg(id)::uuid;

-- name: ListActiveSavedSearchCompanies :many
-- Fast-lane input: companies explicitly targeted by an active saved search.
select distinct lower(trim(filter->>'company')) as company
from linear_job.jobtrace_saved_searches
where active and coalesce(trim(filter->>'company'), '') <> '';

-- name: ListActiveSavedSearchResumes :many
-- Résumés referenced by active saved searches — the set to score on ingest so
-- the dispatcher rarely scores inline.
select distinct resume_id::text as resume_id
from linear_job.jobtrace_saved_searches
where active and resume_id is not null;

-- name: ListFastLaneCompanies :many
-- Fast-lane poll set: poll-enabled ATS boards targeted by an active saved
-- search, watched by a user, or never polled yet. Auto-created aggregator
-- companies are excluded because they have no per-company board endpoint.
select c.id::text as id, c.ats_provider, c.board_token
from linear_job.jobtrace_companies c
where c.poll_enabled and not c.auto_created
  and not exists (
    select 1 from linear_job.jobtrace_source_config sc
    where sc.source = c.ats_provider and sc.kind = 'ats' and not sc.enabled
  )
  and (
    c.slug in (
      select lower(trim(s.filter->>'company'))
      from linear_job.jobtrace_saved_searches s
      where s.active and coalesce(trim(s.filter->>'company'), '') <> ''
    )
    or exists (
      select 1 from linear_job.jobtrace_company_watches w
      where w.company_id = c.id and w.active
    )
    or (
      greatest(c.last_polled_at, c.last_attempted_at) < now() - interval '1 hour'
      and exists (
        select 1 from linear_job.jobtrace_company_discovery d
        join linear_job.jobtrace_application_discovery link on link.discovery_id = d.id
        join linear_job.jobtrace_applications a on a.id = link.application_id
        where d.board_id = c.id and d.state = 'watching'
          and a.status in ('saved', 'applied', 'interviewing')
          and a.updated_at > now() - interval '90 days'
      )
    )
    or (c.last_polled_at is null and c.last_attempted_at is null)
  )
-- Least recently tried first so a capped batch rotates through every board;
-- failures move only last_attempted_at, so ordering on last_polled_at alone
-- let failing boards hog the batch.
order by greatest(c.last_polled_at, c.last_attempted_at) asc nulls first, c.id
limit 100;
