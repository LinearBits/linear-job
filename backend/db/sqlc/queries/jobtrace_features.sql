-- Canonical deduplication, source provenance, and 20-feature Jobs queries.

-- name: FindCanonicalDuplicateCandidate :one
select
  j.id::text as id,
  j.company_id::text as company_id,
  j.source_priority,
  j.description,
  j.apply_email,
  j.posted_at,
  j.skills,
  j.sponsorship,
  j.sponsorship_details
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
join linear_job.jobtrace_jobs incoming on incoming.id = sqlc.arg(job_id)::uuid
join linear_job.jobtrace_companies ic on ic.id = incoming.company_id
where j.id <> sqlc.arg(job_id)::uuid
  and j.is_canonical
  -- Distinct requisitions on the same board are separate vacancies, even when
  -- their title/location or a generic application URL happen to match.
  and not exists (
    select 1
    where incoming.company_id = j.company_id
      and incoming.external_id <> '' and j.external_id <> ''
      and incoming.external_id <> j.external_id
  )

  and not j.hidden
  -- A closed posting must never absorb its repost as a hidden child.
  and j.status = 'active'
  -- A member's private extension clip must never parent a public posting.
  and j.owner_profile_id is null
  and not exists (
    select 1 from linear_job.jobtrace_dedupe_exclusions ex
    where ex.job_id_a = least(j.id, sqlc.arg(job_id)::uuid)
      and ex.job_id_b = greatest(j.id, sqlc.arg(job_id)::uuid)
  )
  and (
    (sqlc.arg(canonical_apply_url)::text <> ''
      and j.canonical_apply_url = sqlc.arg(canonical_apply_url)::text
      and lower(trim(j.title)) = lower(trim(incoming.title))
      and (sqlc.arg(posting_apply_url)::bool
        or ((coalesce(c.canonical_company_id, c.id) = coalesce(ic.canonical_company_id, ic.id)
             or lower(trim(c.name)) = lower(trim(ic.name)))
            and (j.location = '' or incoming.location = '' or lower(trim(j.location)) = lower(trim(incoming.location))))))
    or (sqlc.arg(dedupe_fingerprint)::text <> '' and j.dedupe_fingerprint = sqlc.arg(dedupe_fingerprint)::text)
  )
order by
  case when j.canonical_apply_url = sqlc.arg(canonical_apply_url)::text and sqlc.arg(canonical_apply_url)::text <> '' then 0 else 1 end asc,
  case when j.status = 'active' then 0 else 1 end asc,
  j.source_priority desc,
  j.first_seen_at asc
limit 1;

-- name: LockAutomaticJobMerge :many
select id::text
from linear_job.jobtrace_jobs
where id in (sqlc.arg(job_a)::uuid, sqlc.arg(job_b)::uuid)
  and is_canonical and status = 'active' and not hidden and owner_profile_id is null
order by id
for update;

-- name: JobClustersConflict :one
with roots as (
  select id, coalesce(canonical_job_id, id) as root_id
  from linear_job.jobtrace_jobs
  where id in (sqlc.arg(job_a)::uuid, sqlc.arg(job_b)::uuid)
), left_members as (
  select j.id, j.company_id, j.external_id
  from linear_job.jobtrace_jobs j
  join roots r on j.id = r.root_id or j.canonical_job_id = r.root_id
  where r.id = sqlc.arg(job_a)::uuid
), right_members as (
  select j.id, j.company_id, j.external_id
  from linear_job.jobtrace_jobs j
  join roots r on j.id = r.root_id or j.canonical_job_id = r.root_id
  where r.id = sqlc.arg(job_b)::uuid
)
select exists (
  select 1
  from left_members a cross join right_members b
  where a.id <> b.id
    and ((a.company_id = b.company_id
          and a.external_id <> '' and b.external_id <> '' and a.external_id <> b.external_id)
      or exists (
        select 1 from linear_job.jobtrace_dedupe_exclusions ex
        where ex.job_id_a = least(a.id, b.id) and ex.job_id_b = greatest(a.id, b.id)
      ))
);

