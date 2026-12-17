-- name: ListJobtraceCompanies :many
select
  c.id::text,
  c.name,
  c.slug,
  c.ats_provider,
  c.board_token,
  c.poll_enabled,
  c.auto_created,
  c.logo_url,
  c.last_polled_at,
  c.created_at,
  count(j.id) filter (where j.status = 'active' and not j.hidden)::int as active_job_count,
  coalesce(c.last_poll_status, '')::text as last_poll_status,
  coalesce(c.last_error, '')::text as last_error,
  c.consecutive_failures,
  c.last_listing_complete
from linear_job.jobtrace_companies c
left join linear_job.jobtrace_jobs j on j.company_id = c.id
group by c.id
order by c.name asc;

-- name: GetJobtraceCompanyByID :one
select
  c.id::text,
  c.name,
  c.slug,
  c.ats_provider,
  c.board_token,
  c.poll_enabled,
  c.auto_created,
  c.logo_url,
  c.careers_url,
  c.last_updated_jobs_count,
  c.last_polled_at,
  c.created_at,
  count(j.id) filter (where j.status = 'active' and not j.hidden)::int as active_job_count
from linear_job.jobtrace_companies c
left join linear_job.jobtrace_jobs j on j.company_id = c.id
where c.id = $1::uuid
group by c.id;

-- name: GetJobtraceCompanyBySlug :one
select
  id::text,
  name,
  slug,
  ats_provider,
  board_token,
  poll_enabled,
  last_polled_at,
  created_at
from linear_job.jobtrace_companies
where slug = $1;

-- name: ListJobtraceCompaniesForPoll :many
-- Excludes auto_created companies: aggregator-sourced companies must never
-- enter this per-company polling loop, since FetchBoard has no dispatch case
-- for them (there is no per-company endpoint to poll for an aggregator
-- source — see the RunAggregatorPoll path instead).
-- Capped and ordered stalest first so one pass stays bounded as poll-enabled
-- companies grow (a full scan plus top-N sort: milliseconds at a few thousand
-- boards; the greatest() order cannot use jobtrace_companies_poll_idx). This is self-cursoring: processing a company touches
-- last_polled_at (TouchJobtraceCompanyPolled), so it sinks to the back and the
-- next tick's batch naturally covers the next-stalest companies — no separate
-- resume cursor needed. A board whose fetch keeps failing never reaches that
-- touch, so the order also counts the last attempt (recordPollHealth stamps
-- last_attempted_at either way): a dead board sinks behind the batch instead of
-- holding a front slot forever. Boards on an ATS provider an operator switched
-- off (jobtrace_source_config kind 'ats') are left out, so they cannot fill
-- the batch with rows the loop would only skip.
select
  c.id::text as id,
  c.name,
  c.slug,
  c.ats_provider,
  c.board_token,
  c.poll_enabled,
  c.last_polled_at,
  c.created_at
from linear_job.jobtrace_companies c
where c.poll_enabled = true
  and not c.auto_created
  and not exists (
    select 1 from linear_job.jobtrace_source_config sc
    where sc.source = c.ats_provider and sc.kind = 'ats' and not sc.enabled
  )
order by greatest(c.last_polled_at, c.last_attempted_at) nulls first
limit $1;

-- name: UpsertJobtraceCompany :one
-- poll_enabled/auto_created move monotonically so a poll re-sighting (false/true)
-- is a no-op that never stomps a manual pause, while an admin curated upsert
-- (true/false) force-enables polling and promotes an auto-created row to curated.
-- logo_url only ever upgrades from empty so a feed omitting it once doesn't blank
-- a known logo. logo_source is stamped 'feed' when a feed logo first lands on a
-- row that had none, so the enrichment loop can tell an aggregator-supplied logo
-- apart from a guessed/derived one; it's left untouched once set (never blanked).
insert into linear_job.jobtrace_companies (name, slug, ats_provider, board_token, poll_enabled, auto_created, logo_url, logo_source)
values ($1, $2, $3, $4, $5, $6, $7, case when $7 <> '' then 'feed' else '' end)
on conflict (slug) do update
  set name        = excluded.name,
      ats_provider = excluded.ats_provider,
      board_token = excluded.board_token,
      poll_enabled = jobtrace_companies.poll_enabled or excluded.poll_enabled,
      auto_created = jobtrace_companies.auto_created and excluded.auto_created,
      logo_url    = case when excluded.logo_url <> '' then excluded.logo_url else jobtrace_companies.logo_url end,
      logo_source = case when excluded.logo_url <> '' and jobtrace_companies.logo_url = '' then 'feed' else jobtrace_companies.logo_source end
returning
  id::text,
  name,
  slug,
  ats_provider,
  board_token,
  poll_enabled,
  auto_created,
  logo_url,
  last_polled_at,
  created_at;

-- name: UpdateJobtraceCompany :execrows
-- An operator edit; every field is optional and an omitted one keeps its value.
with edited as (
  select id,
         coalesce(sqlc.narg('name')::text, name) as next_name,
         coalesce(sqlc.narg('ats_provider')::text, ats_provider) as next_provider,
         coalesce(sqlc.narg('board_token')::text, board_token) as next_token,
         coalesce(sqlc.narg('poll_enabled')::boolean, poll_enabled) as next_poll_enabled,
         (coalesce(sqlc.narg('ats_provider')::text, ats_provider) is distinct from ats_provider
          or coalesce(sqlc.narg('board_token')::text, board_token) is distinct from board_token) as repointed
  from linear_job.jobtrace_companies
  where id = sqlc.arg('id')::uuid
)
update linear_job.jobtrace_companies as c
set name = edited.next_name,
    ats_provider = edited.next_provider,
    board_token = edited.next_token,
    poll_enabled = edited.next_poll_enabled,
    last_polled_at = case when edited.repointed then null else c.last_polled_at end,
    last_attempted_at = case when edited.repointed then null else c.last_attempted_at end,
    last_listing_complete = case when edited.repointed then null else c.last_listing_complete end,
    last_poll_status = case when edited.repointed then null else c.last_poll_status end,
    last_error = case when edited.repointed then null else c.last_error end,
    consecutive_failures = case when edited.repointed then 0 else c.consecutive_failures end,
    http_etag = case when edited.repointed then '' else c.http_etag end,
    http_last_modified = case when edited.repointed then '' else c.http_last_modified end,
    last_unchanged_at = case when edited.repointed then null else c.last_unchanged_at end,
    last_updated_jobs_count = case when edited.repointed then 0 else c.last_updated_jobs_count end
from edited
where c.id = edited.id;

-- name: DeleteJobtraceCompany :execrows
delete from linear_job.jobtrace_companies
where id = $1::uuid;

-- name: TouchJobtraceCompanyPolled :exec
update linear_job.jobtrace_companies
set last_polled_at = now()
where id = $1::uuid;

