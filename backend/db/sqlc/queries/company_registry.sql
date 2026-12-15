-- Canonical employer registry (linear_job.companies) + enrichment queue.
-- jobtrace_companies is one row per ATS board; companies is one row per employer.

-- name: GetCompanyByID :one
select *
from linear_job.companies
where id = $1::uuid;

-- name: GetCompanyByDomain :one
select *
from linear_job.companies
where domain = lower(sqlc.arg(domain)::text);

-- name: GetCompanyByNormalizedName :one
select *
from linear_job.companies
where normalized_name = sqlc.arg(normalized_name)
order by confidence desc, created_at asc
limit 1;

-- name: InsertCompany :one
insert into linear_job.companies (
  slug, name, legal_name, normalized_name, domain, logo_url, logo_source, website_url
)
values (
  sqlc.arg(slug),
  sqlc.arg(name),
  sqlc.arg(legal_name),
  sqlc.arg(normalized_name),
  nullif(sqlc.arg(domain)::text, ''),
  coalesce(sqlc.arg(logo_url), ''),
  coalesce(sqlc.arg(logo_source), ''),
  coalesce(sqlc.arg(website_url), '')
)
returning *;

-- name: SetJobtraceCompanyCanonicalID :exec
update linear_job.jobtrace_companies
set canonical_company_id = sqlc.arg(canonical_company_id)::uuid
where id = sqlc.arg(board_id)::uuid
  and (canonical_company_id is null or canonical_company_id <> sqlc.arg(canonical_company_id)::uuid);

-- name: GetJobtraceBoardForResolve :one
-- Board row + one recent apply URL for domain resolution.
select
  c.id::text as id,
  c.name,
  c.slug,
  c.ats_provider,
  c.domain,
  c.logo_url,
  c.logo_source,
  c.canonical_company_id,
  coalesce((
    select j.apply_url
    from linear_job.jobtrace_jobs j
    where j.company_id = c.id
    order by j.last_seen_at desc nulls last
    limit 1
  ), '')::text as sample_apply_url
from linear_job.jobtrace_companies c
where c.id = sqlc.arg(board_id)::uuid;

-- name: ListJobtraceBoardsNeedingResolve :many
-- Boards with active jobs that still lack a canonical employer link.
select
  c.id::text as id,
  c.name,
  c.slug,
  c.ats_provider,
  c.domain,
  c.logo_url,
  c.logo_source,
  c.canonical_company_id,
  coalesce((
    select j.apply_url
    from linear_job.jobtrace_jobs j
    where j.company_id = c.id
    order by j.last_seen_at desc nulls last
    limit 1
  ), '')::text as sample_apply_url
from linear_job.jobtrace_companies c
where c.canonical_company_id is null
  and exists (
    select 1 from linear_job.jobtrace_jobs j
    where j.company_id = c.id and j.status = 'active'
  )
order by c.created_at asc
limit sqlc.arg(batch_limit);

-- name: UpsertCompanyIdentifier :exec
insert into linear_job.company_identifiers (company_id, kind, value, confidence, source)
values (
  sqlc.arg(company_id)::uuid,
  sqlc.arg(kind),
  sqlc.arg(value),
  sqlc.arg(confidence),
  sqlc.arg(source)
)
on conflict (kind, value) do update
  set company_id = excluded.company_id,
      confidence = greatest(company_identifiers.confidence, excluded.confidence),
      source = case when excluded.confidence >= company_identifiers.confidence
        then excluded.source else company_identifiers.source end;

-- name: GetCompanyIDByIdentifier :one
select company_id
from linear_job.company_identifiers
where kind = sqlc.arg(kind) and value = sqlc.arg(value);

-- name: EnqueueCompanyEnrichment :exec
-- An existing row only takes the better priority. A done or skipped source runs
-- again only when that priority rises; a failed one keeps its retry backoff
-- (status failed, next_attempt_at) so repeat enqueues cannot hammer it.
insert into linear_job.company_enrichment_queue (company_id, source, status, priority, next_attempt_at)
values (
  sqlc.arg(company_id)::uuid,
  sqlc.arg(source),
  'pending',
  sqlc.arg(priority),
  now()
)
on conflict (company_id, source) do update
  set priority = least(company_enrichment_queue.priority, excluded.priority),
      status = case
        when company_enrichment_queue.status in ('done', 'skipped')
          and excluded.priority < company_enrichment_queue.priority
          then 'pending'
        else company_enrichment_queue.status
      end,
      next_attempt_at = case
        when company_enrichment_queue.status in ('done', 'skipped')
          and excluded.priority < company_enrichment_queue.priority
          then now()
        else company_enrichment_queue.next_attempt_at
      end,
      updated_at = now();