-- name: MergeJobRichFieldsToCanonical :exec
-- The surviving posting takes the earlier first sighting and posting date
-- only from a copy of the same posting (the same canonical apply URL) or a
-- source at least as trusted, so a merge never restarts its age clock, and
-- an old aggregator copy never ages a live employer posting. link_out
-- travels with whichever description wins; work_restrictions keeps both
-- rows'.
with pay_choice as (
  select salary_min is null and salary_max is null and comp_min is null and comp_max is null as use_source_pay
  from linear_job.jobtrace_jobs
  where id = sqlc.arg(winner_id)::uuid
), date_choice as (
  select (s.canonical_apply_url <> '' and s.canonical_apply_url = w.canonical_apply_url)
         or s.source_priority >= w.source_priority as take_earliest
  from linear_job.jobtrace_jobs w, linear_job.jobtrace_jobs s
  where w.id = sqlc.arg(winner_id)::uuid and s.id = sqlc.arg(source_id)::uuid
)
update linear_job.jobtrace_jobs as target
set description = case
      when length(src.description) > length(target.description) then src.description
      else target.description
    end,
    link_out = case
      when length(src.description) > length(target.description) then src.link_out
      else target.link_out
    end,
    link_out_url = case
      when length(src.description) > length(target.description) then src.link_out_url
      else target.link_out_url
    end,
    work_restrictions = array(
      select distinct r from unnest(target.work_restrictions || src.work_restrictions) as r order by r
    ),
    location = case
      when (trim(target.location) = '' or lower(trim(target.location)) in ('remote', 'anywhere'))
        and trim(src.location) <> ''
        and length(trim(src.location)) > length(trim(target.location))
      then src.location
      else target.location
    end,
    remote = (target.remote or src.remote),
    posted_at = case when date_choice.take_earliest then least(target.posted_at, src.posted_at) else target.posted_at end,
    first_seen_at = case when date_choice.take_earliest then least(target.first_seen_at, src.first_seen_at) else target.first_seen_at end,
    apply_email = case when target.apply_email <> '' then target.apply_email else src.apply_email end,
    skills = case
      when array_length(src.skills, 1) > 0 then (
        select coalesce(array_agg(distinct s order by s), '{}'::text[])
        from unnest(target.skills || src.skills) as s
      )
      else target.skills
    end,
    benefits = case
      when array_length(src.benefits, 1) > 0 then (
        select coalesce(array_agg(distinct b order by b), '{}'::text[])
        from unnest(target.benefits || src.benefits) as b
      )
      else target.benefits
    end,
    sponsorship = coalesce(target.sponsorship, src.sponsorship),
    sponsorship_details = case when target.sponsorship_details <> '' then target.sponsorship_details else src.sponsorship_details end,
    salary_min = case when pay_choice.use_source_pay then src.salary_min else target.salary_min end,
    salary_max = case when pay_choice.use_source_pay then src.salary_max else target.salary_max end,
    salary_currency = case when pay_choice.use_source_pay then src.salary_currency else target.salary_currency end,
    comp_min = case when pay_choice.use_source_pay then src.comp_min else target.comp_min end,
    comp_max = case when pay_choice.use_source_pay then src.comp_max else target.comp_max end,
    comp_currency = case when pay_choice.use_source_pay then src.comp_currency else target.comp_currency end,
    comp_unit = case when pay_choice.use_source_pay then src.comp_unit else target.comp_unit end,
    comp_source = case when pay_choice.use_source_pay then src.comp_source else target.comp_source end,
    work_mode = case when target.work_mode <> '' then target.work_mode else src.work_mode end,
    employment_type = case when target.employment_type <> '' then target.employment_type else src.employment_type end,
    seniority = case when target.seniority <> '' then target.seniority else src.seniority end,
    department = case when target.department <> '' then target.department else src.department end,
    industry = case when target.industry <> '' then target.industry else src.industry end,
    company_size = case when target.company_size <> '' then target.company_size else src.company_size end,
    latitude = coalesce(target.latitude, src.latitude),
    longitude = coalesce(target.longitude, src.longitude),
    geocoded_at = case when target.latitude is not null then target.geocoded_at else coalesce(src.geocoded_at, target.geocoded_at) end,
    geocode_status = case when target.latitude is not null then target.geocode_status when src.latitude is not null then src.geocode_status else target.geocode_status end,
    role_category = case
      when target.role_category <> '' and target.role_category <> 'other' then target.role_category
      when src.role_category <> '' then src.role_category
      else target.role_category
    end,
    last_seen_at = greatest(target.last_seen_at, src.last_seen_at)
from linear_job.jobtrace_jobs as src cross join pay_choice cross join date_choice
where target.id = sqlc.arg(winner_id)::uuid
  and src.id = sqlc.arg(source_id)::uuid;

