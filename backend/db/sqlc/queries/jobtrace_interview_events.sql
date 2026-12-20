-- name: UpsertJobtraceInterviewEvent :one
insert into linear_job.jobtrace_interview_events (
  profile_id, source_message_id, thread_id, application_id, job_id, status,
  title, counterpart, summary, confidence, starts_at, ends_at, timezone,
  location, action_url
) values (
  sqlc.arg(profile_id)::uuid,
  sqlc.arg(source_message_id),
  sqlc.arg(thread_id)::uuid,
  sqlc.narg(application_id)::uuid,
  sqlc.narg(job_id)::uuid,
  sqlc.arg(status),
  sqlc.arg(title),
  sqlc.arg(counterpart),
  sqlc.arg(summary),
  sqlc.arg(confidence),
  sqlc.narg(starts_at)::timestamptz,
  sqlc.narg(ends_at)::timestamptz,
  sqlc.arg(timezone),
  sqlc.arg(location),
  sqlc.arg(action_url)
)
on conflict (source_message_id) do update
set source_message_id = excluded.source_message_id
returning
  id::text,
  profile_id,
  source_message_id,
  thread_id::text,
  coalesce(application_id::text, '')::text as application_id,
  coalesce(job_id::text, '')::text as job_id,
  status,
  title,
  counterpart,
  summary,
  confidence,
  starts_at,
  ends_at,
  timezone,
  location,
  action_url,
  created_at,
  updated_at;

-- name: ListJobtraceInterviewEvents :many
select
  id::text,
  profile_id,
  source_message_id,
  thread_id::text,
  coalesce(application_id::text, '')::text as application_id,
  coalesce(job_id::text, '')::text as job_id,
  status,
  title,
  counterpart,
  summary,
  confidence,
  starts_at,
  ends_at,
  timezone,
  location,
  action_url,
  created_at,
  updated_at
from linear_job.jobtrace_interview_events
where profile_id = sqlc.arg(profile_id)::uuid
  and (sqlc.arg(include_closed)::bool or status not in ('completed', 'dismissed'))
order by
  case status when 'action_required' then 0 when 'scheduled' then 1 else 2 end,
  starts_at asc nulls first,
  created_at desc
limit 500;

-- name: GetJobtraceInterviewEvent :one
select
  id::text,
  profile_id,
  source_message_id,
  thread_id::text,
  coalesce(application_id::text, '')::text as application_id,
  coalesce(job_id::text, '')::text as job_id,
  status,
  title,
  counterpart,
  summary,
  confidence,
  starts_at,
  ends_at,
  timezone,
  location,
  action_url,
  created_at,
  updated_at
from linear_job.jobtrace_interview_events
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid;

-- name: SetJobtraceInterviewEventStatus :one
update linear_job.jobtrace_interview_events
set status = sqlc.arg(status),
    updated_at = case when status is distinct from sqlc.arg(status) then now() else updated_at end
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid
returning
  id::text,
  profile_id,
  source_message_id,
  thread_id::text,
  coalesce(application_id::text, '')::text as application_id,
  coalesce(job_id::text, '')::text as job_id,
  status,
  title,
  counterpart,
  summary,
  confidence,
  starts_at,
  ends_at,
  timezone,
  location,
  action_url,
  created_at,
  updated_at;

-- name: ReopenJobtraceInterviewEvent :one
-- Undo for "mark handled" / "dismiss": back to scheduled when the event has a
-- time, else back to awaiting the candidate's reply. Open events are untouched.
update linear_job.jobtrace_interview_events
set status = case when starts_at is not null then 'scheduled' else 'action_required' end,
  updated_at = now()
where id = sqlc.arg(id)::uuid
  and profile_id = sqlc.arg(profile_id)::uuid
  and status in ('completed', 'dismissed')
returning
  id::text,
  profile_id,
  source_message_id,
  thread_id::text,
  coalesce(application_id::text, '')::text as application_id,
  coalesce(job_id::text, '')::text as job_id,
  status,
  title,
  counterpart,
  summary,
  confidence,
  starts_at,
  ends_at,
  timezone,
  location,
  action_url,
  created_at,
  updated_at;