-- name: ListJobtraceJobs :many
-- $3 remote filter: '' = all, 'true' = remote only, 'false' = on-site only.
-- $8 is a bounded age window in days (0 = all). $9 is a ghost-risk band.
-- $13 is the resume whose persisted scores decorate and (with $14) filter the
-- board; '' = no resume, which leaves match_score null on every row. $14 is a
-- score floor (0 = no floor) and $15 a skills filter ('{}' = all), both of
-- which the old client-side versions could only apply to the loaded page.
-- $16/$17/$18 are nearby origin lat/lng and radius_km (radius <= 0 disables
-- geo filter). When radius is set, geocoded roles must fall inside the circle
-- and ungeocoded roles may still match free-text location ($6). Remote roles
-- outside the circle stay only when the searcher asked for remote ($3/$20).
-- $19 is the canonical global country scope ('' = all).
-- $20-$31 are structured product filters; $32/$33 are exclusions.
-- $34 is the role-category filter ('{}' = all).
-- $35 is the viewer profile whose jobtrace_mutes hide jobs ('' = none).
-- $36 is viewer_profile_id for personal extension-clipped rows ('' = public only).
-- $37 is include_remote for location/radius queries; $38 location_country; $39 location_country_exact.
-- seen_after/seen_after_id are internal saved-search scan cursors; callers skip aggregates.
-- $40 is q's canonical skill token ('' = none): a skill alias ("golang" → "go") and the
-- symbol check that keeps "C#" from turning into a one-letter text search.
-- q_synonyms is a websearch query of q's title synonyms ('' = none). $26 sponsorship
-- 'not_false' keeps unknown and sponsoring roles plus roles in sponsorship_ok_countries.
-- exclude_clearance, pay_disclosed and applyable_only are on/off filters. after_key is
-- the keyset cursor: the previous page's last sort_key ('{}' = first page).
-- dismissed holds the viewer's structured dismiss reasons ($35) for the ranked
-- sorts; each one is a soft penalty on similar postings (board_dismiss_reasons.go).
with dismissed as materialized (
  select m.reason_code, mj.company_id, mj.role_category, mj.seniority, mj.country, mj.work_mode, mj.location,
    linear_job.to_usd(coalesce(mj.salary_max, mj.salary_min), mj.salary_currency, mj.country) as pay_usd
  from linear_job.jobtrace_mutes m
  join linear_job.jobtrace_jobs mj on mj.id = m.target_id
  where $35::text <> '' and $10::text in ('match', 'relevance')
    and m.profile_id = nullif($35::text, '')::uuid and m.kind = 'job'
    and m.reason_code in ('seniority', 'location', 'pay', 'role', 'company')
  order by m.created_at desc
  limit 50
)
select
  j.id::text,
  j.company_id::text,
  c.name  as company_name,
  c.slug  as company_slug,
  c.ats_provider as company_ats_provider,
  c.logo_url as company_logo_url,
  j.title,
  j.location,
  j.remote,
  j.department,
  j.work_mode,
  j.employment_type,
  j.seniority,
  j.salary_min,
  j.salary_max,
  j.salary_currency,
  j.sponsorship,
  j.benefits,
  j.industry,
  j.company_size,
  j.application_channel,
  j.apply_url,
  j.apply_email,
  j.status,
  j.ghost_score,
  j.skills,
  j.role_category,
  j.posted_at,
  j.first_seen_at,
  j.last_seen_at,
  j.last_changed_at,
  j.disappeared_at,
  j.latitude,
  j.longitude,
  case
    when $18::float8 <= 0 or j.latitude is null or j.longitude is null then null
    else (
      6371.0 * acos(least(1.0::float8, greatest(-1.0::float8,
        cos(radians($16::float8)) * cos(radians(j.latitude))
        * cos(radians(j.longitude) - radians($17::float8))
        + sin(radians($16::float8)) * sin(radians(j.latitude))
      )))
    )
  end as distance_km,
  s.score   as match_score,
  s.verdict as match_verdict,
  -- Rows written before scorer_version are labelled from vector_score.
  coalesce(nullif(s.scorer_version, ''),
    case when s.vector_score > 0 then 'hybrid-v1' when s.score is not null then 'lexicon-v1' end, '')::text as match_scorer_version,
  j.sponsorship_details,
  j.is_canonical,
  coalesce(j.canonical_job_id::text, '')::text as canonical_job_id,
  (select count(*)::int from linear_job.jobtrace_job_sources js where js.canonical_job_id = j.id) as source_count,
  coalesce(j.owner_profile_id::text, '')::text as owner_profile_id,
  j.country,
  json_build_array(k.t1, k.t2, k.t3, k.n1::text, k.n2::text, k.s1, k.s2, k.ts::text, j.id::text)::text as sort_key
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
left join linear_job.jobtrace_match_scores s
  on s.job_id = j.id and s.resume_id = nullif($13::text, '')::uuid