-- name: RepointJobIdentity :exec
-- A single explicit merge and a full expiry pass both supply old/winner pairs.
-- Keep only the surviving alert ledger entry so the daily cap counts a delivery once.
with dead_canon as (
  select id, first_seen_at, posted_at, source_priority, canonical_apply_url from linear_job.jobtrace_jobs
  where sqlc.arg(promote_closed)::boolean and status <> 'active' and not hidden
    and exists (
      select 1 from linear_job.jobtrace_jobs s
      where s.canonical_job_id = jobtrace_jobs.id and s.status = 'active' and not s.hidden
        and s.owner_profile_id is null
    )
), replacements as (
  select distinct on (s.canonical_job_id)
    s.canonical_job_id as old_id,
    s.id as winner_id,
    case when (d.canonical_apply_url <> '' and d.canonical_apply_url = s.canonical_apply_url)
              or d.source_priority >= s.source_priority
         then d.first_seen_at end as old_first_seen_at,
    case when (d.canonical_apply_url <> '' and d.canonical_apply_url = s.canonical_apply_url)
              or d.source_priority >= s.source_priority
         then d.posted_at end as old_posted_at
  from linear_job.jobtrace_jobs s
  join dead_canon d on d.id = s.canonical_job_id
  -- As FindReplacementCanonicalSibling: a private clip never parents a cluster.
  where s.status = 'active' and not s.hidden and s.owner_profile_id is null
  order by s.canonical_job_id, s.source_priority desc, length(s.description) desc, s.last_seen_at desc
), next_canon as (
  select old_id, winner_id, old_first_seen_at, old_posted_at from replacements
  union all
  select sqlc.arg(old_id)::uuid, sqlc.arg(winner_id)::uuid, null::timestamptz, null::timestamptz
  where not sqlc.arg(promote_closed)::boolean and sqlc.arg(old_id)::uuid <> sqlc.arg(winner_id)::uuid
), upd_jobs as (
  update linear_job.jobtrace_jobs j
  set is_canonical = (j.id = n.winner_id),
      canonical_job_id = case when j.id = n.winner_id then null else n.winner_id end,
      first_seen_at = case when j.id = n.winner_id then least(j.first_seen_at, n.old_first_seen_at) else j.first_seen_at end,
      posted_at = case when j.id = n.winner_id then least(j.posted_at, n.old_posted_at) else j.posted_at end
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
), moved_scores as (
  insert into linear_job.jobtrace_match_scores
    (resume_id, job_id, score, skill_score, role_score, verdict, confidence, requirement_count,
     matched_skills, missing_skills, scored_at, vector_score, scorer_version)
  select m.resume_id, n.winner_id, m.score, m.skill_score, m.role_score, m.verdict, m.confidence,
         m.requirement_count, m.matched_skills, m.missing_skills, m.scored_at, m.vector_score, m.scorer_version
  from linear_job.jobtrace_match_scores m
  join next_canon n on n.old_id = m.job_id
  on conflict (resume_id, job_id) do nothing
), dropped_scores as (
  delete from linear_job.jobtrace_match_scores m
  using next_canon n
  where m.job_id = n.old_id
), moved_hits as (
  insert into linear_job.jobtrace_saved_search_hits (search_id, job_id, score, alerted_at, priority_in_app)
  select h.search_id, n.winner_id, h.score, h.alerted_at, h.priority_in_app
  from linear_job.jobtrace_saved_search_hits h
  join next_canon n on n.old_id = h.job_id
  on conflict (search_id, job_id) do nothing
), dropped_hits as (
  delete from linear_job.jobtrace_saved_search_hits h
  using next_canon n
  where h.job_id = n.old_id
), moved_reports as (
  insert into linear_job.jobtrace_job_reports (job_id, profile_id, reason, details, created_at)
  select n.winner_id, r.profile_id, r.reason, r.details, r.created_at
  from linear_job.jobtrace_job_reports r
  join next_canon n on n.old_id = r.job_id
  on conflict (job_id, profile_id) do nothing
)
delete from linear_job.jobtrace_job_sources s
using next_canon n
where s.canonical_job_id = n.old_id;

-- name: UpsertJobSourceSighting :exec
insert into linear_job.jobtrace_job_sources
  (canonical_job_id, source_job_id, source, company_name, external_id, apply_url, first_seen_at, last_seen_at)
values (
  sqlc.arg(canonical_job_id)::uuid,
  sqlc.arg(source_job_id)::uuid,
  sqlc.arg(source),
  sqlc.arg(company_name),
  sqlc.arg(external_id),
  sqlc.arg(apply_url),
  now(),
  now()
)
on conflict (canonical_job_id, source_job_id) do update
  set source = excluded.source,
      company_name = excluded.company_name,
      apply_url = excluded.apply_url,
      last_seen_at = now();

-- name: ListJobSourceSightings :many
select
  js.id,
  js.canonical_job_id::text,
  js.source_job_id::text,
  js.source,
  js.company_name,
  js.external_id,
  js.apply_url,
  js.first_seen_at,
  js.last_seen_at,
  j.status as job_status,
  j.hidden
from linear_job.jobtrace_job_sources js
join linear_job.jobtrace_jobs j on j.id = js.source_job_id
where js.canonical_job_id = sqlc.arg(canonical_job_id)::uuid
order by j.source_priority desc, js.last_seen_at desc;

-- name: FindReplacementCanonicalSibling :one
select id::text as id
from linear_job.jobtrace_jobs
where canonical_job_id = sqlc.arg(gone_id)::uuid
  and status = 'active'
  and not hidden
  and owner_profile_id is null