-- name: ClaimCompanyEnrichmentBatch :many
with candidate as (
  select company_id, source
  from linear_job.company_enrichment_queue
  where (
      status in ('pending', 'failed')
      and next_attempt_at <= now()
    )
    or (
      status = 'running'
      and lease_expires_at is not null
      and lease_expires_at <= now()
    )
  order by priority asc, next_attempt_at asc
  for update skip locked
  limit sqlc.arg(batch_limit)
)
update linear_job.company_enrichment_queue q
set status = 'running',
    claimed_at = now(),
    claimed_by = sqlc.arg(claimed_by),
    lease_expires_at = now() + interval '5 minutes',
    attempts = q.attempts + 1,
    last_error = '',
    updated_at = now()
from candidate c
where q.company_id = c.company_id
  and q.source = c.source
returning
  q.company_id,
  q.source,
  q.status,
  q.priority,
  q.attempts,
  q.next_attempt_at,
  q.claimed_at,
  q.claimed_by,
  q.lease_expires_at,
  q.last_status,
  q.last_error,
  q.last_success_at,
  q.cursor,
  q.created_at,
  q.updated_at;

-- name: CompleteCompanyEnrichment :exec
update linear_job.company_enrichment_queue
set status = 'done',
    last_status = 'ok',
    last_error = '',
    last_success_at = now(),
    lease_expires_at = null,
    claimed_by = '',
    updated_at = now()
where company_id = sqlc.arg(company_id)::uuid
  and source = sqlc.arg(source);

-- name: FailCompanyEnrichment :exec
update linear_job.company_enrichment_queue
set status = 'failed',
    last_status = 'error',
    last_error = sqlc.arg(last_error),
    next_attempt_at = sqlc.arg(next_attempt_at),
    lease_expires_at = null,
    claimed_by = '',
    updated_at = now()
where company_id = sqlc.arg(company_id)::uuid
  and source = sqlc.arg(source);

-- name: SkipCompanyEnrichment :exec
update linear_job.company_enrichment_queue
set status = 'skipped',
    last_status = sqlc.arg(last_status),
    last_error = '',
    lease_expires_at = null,
    claimed_by = '',
    updated_at = now()
where company_id = sqlc.arg(company_id)::uuid
  and source = sqlc.arg(source);

-- name: UpsertCompanySourceRecord :exec
insert into linear_job.company_source_records (
  company_id, source, external_id, url, content_hash, raw
)
values (
  sqlc.arg(company_id)::uuid,
  sqlc.arg(source),
  coalesce(sqlc.arg(external_id), ''),
  coalesce(sqlc.arg(url), ''),
  coalesce(sqlc.arg(content_hash), ''),
  coalesce(sqlc.arg(raw), '{}'::jsonb)
)
on conflict (company_id, source, external_id) do update
  set url = excluded.url,
      content_hash = excluded.content_hash,
      raw = excluded.raw,
      fetched_at = now();

-- name: UpdateCompanyGoldenRecord :one
update linear_job.companies
set
  name = sqlc.arg(name),
  legal_name = sqlc.arg(legal_name),
  normalized_name = sqlc.arg(normalized_name),
  domain = nullif(sqlc.arg(domain)::text, ''),
  description = sqlc.arg(description),
  short_description = sqlc.arg(short_description),
  industry = sqlc.arg(industry),
  logo_url = sqlc.arg(logo_url),
  logo_source = sqlc.arg(logo_source),
  logo_fetched_at = sqlc.narg(logo_fetched_at),
  hq_country = sqlc.arg(hq_country),
  hq_region = sqlc.arg(hq_region),
  hq_city = sqlc.arg(hq_city),
  employee_count = sqlc.narg(employee_count),
  employee_range = sqlc.arg(employee_range),
  website_url = sqlc.arg(website_url),
  careers_url = sqlc.arg(careers_url),
  linkedin_url = sqlc.arg(linkedin_url),
  field_sources = sqlc.arg(field_sources),
  content_hash = sqlc.arg(content_hash),
  revision = sqlc.arg(revision),
  confidence = sqlc.arg(confidence),
  enrichment_status = sqlc.arg(enrichment_status),
  first_enriched_at = coalesce(first_enriched_at, sqlc.narg(first_enriched_at)),
  last_enriched_at = sqlc.narg(last_enriched_at),
  updated_at = now()
where id = sqlc.arg(id)::uuid
returning *;

-- name: InsertCompanyRevision :exec
insert into linear_job.company_revisions (
  company_id, revision, content_hash, snapshot, changed_fields, diff, source
)
values (
  sqlc.arg(company_id)::uuid,
  sqlc.arg(revision),
  sqlc.arg(content_hash),
  sqlc.arg(snapshot),
  sqlc.arg(changed_fields),
  coalesce(sqlc.arg(diff), '{}'::jsonb),
  coalesce(sqlc.arg(source), '')
);

