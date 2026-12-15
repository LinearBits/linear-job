-- Contacts CRM lite: contacts attached to applications, plus a touch log with
-- due follow-ups. Projections cast to concrete types so sqlc never emits
-- interface{} for coalesced/nullable columns.

-- name: CreateContact :one
insert into linear_job.jobtrace_contacts
  (profile_id, company_id, company_name, full_name, role, email, linkedin_url, relationship, source, notes)
values (
  sqlc.arg(profile_id)::uuid,
  sqlc.narg(company_id)::uuid,
  sqlc.arg(company_name),
  sqlc.arg(full_name),
  sqlc.arg(role),
  sqlc.arg(email),
  sqlc.arg(linkedin_url),
  sqlc.arg(relationship),
  sqlc.arg(source),
  sqlc.arg(notes)
)
returning
  id::text as id,
  coalesce(company_id::text, '')::text as company_id,
  company_name, full_name, role, email, linkedin_url, relationship, source, notes,
  created_at, updated_at;

-- name: GetContact :one
select
  id::text as id,
  coalesce(company_id::text, '')::text as company_id,
  company_name, full_name, role, email, linkedin_url, relationship, source, notes,
  created_at, updated_at
from linear_job.jobtrace_contacts
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid;

-- name: FindContactByEmailOrLinkedIn :one
-- Dedupe key: same lower(email) or same LinkedIn URL for this profile.
select
  id::text as id,
  coalesce(company_id::text, '')::text as company_id,
  company_name, full_name, role, email, linkedin_url, relationship, source, notes,
  created_at, updated_at
from linear_job.jobtrace_contacts
where profile_id = sqlc.arg(profile_id)::uuid
  and (
    (sqlc.arg(email)::text <> '' and lower(email) = lower(sqlc.arg(email)::text))
    or (sqlc.arg(linkedin_url)::text <> '' and linkedin_url = sqlc.arg(linkedin_url)::text)
  )
limit 1;

-- name: ListContacts :many
-- Optional filter by company and/or application.
select
  c.id::text as id,
  coalesce(c.company_id::text, '')::text as company_id,
  c.company_name, c.full_name, c.role, c.email, c.linkedin_url, c.relationship, c.source, c.notes,
  c.created_at, c.updated_at
from linear_job.jobtrace_contacts c
where c.profile_id = sqlc.arg(profile_id)::uuid
  and (sqlc.narg(company_id)::uuid is null or c.company_id = sqlc.narg(company_id)::uuid)
  and (
    sqlc.narg(application_id)::uuid is null
    or c.id in (
      select ac.contact_id from linear_job.jobtrace_application_contacts ac
      where ac.application_id = sqlc.narg(application_id)::uuid
    )
  )
order by c.created_at desc
limit 500;

-- name: ListContactsPage :many
-- One page of ListContacts, newest first; the id breaks created_at ties so
-- consecutive pages never repeat or skip a contact.
select
  c.id::text as id,
  coalesce(c.company_id::text, '')::text as company_id,
  c.company_name, c.full_name, c.role, c.email, c.linkedin_url, c.relationship, c.source, c.notes,
  c.created_at, c.updated_at
from linear_job.jobtrace_contacts c
where c.profile_id = sqlc.arg(profile_id)::uuid
  and (sqlc.narg(company_id)::uuid is null or c.company_id = sqlc.narg(company_id)::uuid)
  and (
    sqlc.narg(application_id)::uuid is null
    or c.id in (
      select ac.contact_id from linear_job.jobtrace_application_contacts ac
      where ac.application_id = sqlc.narg(application_id)::uuid
    )
  )
order by c.created_at desc, c.id desc
limit sqlc.arg(page_limit)::int
offset sqlc.arg(page_offset)::int;

-- name: CountContacts :one
select count(*)::int as total
from linear_job.jobtrace_contacts c
where c.profile_id = sqlc.arg(profile_id)::uuid
  and (sqlc.narg(company_id)::uuid is null or c.company_id = sqlc.narg(company_id)::uuid)
  and (
    sqlc.narg(application_id)::uuid is null
    or c.id in (
      select ac.contact_id from linear_job.jobtrace_application_contacts ac
      where ac.application_id = sqlc.narg(application_id)::uuid
    )
  );