order by source_priority desc, length(description) desc, last_seen_at desc
limit 1;

-- name: ResolveCanonicalJobID :one
select coalesce(canonical_job_id, id)::text as canonical_id
from linear_job.jobtrace_jobs
where id = sqlc.arg(job_id)::uuid;

-- name: ListSimilarJobtraceJobs :many
with target as (
  select
    coalesce(j0.canonical_job_id, j0.id) as cid,
    j0.role_category,
    j0.skills,
    j0.country,
    j0.remote,
    j0.seniority
  from linear_job.jobtrace_jobs j0
  where j0.id = sqlc.arg(job_id)::uuid
  limit 1
)
select
  j.id::text,
  j.company_id::text,
  c.name as company_name,
  c.slug as company_slug,
  c.ats_provider as company_ats_provider,
  c.logo_url as company_logo_url,
  j.title,
  j.location,
  j.remote,
  j.department,
  j.role_category,
  j.seniority,
  j.salary_min,
  j.salary_max,
  j.salary_currency,
  j.apply_url,
  j.ghost_score,
  j.skills,
  j.posted_at,
  j.first_seen_at
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
join target t on j.id <> t.cid
where j.status = 'active'
  and not j.hidden
  and j.is_canonical
  and j.owner_profile_id is null
  and (
    j.role_category = t.role_category
    or j.skills && t.skills
  )
order by
  (not (least(j.posted_at, j.first_seen_at) > now() - interval '720 hours'
    or (least(j.posted_at, j.first_seen_at) > now() - interval '2160 hours'
      and j.last_seen_at between now() - interval '48 hours' and now()
      and j.last_seen_at >= j.first_seen_at + interval '168 hours'))) asc nulls first,
  (case when j.role_category = t.role_category then 20 else 0 end
   + coalesce(array_length(array(select unnest(j.skills) intersect select unnest(t.skills)), 1), 0) * 10
   + case when j.country = t.country then 5 else 0 end
   + case when j.remote = t.remote then 3 else 0 end
   + case when j.seniority <> '' and j.seniority = t.seniority then 4 else 0 end) desc,
  j.ghost_score asc,
  j.first_seen_at desc,
  j.id
limit sqlc.arg(lim)::int;

-- Bookmarks CRUD
-- name: UpsertJobBookmark :one
insert into linear_job.jobtrace_bookmarks (profile_id, job_id, collection, note, priority)
values (sqlc.arg(profile_id)::uuid, sqlc.arg(job_id)::uuid, sqlc.arg(collection), sqlc.arg(note), sqlc.arg(priority))
on conflict (profile_id, job_id) do update
  set collection = excluded.collection,
      note = excluded.note,
      priority = excluded.priority,
      updated_at = now()
returning id::text, profile_id::text, job_id::text, collection, note, priority, created_at, updated_at;

-- name: DeleteJobBookmark :execrows
delete from linear_job.jobtrace_bookmarks
where profile_id = sqlc.arg(profile_id)::uuid and job_id = sqlc.arg(job_id)::uuid;

-- name: ListJobBookmarks :many
select
  b.id::text,
  b.profile_id::text,
  b.job_id::text,
  b.collection,
  b.note,
  b.priority,
  b.created_at,
  b.updated_at,
  j.title,
  c.name as company_name,
  c.slug as company_slug,
  c.logo_url as company_logo_url,
  j.location,
  j.remote,
  j.status as job_status,
  j.apply_url,
  j.salary_min,
  j.salary_max,
  j.salary_currency,
  j.role_category
from linear_job.jobtrace_bookmarks b
join linear_job.jobtrace_jobs j on j.id = b.job_id
join linear_job.jobtrace_companies c on c.id = j.company_id
where b.profile_id = sqlc.arg(profile_id)::uuid
  and not j.hidden
  and (j.owner_profile_id is null or j.owner_profile_id = b.profile_id)
  and (sqlc.arg(collection)::text = '' or b.collection = sqlc.arg(collection)::text)
order by b.priority desc, b.updated_at desc, b.id desc
limit sqlc.arg(lim)::int offset sqlc.arg(off)::int;

-- Mutes CRUD
-- name: UpsertJobMute :one
insert into linear_job.jobtrace_mutes (profile_id, kind, target_id, target_value, reason)
values (sqlc.arg(profile_id)::uuid, sqlc.arg(kind), sqlc.narg(target_id)::uuid, sqlc.arg(target_value), sqlc.arg(reason))
on conflict (profile_id, kind, coalesce(target_id::text, lower(target_value))) do update
  set reason = excluded.reason
returning id::text, profile_id::text, kind, coalesce(target_id::text, '')::text as target_id, target_value, reason, created_at;

-- name: DeleteJobMute :execrows
delete from linear_job.jobtrace_mutes
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid;