-- name: ListUpcomingJobtraceInterviewEvents :many
select
  id::text,
  profile_id,
  source_message_id,
  thread_id::text,
  coalesce(application_id::text, '')::text as application_id,
  coalesce(job_id::text, '')::text as job_id,
  status,
  title,
  counterpart,
  summary,
  confidence,
  starts_at,
  ends_at,
  timezone,
  location,
  action_url,
  created_at,
  updated_at
from linear_job.jobtrace_interview_events
where status = 'scheduled'
  and starts_at > now()
  and starts_at <= sqlc.arg(horizon)::timestamptz
  and (
    not sqlc.arg(has_cursor)::bool
    or (starts_at, id) > (
      sqlc.narg(after_starts_at)::timestamptz,
      sqlc.narg(after_id)::uuid
    )
  )
order by starts_at, id
limit sqlc.arg(page_size);

-- name: ListStaleJobtraceInterviewActions :many
select
  id::text,
  profile_id,
  source_message_id,
  thread_id::text,
  coalesce(application_id::text, '')::text as application_id,
  coalesce(job_id::text, '')::text as job_id,
  status,
  title,
  counterpart,
  summary,
  confidence,
  starts_at,
  ends_at,
  timezone,
  location,
  action_url,
  created_at,
  updated_at
from linear_job.jobtrace_interview_events
where status = 'action_required'
  and created_at <= sqlc.arg(cutoff)::timestamptz
  and not exists (
    select 1 from linear_job.jobtrace_interview_event_reminders r
    where r.event_id = jobtrace_interview_events.id
      and r.reminder_key = sqlc.arg(reminder_key)
      and r.delivered_at is not null
  )
  and (
    not sqlc.arg(has_cursor)::bool
    or (created_at, id) > (
      sqlc.narg(after_created_at)::timestamptz,
      sqlc.narg(after_id)::uuid
    )
  )
order by created_at, id
limit sqlc.arg(page_size);

-- name: ClaimJobtraceInterviewReminder :one
insert into linear_job.jobtrace_interview_event_reminders (
  event_id, reminder_key, claimed_at, lease_expires_at, lease_token,
  attempt_count, last_error
)
values (
  sqlc.arg(event_id)::uuid, sqlc.arg(reminder_key), now(),
  now() + interval '5 minutes', gen_random_uuid(), 1, ''
)
on conflict (event_id, reminder_key) do update
set claimed_at = now(),
    lease_expires_at = now() + interval '5 minutes',
    lease_token = gen_random_uuid(),
    attempt_count = linear_job.jobtrace_interview_event_reminders.attempt_count + 1,
    last_error = ''
where linear_job.jobtrace_interview_event_reminders.delivered_at is null
  and linear_job.jobtrace_interview_event_reminders.lease_expires_at <= now()
returning lease_token::text;

-- name: CompleteJobtraceInterviewReminder :execrows
update linear_job.jobtrace_interview_event_reminders
set delivered_at = coalesce(delivered_at, now()),
    in_app_delivered_at = case
      when sqlc.arg(in_app_delivered)::bool then coalesce(in_app_delivered_at, now())
      else in_app_delivered_at
    end,
    email_delivered_at = case
      when sqlc.arg(email_delivered)::bool then coalesce(email_delivered_at, now())
      else email_delivered_at
    end,
    lease_expires_at = now(),
    last_error = sqlc.arg(last_error)
where event_id = sqlc.arg(event_id)::uuid
  and reminder_key = sqlc.arg(reminder_key)
  and lease_token = sqlc.arg(lease_token)::uuid
  and delivered_at is null
  and (sqlc.arg(in_app_delivered)::bool or sqlc.arg(email_delivered)::bool or sqlc.arg(email_queued)::bool);

-- name: ReleaseJobtraceInterviewReminder :execrows
update linear_job.jobtrace_interview_event_reminders
set lease_expires_at = now(),
    last_error = sqlc.arg(last_error)
where event_id = sqlc.arg(event_id)::uuid
  and reminder_key = sqlc.arg(reminder_key)
  and lease_token = sqlc.arg(lease_token)::uuid
  and delivered_at is null;