cross join lateral (
  select coalesce(least(40, sum(case d.reason_code
    when 'company' then case when d.company_id = j.company_id then 25 else 0 end
    when 'role' then case when d.role_category <> '' and d.role_category = j.role_category then 15 else 0 end
    when 'seniority' then case when d.seniority <> '' and lower(d.seniority) = lower(j.seniority) then 15 else 0 end
    when 'location' then case when (d.location <> '' and lower(d.location) = lower(j.location))
      or (d.country <> '' and d.country = j.country and d.work_mode <> 'remote' and j.work_mode <> 'remote') then 15 else 0 end
    when 'pay' then case when d.pay_usd is not null
      and linear_job.to_usd(coalesce(j.salary_max, j.salary_min), j.salary_currency, j.country) <= d.pay_usd then 10 else 0 end
    else 0 end)), 0)::int as penalty
  from dismissed d
) p
-- k is the row's sort key: one ascending tuple for every sort, so keyset
-- paging ($after_key) and order by read the same values.
cross join lateral (
  select
    (case
      when $10::text in ('first_seen', 'first_seen_desc') then 0
      when j.status <> 'active' or not (least(j.posted_at, j.first_seen_at) > now() - interval '720 hours'
            or (least(j.posted_at, j.first_seen_at) > now() - interval '2160 hours'
              and j.last_seen_at between now() - interval '48 hours' and now()
              and j.last_seen_at >= j.first_seen_at + interval '168 hours')) then 1
      else 0
    end)::int as t1,
    (case when $10::text not in ('first_seen', 'first_seen_desc', 'distance', 'match') then
      case when j.posted_at >= now() - interval '14 days' and j.posted_at <= now() then 0 else 1 end
    else 0 end)::int as t2,
    -- A location search lists the jobs at that place first; remote roles that
    -- ride along for the location's country follow under the same sort.
    (case
      when $37::bool
        and $10::text not in ('first_seen', 'first_seen_desc', 'distance', 'match')
        and ($6::text <> '' or ($39::bool and $38::text <> ''))
        and (j.work_mode = 'remote' or (j.work_mode = '' and j.remote))
        and not ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
        and not ($39::bool and $38::text <> '' and j.country = $38::text)
        and not (
          $18::float8 > 0 and j.latitude is not null and j.longitude is not null and (
            6371.0 * acos(least(1.0::float8, greatest(-1.0::float8,
              cos(radians($16::float8)) * cos(radians(j.latitude))
              * cos(radians(j.longitude) - radians($17::float8))
              + sin(radians($16::float8)) * sin(radians(j.latitude))
            )))
          ) <= $18::float8
        )
      then 1 else 0
    end)::int as t3,
    (case $10::text
      when 'relevance' then case when $4::text = '' then 0 else -(
        (case when lower(c.name) = lower($4::text) then 5.0 when c.name ilike $4::text || '%' then 2.0 else 0.0 end)
        + (case when j.title ilike '%' || $4::text || '%' then 1.5 else 0.0 end)
        + ts_rank_cd(j.search_vector, websearch_to_tsquery('english', $4::text))
        + ts_rank_cd(j.search_vector, websearch_to_tsquery('simple', $4::text))
        + (case when sqlc.arg('q_synonyms')::text = '' then 0.0
            else 0.5 * ts_rank_cd(j.search_vector, websearch_to_tsquery('english', sqlc.arg('q_synonyms')::text)) end)
        - p.penalty / 20.0) end
      when 'salary' then -coalesce((case when $25::text = '' then linear_job.to_usd(coalesce(j.salary_max, j.salary_min), j.salary_currency, j.country) else coalesce(j.salary_max, j.salary_min) end), -1)
      when 'distance' then coalesce((
        case
          when $18::float8 <= 0 or j.latitude is null or j.longitude is null then null
          else (
            6371.0 * acos(least(1.0::float8, greatest(-1.0::float8,
              cos(radians($16::float8)) * cos(radians(j.latitude))
              * cos(radians(j.longitude) - radians($17::float8))
              + sin(radians($16::float8)) * sin(radians(j.latitude))
            )))
          )
        end)::numeric, 1e12)
      when 'ghost' then j.ghost_score
      when 'fresh' then -extract(epoch from j.last_changed_at)
      when 'match' then case when s.score is null then 1000 else p.penalty - s.score end
      when 'posted' then -extract(epoch from coalesce(j.posted_at, j.first_seen_at))
      when 'first_seen_desc' then -extract(epoch from j.first_seen_at)
      when 'first_seen' then extract(epoch from j.first_seen_at)
      else 0
    end)::numeric as n1,
    (case when $10::text = 'salary' then -coalesce((case when $25::text = '' then linear_job.to_usd(j.salary_min, j.salary_currency, j.country) else j.salary_min end), -1) else 0 end)::numeric as n2,
    (case when $10::text = 'company' then c.name else '' end)::text as s1,
    (case when $10::text = 'company' then j.title else '' end)::text as s2,
    (-extract(epoch from j.first_seen_at))::numeric as ts
) k
where
  (cardinality(sqlc.arg('after_key')::text[]) <> 9 or
    (k.t1, k.t2, k.t3, k.n1, k.n2, k.s1, k.s2, k.ts, j.id) > (
      (sqlc.arg('after_key')::text[])[1]::int, (sqlc.arg('after_key')::text[])[2]::int,
      (sqlc.arg('after_key')::text[])[3]::int, (sqlc.arg('after_key')::text[])[4]::numeric,
      (sqlc.arg('after_key')::text[])[5]::numeric, (sqlc.arg('after_key')::text[])[6]::text,
      (sqlc.arg('after_key')::text[])[7]::text, (sqlc.arg('after_key')::text[])[8]::numeric,
      (sqlc.arg('after_key')::text[])[9]::uuid)) and
  not j.hidden and
  j.is_canonical and
  (sqlc.narg(seen_after)::timestamptz is null or
    (j.first_seen_at, j.id) > (sqlc.narg(seen_after)::timestamptz,
      coalesce(sqlc.narg(seen_after_id)::uuid, '00000000-0000-0000-0000-000000000000'::uuid))) and
  (sqlc.narg(priority_alert_search_id)::uuid is null or (
    j.owner_profile_id is null and j.first_seen_at <= sqlc.narg(priority_seen_before)::timestamptz and
    (select js.source from linear_job.jobtrace_job_sources js
     where js.canonical_job_id = j.id order by js.first_seen_at, js.id limit 1) = any(sqlc.arg(priority_alert_sources)::text[]) and
    not exists (select 1 from linear_job.jobtrace_saved_search_hits h
                where h.search_id = sqlc.narg(priority_alert_search_id)::uuid and h.job_id = j.id)
  )) and
  (j.owner_profile_id is null or ($36::text <> '' and j.owner_profile_id = nullif($36::text, '')::uuid)) and
  ($1::text = '' or j.status = $1::text) and
  ($2::text = '' or c.slug = $2::text or lower(c.name) = lower($2::text) or c.canonical_company_id = (select sc.canonical_company_id from linear_job.jobtrace_companies sc where sc.slug = $2::text limit 1)) and
  ($3::text = '' or (j.work_mode = 'remote' or (j.work_mode = '' and j.remote)) = ($3::text = 'true')) and
  -- Words, a company/title substring or the skill token $40, matched through
  -- indexes by jobtrace_search_job_ids (migration 443) instead of row by row.
  ($4::text = '' or j.id in (
    select s.id from linear_job.jobtrace_search_job_ids_syn($4::text, $40::text, sqlc.arg('q_synonyms')::text) as s(id))) and
  ($5::text = '' or c.ats_provider = $5::text or exists (
    select 1 from linear_job.jobtrace_job_sources js
    where js.canonical_job_id = j.id and js.source = $5::text
  )) and
  ($19::text = '' or j.country = $19::text) and
  ($7::text = '' or lower(trim(j.department)) = lower(trim($7::text))) and
  ($20::text = '' or j.work_mode = $20::text or ($20::text = 'remote' and j.work_mode = '' and j.remote)) and
  ($21::text = '' or j.employment_type = any(string_to_array($21::text, ','))) and
  (coalesce(array_length(sqlc.arg('contract_types')::text[], 1), 0) = 0 or j.contract_type = any(sqlc.arg('contract_types')::text[])) and
  (sqlc.arg('pay_unit')::text = '' or j.comp_unit = sqlc.arg('pay_unit')::text) and
  (not sqlc.arg('exclude_clearance')::bool or not linear_job.jobtrace_requires_clearance(j.sponsorship_details, j.work_restrictions, j.link_out)) and
  (not sqlc.arg('exclude_citizenship')::bool or not linear_job.jobtrace_citizenship_barred(j.sponsorship_details, j.work_restrictions, j.link_out, j.country,
    sqlc.arg('citizenship_barred')::text[], sqlc.arg('citizen_of_countries')::text[])) and
  (not sqlc.arg('pay_disclosed')::bool or j.salary_min is not null or j.salary_max is not null) and
  (not sqlc.arg('applyable_only')::bool or (j.status = 'active' and (least(j.posted_at, j.first_seen_at) > now() - interval '720 hours'
    or (least(j.posted_at, j.first_seen_at) > now() - interval '2160 hours'
      and j.last_seen_at between now() - interval '48 hours' and now()
      and j.last_seen_at >= j.first_seen_at + interval '168 hours')))) and
  ($22::text = '' or lower(trim(j.seniority)) = lower(trim($22::text))) and
  ($23::int = 0 or coalesce((case when $25::text = '' then linear_job.to_usd(coalesce(j.salary_max, j.salary_min), j.salary_currency, j.country) else coalesce(j.salary_max, j.salary_min) end), -1) >= $23::int) and
  ($24::int = 0 or coalesce((case when $25::text = '' then linear_job.to_usd(coalesce(j.salary_min, j.salary_max), j.salary_currency, j.country) else coalesce(j.salary_min, j.salary_max) end), 2147483647) <= $24::int) and
  ($25::text = '' or j.salary_currency = $25::text) and
  ($26::text = '' or
    ($26::text = 'not_false' and (j.sponsorship is distinct from false or j.country = any(sqlc.arg('sponsorship_ok_countries')::text[]))) or
    ($26::text in ('true', 'false') and j.sponsorship = ($26::text = 'true'))) and
  (coalesce(array_length($27::text[], 1), 0) = 0 or exists (
    select 1 from unnest(j.benefits) benefit
    where lower(benefit) = any($27::text[])
  )) and
  ($28::text = '' or lower(trim(j.industry)) = lower(trim($28::text))) and
  ($29::text = '' or lower(trim(j.company_size)) = lower(trim($29::text))) and
  ($30::text = '' or j.application_channel = $30::text) and
  ($31::int = 0 or (
    case
      when $31::int < 0 then j.posted_at >= now() - ((-$31::int) * interval '1 hour')
      else j.posted_at >= now() - ($31::int * interval '1 day')
    end
  )) and
  (coalesce(array_length($32::text[], 1), 0) = 0 or not (
    lower(c.slug) = any($32::text[]) or lower(c.name) = any($32::text[]) or
    -- Every board of a hidden employer (migration 444), worked out once per query.
    j.company_id = any((select linear_job.jobtrace_employer_board_ids_named($32::text[]))::uuid[])
  )) and
  (coalesce(array_length($33::text[], 1), 0) = 0 or not j.skills && $33::text[]) and
  (coalesce(array_length($34::text[], 1), 0) = 0 or j.role_category = any($34::text[])) and
  ($35::text = '' or not (
    j.id = any(array(
      select coalesce(mj.canonical_job_id, m.target_id)
      from linear_job.jobtrace_mutes m
      left join linear_job.jobtrace_jobs mj on mj.id = m.target_id
      where m.profile_id = nullif($35::text, '')::uuid and m.kind = 'job' and m.target_id is not null)) or
    ($2::text = '' and (
      j.company_id = any(array(
        select m.target_id from linear_job.jobtrace_mutes m
        where m.profile_id = nullif($35::text, '')::uuid and m.kind = 'company' and m.target_id is not null)) or
      (c.canonical_company_id is not null and c.canonical_company_id = any(array(
        select mc.canonical_company_id from linear_job.jobtrace_mutes m
        join linear_job.jobtrace_companies mc on mc.id = m.target_id
        where m.profile_id = nullif($35::text, '')::uuid and m.kind = 'company'
          and mc.canonical_company_id is not null))))) or
    lower(coalesce(j.title, '')) like any(array(
      select '%' || replace(replace(replace(lower(m.target_value), '\', '\\'), '%', '\%'), '_', '\_') || '%'
      from linear_job.jobtrace_mutes m
      where m.profile_id = nullif($35::text, '')::uuid and m.kind = 'keyword' and m.target_value <> ''))
  )) and
  ($8::int = 0 or j.last_changed_at >= now() - ($8::int * interval '1 day')) and
  ($9::text = '' or
    ($9::text = 'fresh' and j.ghost_score < 30) or
    ($9::text = 'aging' and j.ghost_score >= 30 and j.ghost_score < 60) or
    ($9::text = 'stale' and j.ghost_score >= 60)) and
  ($14::int = 0 or coalesce(s.score, -1) >= $14::int) and
  (coalesce(array_length($15::text[], 1), 0) = 0 or j.skills && $15::text[]) and
  (
    ($18::float8 <= 0 and $6::text = '' and not ($39::bool and $38::text <> ''))
    or (
      $37::bool
      and $3::text <> 'false'
      and $20::text not in ('on_site', 'hybrid')
      and (j.work_mode = 'remote' or (j.work_mode = '' and j.remote))
      and ($38::text = '' or j.country = $38::text
        -- A remote role with no resolved country rides along only when its
        -- location says nothing but remote/worldwide.
        or (j.country = '' and j.location ~* '^[^[:alnum:]]*(?:(?:100%|remote|anywhere|worldwide|global|international|distributed|virtual|wfh|work from home|fully|first|only|friendly)[^[:alnum:]]*)*$'))
    )
    or (
      $18::float8 <= 0 and (
        ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
        or ($39::bool and $38::text <> '' and j.country = $38::text)
      )
    )
    or (
      $18::float8 > 0 and (
        (
          j.latitude is not null and j.longitude is not null and (
            6371.0 * acos(least(1.0::float8, greatest(-1.0::float8,
              cos(radians($16::float8)) * cos(radians(j.latitude))
              * cos(radians(j.longitude) - radians($17::float8))
              + sin(radians($16::float8)) * sin(radians(j.latitude))
            )))
          ) <= $18::float8
        )
        or (
          (j.latitude is null or j.longitude is null)
          and (
            ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
            or ($39::bool and $38::text <> '' and j.country = $38::text)
          )
        )
      )
    )
  )
order by k.t1, k.t2, k.t3, k.n1, k.n2, k.s1, k.s2, k.ts, j.id
limit $11 offset $12;

-- name: CountJobtraceJobs :one
-- Filters must stay identical to ListJobtraceJobs or the page total disagrees
-- with the rows. $10/$11 are the resume + score floor, $12 the skills filter,
-- $13/$14/$15 nearby lat/lng/radius_km.
-- $16 is the canonical global country scope ('' = all).
-- $17-$28 are structured product filters; $29/$30 are exclusions.
-- $31 is the role-category filter ('{}' = all).
-- $32 is the viewer profile whose jobtrace_mutes hide jobs ('' = none).
-- $33 is viewer_profile_id for personal extension-clipped rows ('' = public only).
-- $34 is include_remote; $35 location_country; $36 location_country_exact.
-- $37 is q's canonical skill token ('' = none). Named args match ListJobtraceJobs.
select count(*)::bigint
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
left join linear_job.jobtrace_match_scores s
  on s.job_id = j.id and s.resume_id = nullif($10::text, '')::uuid
where
  not j.hidden and
  j.is_canonical and
  (j.owner_profile_id is null or ($33::text <> '' and j.owner_profile_id = nullif($33::text, '')::uuid)) and
  ($1::text = '' or j.status = $1::text) and
  ($2::text = '' or c.slug = $2::text or lower(c.name) = lower($2::text) or c.canonical_company_id = (select sc.canonical_company_id from linear_job.jobtrace_companies sc where sc.slug = $2::text limit 1)) and
  ($3::text = '' or (j.work_mode = 'remote' or (j.work_mode = '' and j.remote)) = ($3::text = 'true')) and
  -- Words, a company/title substring or the skill token $37, matched through
  -- indexes by jobtrace_search_job_ids (migration 443) instead of row by row.
  ($4::text = '' or j.id in (
    select s.id from linear_job.jobtrace_search_job_ids_syn($4::text, $37::text, sqlc.arg('q_synonyms')::text) as s(id))) and
  ($5::text = '' or c.ats_provider = $5::text or exists (
    select 1 from linear_job.jobtrace_job_sources js
    where js.canonical_job_id = j.id and js.source = $5::text
  )) and
  ($16::text = '' or j.country = $16::text) and
  ($7::text = '' or lower(trim(j.department)) = lower(trim($7::text))) and
  ($17::text = '' or j.work_mode = $17::text or ($17::text = 'remote' and j.work_mode = '' and j.remote)) and
  ($18::text = '' or j.employment_type = any(string_to_array($18::text, ','))) and
  (coalesce(array_length(sqlc.arg('contract_types')::text[], 1), 0) = 0 or j.contract_type = any(sqlc.arg('contract_types')::text[])) and
  (sqlc.arg('pay_unit')::text = '' or j.comp_unit = sqlc.arg('pay_unit')::text) and
  (not sqlc.arg('exclude_clearance')::bool or not linear_job.jobtrace_requires_clearance(j.sponsorship_details, j.work_restrictions, j.link_out)) and
  (not sqlc.arg('exclude_citizenship')::bool or not linear_job.jobtrace_citizenship_barred(j.sponsorship_details, j.work_restrictions, j.link_out, j.country,
    sqlc.arg('citizenship_barred')::text[], sqlc.arg('citizen_of_countries')::text[])) and
  (not sqlc.arg('pay_disclosed')::bool or j.salary_min is not null or j.salary_max is not null) and
  (not sqlc.arg('applyable_only')::bool or (j.status = 'active' and (least(j.posted_at, j.first_seen_at) > now() - interval '720 hours'
    or (least(j.posted_at, j.first_seen_at) > now() - interval '2160 hours'
      and j.last_seen_at between now() - interval '48 hours' and now()
      and j.last_seen_at >= j.first_seen_at + interval '168 hours')))) and
  ($19::text = '' or lower(trim(j.seniority)) = lower(trim($19::text))) and
  ($20::int = 0 or coalesce((case when $22::text = '' then linear_job.to_usd(coalesce(j.salary_max, j.salary_min), j.salary_currency, j.country) else coalesce(j.salary_max, j.salary_min) end), -1) >= $20::int) and
  ($21::int = 0 or coalesce((case when $22::text = '' then linear_job.to_usd(coalesce(j.salary_min, j.salary_max), j.salary_currency, j.country) else coalesce(j.salary_min, j.salary_max) end), 2147483647) <= $21::int) and
  ($22::text = '' or j.salary_currency = $22::text) and
  ($23::text = '' or
    ($23::text = 'not_false' and (j.sponsorship is distinct from false or j.country = any(sqlc.arg('sponsorship_ok_countries')::text[]))) or
    ($23::text in ('true', 'false') and j.sponsorship = ($23::text = 'true'))) and
  (coalesce(array_length($24::text[], 1), 0) = 0 or exists (
    select 1 from unnest(j.benefits) benefit
    where lower(benefit) = any($24::text[])
  )) and
  ($25::text = '' or lower(trim(j.industry)) = lower(trim($25::text))) and
  ($26::text = '' or lower(trim(j.company_size)) = lower(trim($26::text))) and
  ($27::text = '' or j.application_channel = $27::text) and
  ($28::int = 0 or (
    case
      when $28::int < 0 then j.posted_at >= now() - ((-$28::int) * interval '1 hour')
      else j.posted_at >= now() - ($28::int * interval '1 day')
    end
  )) and
  (coalesce(array_length($29::text[], 1), 0) = 0 or not (
    lower(c.slug) = any($29::text[]) or lower(c.name) = any($29::text[]) or
    -- Every board of a hidden employer (migration 444), worked out once per query.
    j.company_id = any((select linear_job.jobtrace_employer_board_ids_named($29::text[]))::uuid[])
  )) and
  (coalesce(array_length($30::text[], 1), 0) = 0 or not j.skills && $30::text[]) and
  (coalesce(array_length($31::text[], 1), 0) = 0 or j.role_category = any($31::text[])) and
  ($32::text = '' or not (
    j.id = any(array(
      select coalesce(mj.canonical_job_id, m.target_id)
      from linear_job.jobtrace_mutes m
      left join linear_job.jobtrace_jobs mj on mj.id = m.target_id
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'job' and m.target_id is not null)) or
    ($2::text = '' and (
      j.company_id = any(array(
        select m.target_id from linear_job.jobtrace_mutes m
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company' and m.target_id is not null)) or
      (c.canonical_company_id is not null and c.canonical_company_id = any(array(
        select mc.canonical_company_id from linear_job.jobtrace_mutes m
        join linear_job.jobtrace_companies mc on mc.id = m.target_id
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company'
          and mc.canonical_company_id is not null))))) or
    lower(coalesce(j.title, '')) like any(array(
      select '%' || replace(replace(replace(lower(m.target_value), '\', '\\'), '%', '\%'), '_', '\_') || '%'
      from linear_job.jobtrace_mutes m
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'keyword' and m.target_value <> ''))
  )) and
  ($8::int = 0 or j.last_changed_at >= now() - ($8::int * interval '1 day')) and
  ($9::text = '' or
    ($9::text = 'fresh' and j.ghost_score < 30) or
    ($9::text = 'aging' and j.ghost_score >= 30 and j.ghost_score < 60) or
    ($9::text = 'stale' and j.ghost_score >= 60)) and
  ($11::int = 0 or coalesce(s.score, -1) >= $11::int) and
  (coalesce(array_length($12::text[], 1), 0) = 0 or j.skills && $12::text[]) and
  (
    ($15::float8 <= 0 and $6::text = '' and not ($36::bool and $35::text <> ''))
    or (
      $34::bool
      and $3::text <> 'false'
      and $17::text not in ('on_site', 'hybrid')
      and (j.work_mode = 'remote' or (j.work_mode = '' and j.remote))
      and ($35::text = '' or j.country = $35::text
        -- A remote role with no resolved country rides along only when its
        -- location says nothing but remote/worldwide.
        or (j.country = '' and j.location ~* '^[^[:alnum:]]*(?:(?:100%|remote|anywhere|worldwide|global|international|distributed|virtual|wfh|work from home|fully|first|only|friendly)[^[:alnum:]]*)*$'))
    )
    or (
      $15::float8 <= 0 and (
        ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
        or ($36::bool and $35::text <> '' and j.country = $35::text)
      )
    )
    or (
      $15::float8 > 0 and (
        (
          j.latitude is not null and j.longitude is not null and (
            6371.0 * acos(least(1.0::float8, greatest(-1.0::float8,
              cos(radians($13::float8)) * cos(radians(j.latitude))
              * cos(radians(j.longitude) - radians($14::float8))
              + sin(radians($13::float8)) * sin(radians(j.latitude))
            )))
          ) <= $15::float8
        )
        or (
          (j.latitude is null or j.longitude is null)
          and (
            ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
            or ($36::bool and $35::text <> '' and j.country = $35::text)
          )
        )
      )
    )
  );

-- name: SuggestJobtraceSearch :many
-- Typeahead for the hero search box. $1 is the raw text typed so far (trimmed
-- and at least 2 chars — the caller rejects shorter) and $2 caps each bucket;
-- the caller dedupes the merged list and trims it to the requested size.
-- Companies match on a word boundary so "eng" cannot surface every name that
-- merely contains it, while titles match anywhere ("engineer" must find
-- "Senior Engineer"). Only the visible active catalog can be suggested, so a
-- pick always lands on results.
with matched_companies as (
  select
    'company'::text as kind,
    c.name          as label,
    c.slug          as company_slug,
    count(j.id)     as weight
  from linear_job.jobtrace_companies c
  join linear_job.jobtrace_jobs j
    on j.company_id = c.id and j.status = 'active' and not j.hidden and j.is_canonical and j.owner_profile_id is null
  where c.name ilike $1::text || '%' or c.name ilike '% ' || $1::text || '%'
  group by c.name, c.slug
  order by weight desc, label asc
  limit $2::int
),
matched_titles as (
  select
    'title'::text as kind,
    j.title       as label,
    ''::text      as company_slug,
    count(*)      as weight
  from linear_job.jobtrace_jobs j
  where j.status = 'active'
    and not j.hidden
    and j.is_canonical
    and j.owner_profile_id is null
    and j.title ilike '%' || $1::text || '%'
  group by j.title
  order by weight desc, label asc
  limit $2::int
),
matched_skills as (
  select
    'skill'::text as kind,
    s.skill       as label,
    ''::text      as company_slug,
    count(*)      as weight
  from linear_job.jobtrace_jobs j
  cross join lateral unnest(j.skills) as s(skill)
  where j.status = 'active'
    and not j.hidden
    and j.is_canonical
    and j.owner_profile_id is null
    and s.skill ilike $1::text || '%'
  group by s.skill
  order by weight desc, label asc
  limit $2::int
)
select kind, label, company_slug, weight
from (
  select 0 as bucket, kind, label, company_slug, weight from matched_companies
  union all
  select 1 as bucket, kind, label, company_slug, weight from matched_titles
  union all
  select 2 as bucket, kind, label, company_slug, weight from matched_skills
) merged
order by bucket asc, weight desc, label asc;

-- name: GetJobtraceJob :one
with target as (
  select coalesce(j0.canonical_job_id, j0.id) as cid
  from linear_job.jobtrace_jobs j0
  where j0.id = $1::uuid and not j0.hidden
)
select
  j.id::text,
  j.company_id::text,
  c.name  as company_name,
  c.slug  as company_slug,
  c.ats_provider as company_ats_provider,
  c.logo_url as company_logo_url,
  j.title,
  j.location,
  j.country,
  j.remote,
  j.department,
  j.work_mode,
  j.employment_type,
  j.seniority,
  j.salary_min,
  j.salary_max,
  j.salary_currency,
  j.sponsorship,
  j.benefits,
  j.industry,
  j.company_size,
  j.application_channel,
  j.screening_questions,
  j.apply_url,
  j.apply_email,
  j.description,
  j.content_hash,
  j.status,
  j.ghost_score,
  j.skills,
  j.role,
  j.role_category,
  j.comp_source,
  j.latitude,
  j.longitude,
  j.posted_at,
  j.first_seen_at,
  j.last_seen_at,
  j.last_changed_at,
  j.disappeared_at,
  j.sponsorship_details,
  j.is_canonical,
  coalesce(j.canonical_job_id::text, '')::text as canonical_job_id,
  (select count(*)::int from linear_job.jobtrace_job_sources js where js.canonical_job_id = j.id) as source_count,
  coalesce(j.owner_profile_id::text, '')::text as owner_profile_id
from linear_job.jobtrace_jobs j
join target t on t.cid = j.id
join linear_job.jobtrace_companies c on c.id = j.company_id
where not j.hidden;

-- name: ListJobtraceJobsByIDs :many
select
  j.id::text,
  j.title,
  j.department,
  j.description,
  c.name as company_name
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
where j.id = any(sqlc.arg(ids)::uuid[])
  and not j.hidden
  and (j.owner_profile_id is null or j.owner_profile_id = sqlc.narg(owner_profile_id)::uuid);

-- name: ListActiveJobtraceJobsForMatch :many
-- Résumé scoring candidates: active canonical jobs, newest first seen first, so
-- a capped pass reaches new jobs before old ones and never spends the cap on
-- duplicates. Hidden/gone rows are never candidates; a member's private
-- extension clip is one only for its owner (the résumé's). With unscored_for
-- set, jobs that résumé already has a score for are skipped, so repeated
-- passes walk the whole catalog instead of rescoring the same newest rows.
select
  j.id::text,
  j.title,
  j.department,
  j.description,
  c.name as company_name
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
where j.status = 'active'
  and not j.hidden
  and j.is_canonical
  and (j.owner_profile_id is null or j.owner_profile_id = sqlc.narg(owner_profile_id)::uuid)
  and (sqlc.narg(unscored_for)::uuid is null or not exists (
    select 1 from linear_job.jobtrace_match_scores s
    where s.resume_id = sqlc.narg(unscored_for)::uuid and s.job_id = j.id))
order by j.first_seen_at desc, j.id desc
limit sqlc.arg(row_limit);

-- name: SetJobtraceJobEmbedding :exec
update linear_job.jobtrace_jobs
set embedding = $2::float8[],
    embedding_model = $3,
    embedding_dimensions = $4
where id = $1::uuid;

-- name: UpsertJobtraceJob :one
-- content_hash is intentionally NOT updated here; UpdateJobtraceJobChanged handles
-- that alongside setting last_changed_at so we get an accurate change timestamp.
-- description updates silently (no event) and only ever upgrades from empty so a
-- feed that stops returning content doesn't blank a previously captured one.
-- posted_at ($10) and skills ($11) follow that same only-upgrade rule: a null
-- posted_at means the feed didn't report one this cycle, which must not erase a
-- date an earlier cycle did report. posted_at is never synthesised from a crawl
-- timestamp — null stays null (see migration 053) — and it never moves later:
-- a relative label ("posted today") re-read on every fetch, or a feed that
-- re-stamps its rows, would otherwise walk it forward past first_seen_at and
-- float stale roles to the top of "Newest". role_category ($12) is the
-- roles.Classify verdict for the title and department being written.
insert into linear_job.jobtrace_jobs
  (company_id, external_id, title, location, remote, department, apply_url, content_hash, status, description, posted_at, skills, role_category, dedupe_fingerprint, canonical_apply_url, source_priority, sponsorship, sponsorship_details)
values ($1::uuid, $2, $3, $4, $5, $6, $7, $8, 'active', $9, $10, coalesce($11::text[], '{}'::text[]), $12::text, sqlc.arg(dedupe_fingerprint)::text, sqlc.arg(canonical_apply_url)::text, sqlc.arg(source_priority)::int, sqlc.narg(sponsorship)::bool, sqlc.arg(sponsorship_details)::text)
on conflict (company_id, external_id) do update
  set title               = excluded.title,
      location            = coalesce(nullif(trim(excluded.location), ''), jobtrace_jobs.location),
      remote              = excluded.remote,
      department          = coalesce(nullif(trim(excluded.department), ''), jobtrace_jobs.department),
      role_category       = case when jobtrace_jobs.moderation_reason = 'operator_kept'
                              then jobtrace_jobs.role_category else excluded.role_category end,
      apply_url           = coalesce(nullif(trim(excluded.apply_url), ''), jobtrace_jobs.apply_url),
      description         = case
                              when jobtrace_jobs.content_hash = '' and trim(excluded.description) <> '' then excluded.description
                              when length(trim(excluded.description)) >= length(trim(jobtrace_jobs.description)) then excluded.description
                              else jobtrace_jobs.description
                            end,
      posted_at           = case
                              when coalesce(excluded.posted_at, jobtrace_jobs.posted_at) is null then null
                              else least(jobtrace_jobs.posted_at, excluded.posted_at, jobtrace_jobs.first_seen_at)
                            end,
      skills              = case
                              when jobtrace_jobs.content_hash = '' and (trim(excluded.description) <> '' or cardinality(excluded.skills) > 0)
                              then excluded.skills
                              else (select coalesce(array_agg(distinct skill order by skill), '{}'::text[]) from unnest(jobtrace_jobs.skills || excluded.skills) as skill where trim(skill) <> '')
                            end,
      dedupe_fingerprint  = case when excluded.dedupe_fingerprint <> '' then excluded.dedupe_fingerprint else jobtrace_jobs.dedupe_fingerprint end,
      canonical_apply_url = case when excluded.canonical_apply_url <> '' then excluded.canonical_apply_url else jobtrace_jobs.canonical_apply_url end,
      source_priority     = greatest(excluded.source_priority, jobtrace_jobs.source_priority),
      sponsorship         = coalesce(excluded.sponsorship, jobtrace_jobs.sponsorship),
      sponsorship_details = case when excluded.sponsorship_details <> '' then excluded.sponsorship_details else jobtrace_jobs.sponsorship_details end,
      -- Location text changed → clear coords so the geocode worker re-resolves.
      latitude            = case when trim(excluded.location) <> '' and excluded.location is distinct from jobtrace_jobs.location then null else jobtrace_jobs.latitude end,
      longitude           = case when trim(excluded.location) <> '' and excluded.location is distinct from jobtrace_jobs.location then null else jobtrace_jobs.longitude end,
      geocoded_at         = case when trim(excluded.location) <> '' and excluded.location is distinct from jobtrace_jobs.location then null else jobtrace_jobs.geocoded_at end,
      geocode_status      = case when trim(excluded.location) <> '' and excluded.location is distinct from jobtrace_jobs.location then '' else jobtrace_jobs.geocode_status end,
      last_seen_at        = now(),
      status              = 'active',
      hidden              = case when jobtrace_jobs.moderation_reason = 'ingest_policy' then false else jobtrace_jobs.hidden end,
      moderation_reason   = case when jobtrace_jobs.moderation_reason = 'ingest_policy' then null else jobtrace_jobs.moderation_reason end,
      disappeared_at      = null
returning
  id::text,
  company_id::text,
  external_id,
  title,
  location,
  remote,
  department,
  apply_url,
  content_hash,
  status,
  ghost_score,
  skills,
  posted_at,
  first_seen_at,
  last_seen_at,
  last_changed_at,
  disappeared_at,
  geocode_status;

-- name: UpdateJobtraceJobChanged :exec
update linear_job.jobtrace_jobs
set content_hash    = $2,
    last_changed_at = now(),
    last_seen_at    = now()
where id = $1::uuid;

-- name: MarkJobtraceJobGone :exec
update linear_job.jobtrace_jobs
set status         = 'gone',
    disappeared_at = now()
where id = $1::uuid;

-- name: SetJobtraceJobGeocode :exec
-- Terminal write for forward-geocode results (ok / failed / skipped).
update linear_job.jobtrace_jobs
set latitude       = $2,
    longitude      = $3,
    geocode_status = $4,
    geocoded_at    = now()
where id = $1::uuid;

-- name: ListJobtraceJobsNeedingGeocode :many
select
  id::text,
  location,
  remote
from linear_job.jobtrace_jobs
where status = 'active'
  and not hidden
  and geocode_status = ''
order by last_seen_at desc
limit $1;

-- name: ListJobtraceJobsForPoll :many
select
  id::text,
  external_id,
  content_hash,
  status,
  last_seen_at
from linear_job.jobtrace_jobs
where company_id = sqlc.arg(company_id)::uuid
  and (status = 'active' or external_id = any(sqlc.arg(external_ids)::text[]))
order by id
for update;

-- name: ListJobtraceEvents :many
select
  id,
  job_id::text,
  kind,
  occurred_at,
  payload
from linear_job.jobtrace_events
where job_id = $1::uuid
order by occurred_at asc;

-- name: JobtraceStats :one
-- Board totals for the public hero: the same open, shared, de-duplicated roles
-- the board lists and counts (a role carried by three feeds is one role, and a
-- member's private extension clip is nobody else's). "New today" means posted
-- in the last 24 hours, what Posted: Last 24h lists; a month-old posting first
-- crawled today is not new to a seeker.
select
  count(*) filter (where status = 'active' and posted_at >= now() - interval '24 hours')::int as new_today,
  count(*) filter (where status = 'active' and last_changed_at >= now() - interval '24 hours' and first_seen_at < now() - interval '24 hours')::int as updated_today,
  count(*) filter (where status = 'active')::int as active_total,
  count(*) filter (where status = 'active' and ghost_score >= 60)::int as high_ghost
from linear_job.jobtrace_jobs
where not hidden and is_canonical and owner_profile_id is null;

-- name: InsertJobtraceObservations :exec
insert into linear_job.jobtrace_observations (job_id, content_hash, raw)
select unnest($1::uuid[]), unnest($2::text[]), unnest($3::jsonb[]);

-- name: InsertJobtraceEvents :exec
insert into linear_job.jobtrace_events (job_id, kind, payload)
select unnest($1::uuid[]), unnest($2::text[]), unnest($3::jsonb[]);

-- name: UpdateJobtraceJobGhostScores :exec
update linear_job.jobtrace_jobs j
set ghost_score = v.score
from (
  select unnest($1::uuid[]) as id, unnest($2::int[]) as score
) v
where j.id = v.id
  and j.ghost_score is distinct from v.score;

-- name: CountJobtraceApplications :one
select count(*)::bigint
from linear_job.jobtrace_applications a
where a.profile_id = sqlc.arg(profile_id)::uuid
  and (sqlc.narg(status)::text is null or a.status = sqlc.narg(status)::text);

-- name: CountJobtraceApplicationsSearch :one
select count(*)::bigint
from linear_job.jobtrace_applications a
left join linear_job.jobtrace_jobs j on j.id = a.job_id
left join linear_job.jobtrace_companies c on c.id = j.company_id
where a.profile_id = sqlc.arg(profile_id)::uuid
  and (sqlc.narg(status)::text is null or a.status = sqlc.narg(status)::text)
  and (strpos(lower(a.job_title), lower(sqlc.arg(search_query)::text)) > 0
    or strpos(lower(a.job_company), lower(sqlc.arg(search_query)::text)) > 0
    or strpos(lower(a.notes), lower(sqlc.arg(search_query)::text)) > 0
    or strpos(lower(a.canonical_url), lower(sqlc.arg(search_query)::text)) > 0
    or strpos(lower(a.capture_payload->>'location'), lower(sqlc.arg(search_query)::text)) > 0
    or strpos(lower(j.title), lower(sqlc.arg(search_query)::text)) > 0
    or strpos(lower(j.location), lower(sqlc.arg(search_query)::text)) > 0
    or strpos(lower(c.name), lower(sqlc.arg(search_query)::text)) > 0);

-- name: JobtraceApplicationStats :one
-- Per-status totals over the whole pipeline. The tiles/tabs/badges used to be
-- counted client-side over the first page, so anything past the page limit was
-- invisible to them; this counts every row.
select
  count(*) filter (where status='tentative')::bigint as tentative,
  count(*) filter (where status='no_response')::bigint as no_response,
  count(*)::int as total,
  count(*) filter (where status = 'saved')::int as saved,
  count(*) filter (where status = 'applied')::int as applied,
  count(*) filter (where status = 'interviewing')::int as interviewing,
  count(*) filter (where status = 'offer')::int as offer,
  count(*) filter (where status = 'accepted')::int as accepted,
  count(*) filter (where status = 'rejected')::int as rejected,
  count(*) filter (where status = 'withdrawn')::int as withdrawn,
  count(*) filter (where applied_at > now() - interval '7 days')::int as applied_last7,
  count(*) filter (where applied_at > now() - interval '30 days')::int as applied_last30
from linear_job.jobtrace_applications
where profile_id = sqlc.arg(profile_id)::uuid;

-- name: ListJobtraceApplications :many
select
  a.id::text,
  coalesce(a.job_id::text, '')::text as job_id,
  a.status,
  a.notes,
  a.resume_id,
  a.resume_variant_id,
  a.cover_letter_id,
  a.kit_ready,
  a.apply_method,
  a.answers_snapshot,
  a.source_url,
  a.canonical_url,
  a.ats_provider,
  a.external_job_id,
  coalesce(a.capture_payload->>'location', '')::text as captured_location,
  coalesce(a.capture_payload->>'description', '')::text as captured_description,
  a.pipeline_activity_at,
  coalesce(a.capture_payload->>'source','')::text as capture_source,
  (a.capture_payload->'forwardedEmail')::jsonb as forwarded_email,
  a.job_title,
  a.job_company,
  a.applied_at,
  a.created_at,
  a.updated_at,
  j.id as live_job_id,
  j.company_id as live_company_id,
  c.name as company_name,
  c.slug as company_slug,
  c.ats_provider as company_ats_provider,
  c.logo_url as company_logo_url,
  j.title as live_title,
  j.location,
  j.remote,
  j.department,
  j.apply_url,
  j.apply_email,
  j.role_category,
  j.status as job_status,
  j.ghost_score,
  j.first_seen_at,
  j.last_seen_at,
  j.last_changed_at,
  j.disappeared_at
from linear_job.jobtrace_applications a
left join linear_job.jobtrace_jobs j on j.id = a.job_id
left join linear_job.jobtrace_companies c on c.id = j.company_id
where a.profile_id = sqlc.arg(profile_id)::uuid
  and (sqlc.narg(status)::text is null or a.status = sqlc.narg(status)::text)
  and (sqlc.narg(search_query)::text is null
    or strpos(lower(a.job_title), lower(sqlc.narg(search_query)::text)) > 0
    or strpos(lower(a.job_company), lower(sqlc.narg(search_query)::text)) > 0
    or strpos(lower(a.notes), lower(sqlc.narg(search_query)::text)) > 0
    or strpos(lower(a.canonical_url), lower(sqlc.narg(search_query)::text)) > 0
    or strpos(lower(a.capture_payload->>'location'), lower(sqlc.narg(search_query)::text)) > 0
    or strpos(lower(j.title), lower(sqlc.narg(search_query)::text)) > 0
    or strpos(lower(j.location), lower(sqlc.narg(search_query)::text)) > 0
    or strpos(lower(c.name), lower(sqlc.narg(search_query)::text)) > 0)
order by a.updated_at desc, a.id desc
limit sqlc.arg(page_limit)::int offset sqlc.arg(page_offset)::int;

-- name: GetJobtraceApplication :one
select
  a.id::text,
  coalesce(a.job_id::text, '')::text as job_id,
  a.status,
  a.notes,
  a.resume_id,
  a.resume_variant_id,
  a.cover_letter_id,
  a.kit_ready,
  a.apply_method,
  a.answers_snapshot,
  a.source_url,
  a.canonical_url,
  a.ats_provider,
  a.external_job_id,
  coalesce(a.capture_payload->>'location', '')::text as captured_location,
  coalesce(a.capture_payload->>'description', '')::text as captured_description,
  a.pipeline_activity_at,
  coalesce(a.capture_payload->>'source','')::text as capture_source,
  (a.capture_payload->'forwardedEmail')::jsonb as forwarded_email,
  a.job_title,
  a.job_company,
  a.applied_at,
  a.created_at,
  a.updated_at,
  j.id as live_job_id,
  j.company_id as live_company_id,
  c.name as company_name,
  c.slug as company_slug,
  c.ats_provider as company_ats_provider,
  c.logo_url as company_logo_url,
  j.title as live_title,
  j.location,
  j.remote,
  j.department,
  j.apply_url,
  j.apply_email,
  j.role_category,
  j.status as job_status,
  j.ghost_score,
  j.first_seen_at,
  j.last_seen_at,
  j.last_changed_at,
  j.disappeared_at
from linear_job.jobtrace_applications a
left join linear_job.jobtrace_jobs j on j.id = a.job_id
left join linear_job.jobtrace_companies c on c.id = j.company_id
where a.id = sqlc.arg(id)::uuid and a.profile_id = sqlc.arg(profile_id)::uuid;

-- name: GetJobtraceApplicationIDByJob :one
select a.id::text
from linear_job.jobtrace_applications a
join linear_job.jobtrace_jobs j on j.id = a.job_id
where a.profile_id = sqlc.arg(profile_id)::uuid
  and (j.id = sqlc.arg(job_id)::uuid or j.canonical_job_id = sqlc.arg(job_id)::uuid)
order by (a.status = 'saved'), a.updated_at desc, a.id
limit 1;

-- name: InsertJobtraceApplication :one
insert into linear_job.jobtrace_applications (profile_id, job_id, status, job_title, job_company, applied_at)
select
  sqlc.arg(profile_id)::uuid,
  sqlc.arg(job_id)::uuid,
  sqlc.arg(status),
  sqlc.arg(job_title),
  sqlc.arg(job_company),
  case when sqlc.arg(status) = 'applied' then now() end
where not exists (
  select 1
  from linear_job.jobtrace_applications a
  join linear_job.jobtrace_jobs j on j.id = a.job_id
  where a.profile_id = sqlc.arg(profile_id)::uuid
    and (j.id = sqlc.arg(job_id)::uuid or j.canonical_job_id = sqlc.arg(job_id)::uuid)
)
on conflict (profile_id, job_id) do nothing
returning id::text;

-- name: UpdateJobtraceApplication :one
update linear_job.jobtrace_applications
set status            = coalesce(sqlc.narg(status), status),
    notes             = coalesce(sqlc.narg(notes), notes),
    resume_id         = case when sqlc.arg(set_resume)::bool then sqlc.narg(resume_id)::uuid else resume_id end,
    resume_variant_id = case when sqlc.arg(set_resume_variant)::bool then sqlc.narg(resume_variant_id)::uuid else resume_variant_id end,
    applied_at        = case when coalesce(sqlc.narg(status), status) = 'applied' and applied_at is null then now() else applied_at end,
    updated_at        = now()
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid
returning id::text;

-- name: DeleteJobtraceApplication :execrows
delete from linear_job.jobtrace_applications
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid;

-- name: ListJobtraceCompaniesNeedingLogo :many
-- The logo-enrichment loop's work queue: companies whose logo is still empty or
-- only a low-confidence guess/fallback, and whose retry backoff (if any) has
-- elapsed. sample_apply_url is one recent posting's apply URL, used to derive a
-- real company domain when the row carries none.
select
  c.id::text as id,
  c.name,
  c.slug,
  c.ats_provider,
  c.domain,
  c.logo_url,
  c.logo_source,
  c.logo_attempts,
  coalesce((
    select j.apply_url
    from linear_job.jobtrace_jobs j
    where j.company_id = c.id
    order by j.last_seen_at desc
    limit 1
  ), '')::text as sample_apply_url
from linear_job.jobtrace_companies c
where (c.logo_url = '' or c.logo_source in ('guess','fallback'))
  and (c.logo_next_attempt_at is null or c.logo_next_attempt_at <= now())
order by c.logo_next_attempt_at nulls first
limit $1;

-- name: GetJobtraceCompanyForLogo :one
-- Single-company variant of ListJobtraceCompaniesNeedingLogo (no "needs a logo"
-- predicate), backing the admin on-demand enrich-logo action. The guarded
-- SetJobtraceCompanyLogo still refuses to overwrite a real logo, so fetching a
-- company that already has one is a harmless no-op.
select
  c.id::text as id,
  c.name,
  c.slug,
  c.ats_provider,
  c.domain,
  c.logo_url,
  c.logo_source,
  c.logo_attempts,
  coalesce((
    select j.apply_url
    from linear_job.jobtrace_jobs j
    where j.company_id = c.id
    order by j.last_seen_at desc
    limit 1
  ), '')::text as sample_apply_url
from linear_job.jobtrace_companies c
where c.id = sqlc.arg(id)::uuid;

-- name: SetJobtraceCompanyLogo :execrows
-- Guarded logo write: only ever upgrades a row still in the "needs a logo" set
-- (empty or guess/fallback), so it never blanks or downgrades a real logo.
update linear_job.jobtrace_companies
set logo_url = sqlc.arg(logo_url),
    logo_source = sqlc.arg(logo_source),
    logo_fetched_at = now(),
    logo_attempts = logo_attempts + 1,
    logo_next_attempt_at = null
where id = sqlc.arg(id)::uuid
  and (logo_url = '' or logo_source in ('guess','fallback'));

-- name: MarkJobtraceCompanyLogoFailed :exec
-- Records a failed enrichment attempt and schedules the next try (growing
-- backoff). Never touches logo_url/logo_source, so a miss can't blank a logo.
update linear_job.jobtrace_companies
set logo_attempts = logo_attempts + 1,
    logo_next_attempt_at = sqlc.arg(next_attempt)
where id = sqlc.arg(id)::uuid;

-- name: SetJobtraceCompanyDomain :exec
-- Persists a resolved company domain and clears the retry gate so the very next
-- enrichment pass can fetch a logo against the freshly-known domain.
update linear_job.jobtrace_companies
set domain = sqlc.arg(domain),
    logo_next_attempt_at = null
where id = sqlc.arg(id)::uuid;

-- name: UpsertJobtraceCompanyLogoBytes :exec
-- Caches a company's validated logo image bytes so the board serves the image
-- from our own /api/jobs/companies/{id}/logo endpoint instead of hotlinking the
-- third-party provider. Re-running replaces the cached bytes in place.
insert into linear_job.jobtrace_company_logos (company_id, content_type, bytes, source, etag)
values (sqlc.arg(company_id)::uuid, sqlc.arg(content_type), sqlc.arg(bytes), sqlc.arg(source), sqlc.arg(etag))
on conflict (company_id) do update
  set content_type = excluded.content_type,
      bytes = excluded.bytes,
      source = excluded.source,
      etag = excluded.etag,
      fetched_at = now();

-- name: GetJobtraceCompanyLogoBytes :one
-- Reads a company's cached logo image for the public serve endpoint.
select content_type, bytes, etag
from linear_job.jobtrace_company_logos
where company_id = sqlc.arg(company_id)::uuid;

-- name: ListEnabledAggregatorSources :many
-- The DB-configurable aggregator poll order: enabled aggregator sources only,
-- highest priority (lowest number) first.
select source, fetch_cap, poll_interval_minutes, last_polled_at
from linear_job.jobtrace_source_config
where kind = 'aggregator' and enabled
order by priority;

-- name: ListJobtraceSourceConfig :many
select source, kind, enabled, fetch_cap, priority,
       display_name, description, homepage_url,
       last_polled_at, last_succeeded_at, last_error, last_job_count,
       poll_interval_minutes, last_kept_count, last_skipped_count
from linear_job.jobtrace_source_config
order by priority;

-- name: SetJobtraceSourceEnabled :execrows
update linear_job.jobtrace_source_config
set enabled = sqlc.arg(enabled), updated_at = now()
where source = sqlc.arg(source);

-- name: SetJobtraceSourceCap :execrows
update linear_job.jobtrace_source_config
set fetch_cap = sqlc.arg(fetch_cap), updated_at = now()
where source = sqlc.arg(source);

-- name: SetJobtraceSourcePriority :execrows
update linear_job.jobtrace_source_config
set priority = sqlc.arg(priority), updated_at = now()
where source = sqlc.arg(source);

-- name: SetJobtraceSourcePollInterval :execrows
update linear_job.jobtrace_source_config
set poll_interval_minutes = sqlc.arg(poll_interval_minutes), updated_at = now()
where source = sqlc.arg(source);

-- name: RecordJobtraceSourceSuccess :execrows
update linear_job.jobtrace_source_config
set last_polled_at = now(),
    last_succeeded_at = now(),
    last_error = '',
    last_job_count = sqlc.arg(job_count),
    last_kept_count = sqlc.arg(kept_count),
    last_skipped_count = sqlc.arg(skipped_count),
    updated_at = now()
where source = sqlc.arg(source);

-- name: RecordJobtraceSourceFailure :execrows
update linear_job.jobtrace_source_config
set last_polled_at = now(),
    last_error = left(sqlc.arg(error_message), 500),
    updated_at = now()
where source = sqlc.arg(source);

-- name: GetJobtraceCompanyConditionalCache :one
select id::text, http_etag, http_last_modified, careers_url
from linear_job.jobtrace_companies
where id = $1::uuid;

-- name: FindJobtraceCompanyByProviderToken :one
select id::text, name, slug, ats_provider, board_token, poll_enabled
from linear_job.jobtrace_companies
where ats_provider = $1::text
  and lower(board_token) = lower($2::text)
limit 1;

-- name: InsertCuratedJobtraceCompany :one
insert into linear_job.jobtrace_companies (name, slug, ats_provider, board_token, careers_url, poll_enabled)
values (sqlc.arg(name), sqlc.arg(slug), sqlc.arg(ats_provider), sqlc.arg(board_token), sqlc.arg(careers_url), true)
on conflict do nothing
returning id::text;