-- name: ListJobMutes :many
select id::text, profile_id::text, kind, coalesce(target_id::text, '')::text as target_id, target_value, reason, created_at
from linear_job.jobtrace_mutes
where profile_id = sqlc.arg(profile_id)::uuid
order by created_at desc
limit 500;

-- Application Events & Follow-Up Reminders
-- name: InsertApplicationEvent :one
insert into linear_job.jobtrace_application_events
  (application_id, profile_id, kind, from_status, to_status, note, due_at)
values (
  sqlc.arg(application_id)::uuid,
  sqlc.arg(profile_id)::uuid,
  sqlc.arg(kind),
  sqlc.arg(from_status),
  sqlc.arg(to_status),
  sqlc.arg(note),
  sqlc.narg(due_at)::timestamptz
)
returning id::text, application_id::text, profile_id::text, kind, from_status, to_status, note, due_at, completed_at, created_at;

-- name: ListApplicationEvents :many
select id::text, application_id::text, profile_id::text, kind, from_status, to_status, note, due_at, completed_at, created_at
from linear_job.jobtrace_application_events
where application_id = sqlc.arg(application_id)::uuid and profile_id = sqlc.arg(profile_id)::uuid
order by created_at desc
limit 100;

-- name: CompleteApplicationReminder :execrows
update linear_job.jobtrace_application_events
set completed_at = now()
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid and kind = 'reminder'
  and completed_at is null;

-- name: ListDueApplicationReminders :many
select
  e.id::text,
  e.application_id::text,
  e.note,
  e.due_at,
  e.completed_at,
  e.created_at,
  a.job_title,
  a.job_company,
  a.status as application_status
from linear_job.jobtrace_application_events e
join linear_job.jobtrace_applications a on a.id = e.application_id
where e.profile_id = sqlc.arg(profile_id)::uuid
  and e.kind = 'reminder'
  and e.completed_at is null
order by e.due_at asc nulls last, e.created_at desc
limit 100;

-- name: ListStaleApplicationsForNudge :many
select
  a.id::text as application_id,
  a.job_title,
  a.job_company,
  a.status,
  a.updated_at,
  coalesce(a.pipeline_activity_at,a.applied_at,a.created_at) as stage_since
from linear_job.jobtrace_applications a
where a.profile_id = sqlc.arg(profile_id)::uuid
  and a.status in ('applied', 'interviewing')
  and coalesce(a.pipeline_activity_at,a.applied_at,a.created_at) <= now() - make_interval(days => sqlc.arg(quiet_days)::int)
order by stage_since asc
limit 50;

-- Offers CRUD
-- name: CreateJobOffer :one
insert into linear_job.jobtrace_offers
  (profile_id, application_id, company_name, role_title, currency, base_salary, annual_bonus_pct, sign_on_bonus, equity_total, equity_vest_years, benefits_annual, pto_days, remote, location, status, notes, expires_at)
values (
  sqlc.arg(profile_id)::uuid, sqlc.narg(application_id)::uuid, sqlc.arg(company_name), sqlc.arg(role_title),
  sqlc.arg(currency), sqlc.arg(base_salary), sqlc.arg(annual_bonus_pct), sqlc.arg(sign_on_bonus),
  sqlc.arg(equity_total), sqlc.arg(equity_vest_years), sqlc.arg(benefits_annual), sqlc.arg(pto_days),
  sqlc.arg(remote), sqlc.arg(location), sqlc.arg(status), sqlc.arg(notes), sqlc.narg(expires_at)::timestamptz
)
returning id::text, profile_id::text, coalesce(application_id::text, '')::text as application_id,
  company_name, role_title, currency, base_salary, annual_bonus_pct::float8, sign_on_bonus,
  equity_total, equity_vest_years, benefits_annual, pto_days, remote, location, status, notes, expires_at, created_at, updated_at;

-- name: ListJobOffers :many
select
  id::text, profile_id::text, coalesce(application_id::text, '')::text as application_id,
  company_name, role_title, currency, base_salary, annual_bonus_pct::float8, sign_on_bonus,
  equity_total, equity_vest_years, benefits_annual, pto_days, remote, location, status, notes, expires_at, created_at, updated_at
from linear_job.jobtrace_offers
where profile_id = sqlc.arg(profile_id)::uuid
order by updated_at desc
limit 500;