-- name: UpdateContact :one
update linear_job.jobtrace_contacts set
  company_id   = sqlc.narg(company_id)::uuid,
  company_name = sqlc.arg(company_name),
  full_name    = sqlc.arg(full_name),
  role         = sqlc.arg(role),
  email        = sqlc.arg(email),
  linkedin_url = sqlc.arg(linkedin_url),
  relationship = sqlc.arg(relationship),
  notes        = sqlc.arg(notes),
  updated_at   = now()
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid
returning
  id::text as id,
  coalesce(company_id::text, '')::text as company_id,
  company_name, full_name, role, email, linkedin_url, relationship, source, notes,
  created_at, updated_at;

-- name: DeleteContact :execrows
delete from linear_job.jobtrace_contacts
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid;

-- name: AttachContactToApplication :one
-- Owner-guarded: both the application and the contact must belong to the profile.
with valid as (
  select
    exists (
      select 1 from linear_job.jobtrace_applications a
      where a.id = sqlc.arg(application_id)::uuid and a.profile_id = sqlc.arg(profile_id)::uuid
    ) as has_app,
    exists (
      select 1 from linear_job.jobtrace_contacts c
      where c.id = sqlc.arg(contact_id)::uuid and c.profile_id = sqlc.arg(profile_id)::uuid
    ) as has_contact
), ins as (
  insert into linear_job.jobtrace_application_contacts (application_id, contact_id)
  select sqlc.arg(application_id)::uuid, sqlc.arg(contact_id)::uuid
  from valid
  where valid.has_app and valid.has_contact
  on conflict (application_id, contact_id) do nothing
)
select (valid.has_app and valid.has_contact)::boolean as ok from valid;

-- name: DetachContactFromApplication :execrows
delete from linear_job.jobtrace_application_contacts ac
using linear_job.jobtrace_contacts c
where ac.contact_id = c.id
  and ac.application_id = sqlc.arg(application_id)::uuid
  and ac.contact_id = sqlc.arg(contact_id)::uuid
  and c.profile_id = sqlc.arg(profile_id)::uuid
  and exists (
    select 1 from linear_job.jobtrace_applications a
    where a.id = ac.application_id and a.profile_id = sqlc.arg(profile_id)::uuid
  );

-- name: CreateContactTouch :one
-- Owner-guarded via the contact's and optional application's profile.
insert into linear_job.jobtrace_contact_touches
  (profile_id, contact_id, application_id, channel, direction, summary, follow_up_at)
select
  sqlc.arg(profile_id)::uuid,
  sqlc.arg(contact_id)::uuid,
  sqlc.narg(application_id)::uuid,
  sqlc.arg(channel),
  sqlc.arg(direction),
  sqlc.arg(summary),
  sqlc.narg(follow_up_at)::timestamptz
where exists (
  select 1 from linear_job.jobtrace_contacts c
  where c.id = sqlc.arg(contact_id)::uuid and c.profile_id = sqlc.arg(profile_id)::uuid
)
  and (
    sqlc.narg(application_id)::uuid is null
    or exists (
      select 1 from linear_job.jobtrace_applications a
      where a.id = sqlc.narg(application_id)::uuid and a.profile_id = sqlc.arg(profile_id)::uuid
    )
  )
returning
  id,
  contact_id::text as contact_id,
  coalesce(application_id::text, '')::text as application_id,
  channel, direction, summary, occurred_at, follow_up_at;

-- name: ListContactTouches :many
select
  id,
  contact_id::text as contact_id,
  coalesce(application_id::text, '')::text as application_id,
  channel, direction, summary, occurred_at, follow_up_at
from linear_job.jobtrace_contact_touches
where profile_id = sqlc.arg(profile_id)::uuid and contact_id = sqlc.arg(contact_id)::uuid
order by occurred_at desc
limit 200;

-- name: ListDueFollowUps :many
-- Due and overdue follow-ups, joined to the contact for the inbox/pipeline badge.
select
  t.id,
  t.contact_id::text as contact_id,
  coalesce(t.application_id::text, '')::text as application_id,
  t.channel, t.summary, t.follow_up_at,
  c.full_name, c.company_name
from linear_job.jobtrace_contact_touches t
join linear_job.jobtrace_contacts c on c.id = t.contact_id
where t.profile_id = sqlc.arg(profile_id)::uuid
  and t.follow_up_at is not null
  and t.follow_up_at <= sqlc.arg(now)::timestamptz
order by t.follow_up_at asc;
