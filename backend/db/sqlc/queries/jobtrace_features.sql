-- Canonical deduplication, source provenance, and 20-feature Jobs queries.

-- name: UpsertJobSourceSighting :exec
insert into jobs.jobtrace_job_sources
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

-- name: ResolveCanonicalJobID :one
select coalesce(canonical_job_id, id)::text as canonical_id
from jobs.jobtrace_jobs
where id = sqlc.arg(job_id)::uuid;

-- name: InsertApplicationEvent :one
insert into jobs.jobtrace_application_events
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
from jobs.jobtrace_application_events
where application_id = sqlc.arg(application_id)::uuid and profile_id = sqlc.arg(profile_id)::uuid
order by created_at desc
limit 100;

-- name: CompleteApplicationReminder :execrows
update jobs.jobtrace_application_events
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
from jobs.jobtrace_application_events e
join jobs.jobtrace_applications a on a.id = e.application_id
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
from jobs.jobtrace_applications a
where a.profile_id = sqlc.arg(profile_id)::uuid
  and a.status in ('applied', 'interviewing')
  and jobs.application_history_reason(a) = ''
  and coalesce(a.pipeline_activity_at,a.applied_at,a.created_at) <= now() - make_interval(days => sqlc.arg(quiet_days)::int)
order by stage_since asc
limit 50;

-- Offers CRUD

-- name: CreateJobOffer :one
insert into jobs.jobtrace_offers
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
from jobs.jobtrace_offers
where profile_id = sqlc.arg(profile_id)::uuid
order by updated_at desc
limit 500;

-- name: UpdateJobOffer :one
update jobs.jobtrace_offers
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
    expires_at = case when sqlc.arg(set_expires_at)::bool then sqlc.narg(expires_at)::timestamptz else expires_at end,
    updated_at = now()
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid
returning id::text, profile_id::text, coalesce(application_id::text, '')::text as application_id,
  company_name, role_title, currency, base_salary, annual_bonus_pct::float8, sign_on_bonus,
  equity_total, equity_vest_years, benefits_annual, pto_days, remote, location, status, notes, expires_at, created_at, updated_at;

-- name: DeleteJobOffer :execrows
delete from jobs.jobtrace_offers
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid;

-- Interview Prep Notes & Debriefs

-- name: CreateInterviewPrepNote :one
insert into jobs.jobtrace_interview_prep_notes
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
from jobs.jobtrace_interview_prep_notes
where profile_id = sqlc.arg(profile_id)::uuid
  and (sqlc.narg(application_id)::uuid is null or application_id = sqlc.narg(application_id)::uuid)
order by coalesce(scheduled_at, created_at) desc
limit 500;

-- name: UpdateInterviewPrepNote :one
update jobs.jobtrace_interview_prep_notes
set round_name = coalesce(sqlc.narg(round_name), round_name),
    round_type = coalesce(sqlc.narg(round_type), round_type),
    scheduled_at = case when sqlc.arg(set_scheduled_at)::bool then sqlc.narg(scheduled_at)::timestamptz else scheduled_at end,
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
delete from jobs.jobtrace_interview_prep_notes
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid;

-- Company Watchlist