-- name: UpdateJobOffer :one
update linear_job.jobtrace_offers
set company_name = coalesce(sqlc.narg(company_name), company_name),
    role_title = coalesce(sqlc.narg(role_title), role_title),
    currency = coalesce(sqlc.narg(currency), currency),
    base_salary = coalesce(sqlc.narg(base_salary)::int, base_salary),
    annual_bonus_pct = coalesce(sqlc.narg(annual_bonus_pct)::numeric, annual_bonus_pct),
    sign_on_bonus = coalesce(sqlc.narg(sign_on_bonus)::int, sign_on_bonus),
    equity_total = coalesce(sqlc.narg(equity_total)::int, equity_total),
    equity_vest_years = coalesce(sqlc.narg(equity_vest_years)::smallint, equity_vest_years),
    benefits_annual = coalesce(sqlc.narg(benefits_annual)::int, benefits_annual),
    pto_days = coalesce(sqlc.narg(pto_days)::smallint, pto_days),
    remote = coalesce(sqlc.narg(remote)::bool, remote),
    location = coalesce(sqlc.narg(location), location),
    status = coalesce(sqlc.narg(status), status),
    notes = coalesce(sqlc.narg(notes), notes),
    updated_at = now()
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid
returning id::text, profile_id::text, coalesce(application_id::text, '')::text as application_id,
  company_name, role_title, currency, base_salary, annual_bonus_pct::float8, sign_on_bonus,
  equity_total, equity_vest_years, benefits_annual, pto_days, remote, location, status, notes, expires_at, created_at, updated_at;

-- name: DeleteJobOffer :execrows
delete from linear_job.jobtrace_offers
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid;

-- Interview Prep Notes & Debriefs
-- name: CreateInterviewPrepNote :one
insert into linear_job.jobtrace_interview_prep_notes
  (profile_id, application_id, round_name, round_type, scheduled_at, interviewers, questions_asked, notes, rating, outcome)
values (
  sqlc.arg(profile_id)::uuid, sqlc.arg(application_id)::uuid, sqlc.arg(round_name), sqlc.arg(round_type),
  sqlc.narg(scheduled_at)::timestamptz, sqlc.arg(interviewers), sqlc.arg(questions_asked), sqlc.arg(notes),
  sqlc.narg(rating)::smallint, sqlc.arg(outcome)
)
returning id::text, profile_id::text, application_id::text, round_name, round_type, scheduled_at,
  interviewers, questions_asked, notes, rating, outcome, created_at, updated_at;

-- name: ListInterviewPrepNotes :many
select id::text, profile_id::text, application_id::text, round_name, round_type, scheduled_at,
  interviewers, questions_asked, notes, rating, outcome, created_at, updated_at
from linear_job.jobtrace_interview_prep_notes
where profile_id = sqlc.arg(profile_id)::uuid
  and (sqlc.narg(application_id)::uuid is null or application_id = sqlc.narg(application_id)::uuid)
order by coalesce(scheduled_at, created_at) desc
limit 500;

-- name: UpdateInterviewPrepNote :one
update linear_job.jobtrace_interview_prep_notes
set round_name = coalesce(sqlc.narg(round_name), round_name),
    round_type = coalesce(sqlc.narg(round_type), round_type),
    scheduled_at = coalesce(sqlc.narg(scheduled_at)::timestamptz, scheduled_at),
    interviewers = coalesce(sqlc.narg(interviewers), interviewers),
    questions_asked = coalesce(sqlc.narg(questions_asked), questions_asked),
    notes = coalesce(sqlc.narg(notes), notes),
    rating = coalesce(sqlc.narg(rating)::smallint, rating),
    outcome = coalesce(sqlc.narg(outcome), outcome),
    updated_at = now()
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid
returning id::text, profile_id::text, application_id::text, round_name, round_type, scheduled_at,
  interviewers, questions_asked, notes, rating, outcome, created_at, updated_at;

-- name: DeleteInterviewPrepNote :execrows
delete from linear_job.jobtrace_interview_prep_notes
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid;

-- Company Watchlist
-- name: UpsertCompanyWatch :one
insert into linear_job.jobtrace_company_watches (profile_id, company_id, role_categories, remote_only, keyword, active)
values (sqlc.arg(profile_id)::uuid, sqlc.arg(company_id)::uuid, sqlc.arg(role_categories)::text[], sqlc.arg(remote_only), sqlc.arg(keyword), true)
on conflict (profile_id, company_id) do update
  set role_categories = excluded.role_categories,
      remote_only = excluded.remote_only,
      keyword = excluded.keyword,
      active = true
returning id::text, profile_id::text, company_id::text, role_categories, remote_only, keyword, active, last_notified_at, created_at;

-- name: ListCompanyWatches :many
select
  w.id::text, w.profile_id::text, w.company_id::text,
  c.name as company_name, c.slug as company_slug, c.logo_url as company_logo_url,
  w.role_categories, w.remote_only, w.keyword, w.active, w.last_notified_at, w.created_at,
  -- Public roles only: another member's private clip on this board is not an opening.
  (select count(*)::int from linear_job.jobtrace_jobs j where j.company_id = w.company_id and j.status = 'active' and not j.hidden and j.is_canonical and j.owner_profile_id is null) as active_jobs,
  -- The directory card the watch belongs to (migration 444): watches on two
  -- boards of one employer are one watched company.
  linear_job.jobtrace_board_employer(w.company_id)::text as employer_id
