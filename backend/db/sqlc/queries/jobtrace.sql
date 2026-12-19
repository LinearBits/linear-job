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
  count(*) filter (where status = 'in_progress')::int as in_progress,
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
    in_progress_started_at = case
      when coalesce(sqlc.narg(status), status) = 'in_progress' and (status <> 'in_progress' or in_progress_started_at is null) then now()
      else in_progress_started_at
    end,
    in_progress_reminded_at = case
      when coalesce(sqlc.narg(status), status) <> status then null
      else in_progress_reminded_at
    end,
    in_progress_reminder_count = case
      when coalesce(sqlc.narg(status), status) <> status then 0
      else in_progress_reminder_count
    end,
    updated_at        = now()
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid
returning id::text;

-- name: DeleteJobtraceApplication :execrows
delete from linear_job.jobtrace_applications
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid;
