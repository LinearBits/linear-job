-- Apply-by-email inbox, threads, and Resend webhook idempotency.

-- name: SetJobtraceApplyInbox :one
update linear_job.jobtrace_applicant_profile
set apply_inbox_local_part = coalesce(nullif(apply_inbox_local_part, ''), sqlc.arg(local_part)),
    apply_inbox_address    = coalesce(nullif(apply_inbox_address, ''), sqlc.arg(address)),
    apply_inbox_enabled    = true,
    updated_at             = now()
where profile_id = sqlc.arg(profile_id)::uuid
returning
  profile_id, full_name, email, phone, location, address,
  work_authorized, needs_sponsorship, willing_to_relocate, salary_expectation,
  linkedin_url, github_url, portfolio_url, gender, veteran_status, disability_status, extra,
  coalesce(apply_inbox_local_part, '') as apply_inbox_local_part,
  coalesce(apply_inbox_address, '') as apply_inbox_address,
  apply_inbox_enabled,
  created_at, updated_at;

-- name: EnsureJobtraceApplicantProfileRow :exec
insert into linear_job.jobtrace_applicant_profile (profile_id)
values (sqlc.arg(profile_id)::uuid)
on conflict (profile_id) do nothing;

-- name: SetJobtraceJobApplyEmail :exec
update linear_job.jobtrace_jobs
set apply_email = sqlc.arg(apply_email)
where id = sqlc.arg(id)::uuid;

-- name: GetJobtraceJobApplyEmail :one
select apply_email, apply_url
from linear_job.jobtrace_jobs
where id = sqlc.arg(id)::uuid;

-- name: ResendWebhookEventExists :one
select exists (
  select 1 from linear_job.resend_webhook_events
  where event_id = sqlc.arg(event_id)
)::bool;

-- name: TryInsertResendWebhookEvent :execrows
insert into linear_job.resend_webhook_events (event_id, event_type)
values (sqlc.arg(event_id), sqlc.arg(event_type))
on conflict (event_id) do nothing;

-- name: InsertJobtraceEmailThread :one
insert into linear_job.jobtrace_email_threads (
  profile_id, application_id, job_id, subject, counterpart
) values (
  sqlc.arg(profile_id)::uuid,
  sqlc.narg(application_id)::uuid,
  sqlc.narg(job_id)::uuid,
  sqlc.arg(subject),
  sqlc.arg(counterpart)
)
returning
  id::text, profile_id, coalesce(application_id::text, '')::text as application_id,
  coalesce(job_id::text, '')::text as job_id, subject, counterpart, last_message_at, created_at;

-- name: TouchJobtraceEmailThread :exec
update linear_job.jobtrace_email_threads
set last_message_at = now()
where id = sqlc.arg(id)::uuid;

-- name: InsertJobtraceEmailMessage :one
insert into linear_job.jobtrace_email_messages (
  thread_id, profile_id, direction, provider_id, from_address, to_addresses,
  subject, body_text, body_html, raw_payload
) values (
  sqlc.arg(thread_id)::uuid,
  sqlc.arg(profile_id)::uuid,
  sqlc.arg(direction),
  sqlc.arg(provider_id),
  sqlc.arg(from_address),
  sqlc.arg(to_addresses),
  sqlc.arg(subject),
  sqlc.arg(body_text),
  sqlc.arg(body_html),
  sqlc.arg(raw_payload)
)
on conflict (provider_id) where provider_id <> '' do update
  set thread_id = jobtrace_email_messages.thread_id
  where jobtrace_email_messages.profile_id = excluded.profile_id
returning
  id, thread_id::text, profile_id, direction, provider_id, from_address, to_addresses,
  subject, body_text, body_html, raw_payload, label, read_at, received_at;

-- name: ListJobtraceEmailMessages :many
select
  id, thread_id::text, profile_id, direction, provider_id, from_address, to_addresses,
  subject, body_text, body_html, raw_payload, label, read_at, received_at