from linear_job.jobtrace_company_watches w
join linear_job.jobtrace_companies c on c.id = w.company_id
where w.profile_id = sqlc.arg(profile_id)::uuid
order by w.created_at desc;

-- name: DeleteCompanyWatch :execrows
delete from linear_job.jobtrace_company_watches
where profile_id = sqlc.arg(profile_id)::uuid and company_id = sqlc.arg(company_id)::uuid;

-- Company Suggestions
-- name: CreateCompanySuggestion :one
insert into linear_job.jobtrace_company_suggestions
  (profile_id, company_name, careers_url, detected_provider, detected_token, status, notes, promoted_company_id, live_job_count, discovery_summary)
values (
  sqlc.arg(profile_id)::uuid,
  sqlc.arg(company_name),
  sqlc.arg(careers_url),
  sqlc.arg(detected_provider),
  sqlc.arg(detected_token),
  sqlc.arg(status),
  sqlc.arg(notes),
  sqlc.narg(promoted_company_id)::uuid,
  sqlc.arg(live_job_count),
  sqlc.arg(discovery_summary)
)
returning id::text, profile_id::text, company_name, careers_url, detected_provider, detected_token, status, notes, coalesce(promoted_company_id::text, '')::text as promoted_company_id, live_job_count, discovery_summary, created_at, reviewed_at;

-- name: ListCompanySuggestionsForProfile :many
select id::text, profile_id::text, company_name, careers_url, detected_provider, detected_token, status, notes, coalesce(promoted_company_id::text, '')::text as promoted_company_id, live_job_count, discovery_summary, created_at, reviewed_at
from linear_job.jobtrace_company_suggestions
where profile_id = sqlc.arg(profile_id)::uuid
order by created_at desc
limit 50;

-- name: ListCompanySuggestionsAdmin :many
select
  s.id::text, s.profile_id::text, s.company_name, s.careers_url,
  s.detected_provider, s.detected_token, s.status, s.notes,
  coalesce(s.promoted_company_id::text, '')::text as promoted_company_id,
  s.live_job_count, s.discovery_summary, s.created_at, s.reviewed_at
from linear_job.jobtrace_company_suggestions s
where (sqlc.arg(status_filter)::text = '' or s.status = sqlc.arg(status_filter)::text)
order by
  case when s.status = 'pending' then 0 else 1 end asc,
  s.created_at desc,
  s.id
limit sqlc.arg(page_limit)::int offset sqlc.arg(page_offset)::int;

-- name: GetCompanySuggestionByID :one
select id::text, profile_id::text, company_name, careers_url, detected_provider, detected_token, status, notes, coalesce(promoted_company_id::text, '')::text as promoted_company_id, live_job_count, discovery_summary, created_at, reviewed_at
from linear_job.jobtrace_company_suggestions
where id = sqlc.arg(id)::uuid;

-- name: ReviewCompanySuggestion :one
update linear_job.jobtrace_company_suggestions
set status = sqlc.arg(status),
    detected_provider = coalesce(nullif(sqlc.arg(detected_provider)::text, ''), detected_provider),
    detected_token = coalesce(nullif(sqlc.arg(detected_token)::text, ''), detected_token),
    promoted_company_id = sqlc.narg(promoted_company_id)::uuid,
    live_job_count = coalesce(sqlc.narg(live_job_count)::int, live_job_count),
    discovery_summary = coalesce(nullif(sqlc.arg(discovery_summary)::text, ''), discovery_summary),
    notes = case when sqlc.arg(notes)::text <> '' then sqlc.arg(notes)::text else notes end,
    reviewed_at = now()
where id = sqlc.arg(id)::uuid and jobtrace_company_suggestions.status = 'pending'
returning id::text, profile_id::text, company_name, careers_url, detected_provider, detected_token, status, notes, coalesce(promoted_company_id::text, '')::text as promoted_company_id, live_job_count, discovery_summary, created_at, reviewed_at;

-- Ingest Health Telemetry
-- name: InsertSourceHealthLog :exec
insert into linear_job.jobtrace_source_health_log
  (source, fetched_count, kept_count, skipped_count, merged_duplicate_count, duration_ms, error_message)
values (sqlc.arg(source), sqlc.arg(fetched_count), sqlc.arg(kept_count), sqlc.arg(skipped_count), sqlc.arg(merged_duplicate_count), sqlc.arg(duration_ms), sqlc.arg(error_message));