-- name: InsertCompanyEvent :exec
insert into linear_job.company_events (company_id, kind, summary, payload, source)
values (
  sqlc.arg(company_id)::uuid,
  sqlc.arg(kind),
  coalesce(sqlc.arg(summary), ''),
  coalesce(sqlc.arg(payload), '{}'::jsonb),
  coalesce(sqlc.arg(source), '')
);

-- name: GetCompanyProfileByBoardID :one
-- Public profile for popover: board id → canonical employer (+ active jobs on this board).
select
  coalesce(co.id::text, '')::text as id,
  b.id::text as board_id,
  coalesce(nullif(co.slug, ''), b.slug)::text as slug,
  coalesce(nullif(co.name, ''), b.name)::text as name,
  coalesce(
    nullif(co.logo_url, ''),
    nullif(b.logo_url, ''),
    ''
  )::text as logo_url,
  coalesce(co.website_url, '')::text as website_url,
  coalesce(co.careers_url, '')::text as careers_url,
  coalesce(co.linkedin_url, '')::text as linkedin_url,
  coalesce(co.short_description, '')::text as short_description,
  coalesce(co.industry, '')::text as industry,
  coalesce(co.employee_range, '')::text as employee_range,
  coalesce(co.hq_city, '')::text as hq_city,
  coalesce(co.hq_region, '')::text as hq_region,
  coalesce(co.hq_country, '')::text as hq_country,
  coalesce(co.domain, nullif(b.domain, ''), '')::text as domain,
  coalesce(co.enrichment_status, 'pending')::text as enrichment_status,
  (
    select count(*)::int
    from linear_job.jobtrace_jobs j
    where j.company_id = b.id and j.status = 'active' and not j.hidden and j.is_canonical
      and j.owner_profile_id is null
  ) as active_job_count,
  (b.canonical_company_id is not null)::bool as resolved
from linear_job.jobtrace_companies b
left join linear_job.companies co on co.id = b.canonical_company_id
where b.id = sqlc.arg(board_id)::uuid;

-- name: GetCompanyProfileBySlug :one
-- Same profile shape, keyed by board slug or canonical slug (first board match).
select
  coalesce(co.id::text, '')::text as id,
  b.id::text as board_id,
  coalesce(nullif(co.slug, ''), b.slug)::text as slug,
  coalesce(nullif(co.name, ''), b.name)::text as name,
  coalesce(
    nullif(co.logo_url, ''),
    nullif(b.logo_url, ''),
    ''
  )::text as logo_url,
  coalesce(co.website_url, '')::text as website_url,
  coalesce(co.careers_url, '')::text as careers_url,
  coalesce(co.linkedin_url, '')::text as linkedin_url,
  coalesce(co.short_description, '')::text as short_description,
  coalesce(co.industry, '')::text as industry,
  coalesce(co.employee_range, '')::text as employee_range,
  coalesce(co.hq_city, '')::text as hq_city,
  coalesce(co.hq_region, '')::text as hq_region,
  coalesce(co.hq_country, '')::text as hq_country,
  coalesce(co.domain, nullif(b.domain, ''), '')::text as domain,
  coalesce(co.enrichment_status, 'pending')::text as enrichment_status,
  (
    select count(*)::int
    from linear_job.jobtrace_jobs j
    where j.company_id = b.id and j.status = 'active' and not j.hidden and j.is_canonical
      and j.owner_profile_id is null
  ) as active_job_count,
  (b.canonical_company_id is not null)::bool as resolved
from linear_job.jobtrace_companies b
left join linear_job.companies co on co.id = b.canonical_company_id
where b.slug = sqlc.arg(slug)
   or co.slug = sqlc.arg(slug)
order by (b.slug = sqlc.arg(slug)) desc, b.created_at asc
limit 1;

-- name: CountActiveJobsForCanonical :one
-- Active jobs across every board linked to this canonical employer.
select count(*)::int as active_job_count
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
where c.canonical_company_id = sqlc.arg(company_id)::uuid
  and j.status = 'active'
  and not j.hidden
  and j.is_canonical
  and j.owner_profile_id is null;

-- name: ListJobtraceBoardsByCanonicalID :many
select
  c.id::text as id,
  c.name,
  c.slug,
  c.domain,
  c.logo_url,
  c.logo_source
from linear_job.jobtrace_companies c
where c.canonical_company_id = sqlc.arg(company_id)::uuid
order by (c.logo_url <> '') desc, c.created_at asc
limit 20;