from linear_job.jobtrace_email_messages
where thread_id = sqlc.arg(thread_id)::uuid and profile_id = sqlc.arg(profile_id)::uuid
order by received_at asc, id asc;

-- name: SetJobtraceEmailMessageLabel :execrows
-- Owner-scoped so a caller cannot label another profile's mail.
update linear_job.jobtrace_email_messages
set label = sqlc.arg(label)
where id = sqlc.arg(id) and profile_id = sqlc.arg(profile_id)::uuid;

-- name: MarkJobtraceEmailThreadRead :execrows
-- Inbound-only, matching CountJobtraceEmailUnread: the rowcount is what the
-- client subtracts from the unread badge, so flipping the user's own outbound
-- messages here would over-decrement it.
update linear_job.jobtrace_email_messages
set read_at = now()
where thread_id = sqlc.arg(thread_id)::uuid and profile_id = sqlc.arg(profile_id)::uuid
  and read_at is null and direction = 'inbound';

-- name: MarkAllJobtraceEmailMessagesRead :execrows
update linear_job.jobtrace_email_messages
set read_at = now()
where profile_id = sqlc.arg(profile_id)::uuid and read_at is null and direction = 'inbound';

-- name: GetJobtraceEmailMessageByProviderID :one
-- Webhook retries can arrive after the message insert but before the webhook
-- event is committed. Resolve the existing row before creating another thread.
select
  id, thread_id::text, profile_id, direction, provider_id, from_address, to_addresses,
  subject, body_text, body_html, raw_payload, label, read_at, received_at
from linear_job.jobtrace_email_messages
where profile_id = sqlc.arg(profile_id)::uuid
  and provider_id = sqlc.arg(provider_id)
  and provider_id <> ''
limit 1;

-- name: ClaimJobtraceEmailForward :one
with candidate as (
  select message_id
  from linear_job.jobtrace_email_forward_outbox
  where delivered_at is null
    and attempts < 12
    and next_attempt_at <= now()
    and (lease_expires_at is null or lease_expires_at <= now())
  order by next_attempt_at, message_id
  for update skip locked
  limit 1
)
update linear_job.jobtrace_email_forward_outbox o
set lease_token = sqlc.arg(lease_token),
    lease_expires_at = sqlc.arg(lease_expires_at),
    attempts = o.attempts + 1,
    updated_at = now()
from candidate c
where o.message_id = c.message_id
returning o.message_id, o.profile_id, o.to_address, o.attempts, o.lease_token;

-- name: GetJobtraceEmailForwardPayload :one
select
  o.message_id, o.profile_id, o.to_address, o.attempts, o.lease_token,
  m.thread_id::text as thread_id, m.from_address, m.subject, m.body_text
from linear_job.jobtrace_email_forward_outbox o
join linear_job.jobtrace_email_messages m on m.id = o.message_id
where o.message_id = sqlc.arg(message_id)
  and o.lease_token = sqlc.arg(lease_token)
  and o.delivered_at is null;

-- name: MarkJobtraceEmailForwardDelivered :execrows
update linear_job.jobtrace_email_forward_outbox
set provider_id = sqlc.arg(provider_id),
    delivered_at = now(),
    lease_token = '',
    lease_expires_at = null,
    last_error = '',
    updated_at = now()
where message_id = sqlc.arg(message_id)
  and lease_token = sqlc.arg(lease_token)
  and delivered_at is null;

-- name: RescheduleJobtraceEmailForward :execrows
update linear_job.jobtrace_email_forward_outbox
set next_attempt_at = sqlc.arg(next_attempt_at),
    lease_token = '',
    lease_expires_at = null,
    last_error = sqlc.arg(last_error),
    updated_at = now()
where message_id = sqlc.arg(message_id)
  and lease_token = sqlc.arg(lease_token)
  and delivered_at is null;