-- name: ListSourceHealthSummary :many
select
  source,
  count(*)::int as runs_24h,
  count(*) filter (where error_message <> '')::int as error_runs_24h,
  coalesce(sum(fetched_count), 0)::int as fetched_24h,
  coalesce(sum(kept_count), 0)::int as kept_24h,
  coalesce(sum(merged_duplicate_count), 0)::int as merged_24h,
  coalesce(avg(duration_ms), 0)::int as avg_duration_ms,
  max(polled_at) as last_polled_at
from linear_job.jobtrace_source_health_log
where polled_at >= now() - interval '24 hours'
group by source
order by kept_24h desc, source asc;

-- Saved Search Feed Token / Webhook
-- name: UpdateSavedSearchFeedSettings :one
update linear_job.jobtrace_saved_searches
-- keep_existing leaves a live token alone so a webhook-only save doesn't
-- break subscribers' feed URLs; an explicit rotate or disable replaces it.
set feed_token = case when sqlc.arg(keep_existing)::boolean and feed_token <> ''
                      then feed_token else sqlc.arg(feed_token) end,
    webhook_url = sqlc.arg(webhook_url),
    priority_alerts_enabled_at = case when sqlc.arg(webhook_url) = '' then priority_alerts_enabled_at else null end,
    updated_at = now()
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid
returning id::text, feed_token, webhook_url;

-- name: GetSavedSearchByFeedToken :one
select s.id::text as id, s.profile_id::text as profile_id, s.name, s.filter, coalesce(s.resume_id::text, '')::text as resume_id, s.match_floor
from linear_job.jobtrace_saved_searches s
join public.profiles p on p.id = s.profile_id
where s.feed_token = sqlc.arg(feed_token)
  and s.feed_token <> ''
  and p.account_status <> 'suspended'
  and not p.is_anonymous;

-- name: DeleteDedupeExclusion :exec
delete from linear_job.jobtrace_dedupe_exclusions
where job_id_a = least(sqlc.arg(job_id_1)::uuid, sqlc.arg(job_id_2)::uuid)
  and job_id_b = greatest(sqlc.arg(job_id_1)::uuid, sqlc.arg(job_id_2)::uuid);

-- name: DetachJobFromCanonical :exec
update linear_job.jobtrace_jobs
set is_canonical = true,
    canonical_job_id = null
where id = sqlc.arg(child_id)::uuid;

-- name: ListSameEmployerCanonicalJobs :many
select
  j.id::text as id,
  j.company_id::text as company_id,
  j.title,
  j.location,
  j.remote,
  j.source_priority,
  j.first_seen_at
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies jc on jc.id = j.company_id
where j.id <> sqlc.arg(job_id)::uuid
  and j.is_canonical
  -- Distinct requisitions on the same board are separate vacancies, even when
  -- their title/location or a generic application URL happen to match.
  and not exists (
    select 1 from linear_job.jobtrace_jobs incoming
    where incoming.id = sqlc.arg(job_id)::uuid
      and incoming.company_id = j.company_id
      and incoming.external_id <> '' and j.external_id <> ''
      and incoming.external_id <> j.external_id
  )

  and j.status = 'active'
  and not j.hidden
  and j.owner_profile_id is null
  and not exists (
    select 1 from linear_job.jobtrace_dedupe_exclusions ex
    where ex.job_id_a = least(j.id, sqlc.arg(job_id)::uuid)
      and ex.job_id_b = greatest(j.id, sqlc.arg(job_id)::uuid)
  )
  and (
    j.company_id = sqlc.arg(company_id)::uuid
    or (sqlc.narg(canonical_company_id)::uuid is not null and jc.canonical_company_id = sqlc.narg(canonical_company_id)::uuid)
  )
order by j.source_priority desc, j.first_seen_at asc
limit 40;

-- name: ListDuplicateJobClusters :many
select
  p.id::text as canonical_id,
  p.title,
  p.location,
  p.remote,
  p.apply_url,
  p.source_priority,
  c.id::text as company_id,
  c.name as company_name,
  c.ats_provider as primary_provider,
  count(dup.id)::int as duplicate_count,
  exists (
    select 1 from linear_job.jobtrace_jobs member
    where (member.id=p.id or member.canonical_job_id=p.id) and member.external_id<>''
    group by member.company_id having count(distinct member.external_id)>1
  ) as requisition_conflict,
  coalesce(array_agg(distinct dc.ats_provider) filter (where dc.ats_provider is not null), '{}'::text[])::text[] as duplicate_providers
from linear_job.jobtrace_jobs p
join linear_job.jobtrace_companies c on c.id = p.company_id
join linear_job.jobtrace_jobs dup on dup.canonical_job_id = p.id
join linear_job.jobtrace_companies dc on dc.id = dup.company_id
where p.is_canonical
  and not p.hidden
  and p.status = 'active'
group by p.id, c.id
order by requisition_conflict desc, duplicate_count desc, p.last_seen_at desc
limit sqlc.arg(row_limit);
