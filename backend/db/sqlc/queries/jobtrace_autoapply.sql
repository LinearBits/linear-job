-- name: GetJobtraceApplicantProfile :one
select
  profile_id,
  full_name,
  email,
  phone,
  location,
  address,
  work_authorized,
  needs_sponsorship,
  willing_to_relocate,
  salary_expectation,
  linkedin_url,
  github_url,
  portfolio_url,
  gender,
  veteran_status,
  disability_status,
  extra,
  coalesce(apply_inbox_local_part, '') as apply_inbox_local_part,
  coalesce(apply_inbox_address, '') as apply_inbox_address,
  apply_inbox_enabled,
  created_at,
  updated_at
from jobs.jobtrace_applicant_profile
where profile_id = $1::uuid;

-- name: UpsertJobtraceApplicantProfile :one
insert into jobs.jobtrace_applicant_profile (
  profile_id, full_name, email, phone, location, address,
  work_authorized, needs_sponsorship, willing_to_relocate, salary_expectation,
  linkedin_url, github_url, portfolio_url, gender, veteran_status, disability_status, extra
) values (
  sqlc.arg(profile_id)::uuid, sqlc.arg(full_name), sqlc.arg(email), sqlc.arg(phone), sqlc.arg(location), sqlc.arg(address),
  sqlc.arg(work_authorized), sqlc.arg(needs_sponsorship), sqlc.arg(willing_to_relocate), sqlc.arg(salary_expectation),
  sqlc.arg(linkedin_url), sqlc.arg(github_url), sqlc.arg(portfolio_url), sqlc.arg(gender), sqlc.arg(veteran_status), sqlc.arg(disability_status), sqlc.arg(extra)
)
on conflict (profile_id) do update
  set full_name           = excluded.full_name,
      email               = excluded.email,
      phone               = excluded.phone,
      location            = excluded.location,
      address             = excluded.address,
      work_authorized     = excluded.work_authorized,
      needs_sponsorship   = excluded.needs_sponsorship,
      willing_to_relocate = excluded.willing_to_relocate,
      salary_expectation  = excluded.salary_expectation,
      linkedin_url        = excluded.linkedin_url,
      github_url          = excluded.github_url,
      portfolio_url       = excluded.portfolio_url,
      gender              = excluded.gender,
      veteran_status      = excluded.veteran_status,
      disability_status   = excluded.disability_status,
      extra               = excluded.extra,
      updated_at          = now()
returning
  profile_id, full_name, email, phone, location, address,
  work_authorized, needs_sponsorship, willing_to_relocate, salary_expectation,
  linkedin_url, github_url, portfolio_url, gender, veteran_status, disability_status, extra,
  coalesce(apply_inbox_local_part, '') as apply_inbox_local_part,
  coalesce(apply_inbox_address, '') as apply_inbox_address,
  apply_inbox_enabled,
  created_at, updated_at;

-- name: ListJobtraceAnswers :many
select id::text, profile_id, category, question, answer, is_default, created_at, updated_at
from jobs.jobtrace_answers
where profile_id = $1::uuid
order by category asc, created_at asc;

-- name: PageJobtraceAnswers :many
with matching as (
  select id::text as id, profile_id, category, question, answer, is_default, created_at, updated_at,
    row_number() over (partition by category order by created_at desc, id desc)::int as row_number,
    count(*) over (partition by category)::int as category_total
  from jobs.jobtrace_answers
  where profile_id = sqlc.arg(profile_id)::uuid
    and (not sqlc.arg(favorites_only)::bool or id = any(sqlc.arg(favorite_ids)::uuid[]))
    and (sqlc.arg(category_filter)::text = '' or category = sqlc.arg(category_filter)::text)
    and (sqlc.arg(search_query)::text = ''
      or position(lower(sqlc.arg(search_query)::text) in lower(question)) > 0
      or position(lower(sqlc.arg(search_query)::text) in lower(answer)) > 0)
)
select id, profile_id, category, question, answer, is_default, created_at, updated_at, category_total
from matching
where row_number > sqlc.arg(page_offset)::int
  and row_number <= sqlc.arg(page_offset)::int + sqlc.arg(page_limit)::int
order by category asc, row_number asc;

-- name: GetJobtraceAnswerLibraryStats :one
select count(distinct category)::int as covered_categories,
  count(*) filter (where is_default)::int as default_count
from jobs.jobtrace_answers
where profile_id = $1::uuid;

-- name: InsertJobtraceAnswer :one
insert into jobs.jobtrace_answers (profile_id, category, question, answer, is_default)
values (sqlc.arg(profile_id)::uuid, sqlc.arg(category), sqlc.arg(question), sqlc.arg(answer), sqlc.arg(is_default))
returning id::text, profile_id, category, question, answer, is_default, created_at, updated_at;

-- name: UpdateJobtraceAnswer :one
update jobs.jobtrace_answers
set category   = coalesce(sqlc.narg(category), category),
    question   = coalesce(sqlc.narg(question), question),
    answer     = coalesce(sqlc.narg(answer), answer),
    is_default = coalesce(sqlc.narg(is_default), is_default),
    updated_at = now()
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid
returning id::text, profile_id, category, question, answer, is_default, created_at, updated_at;

-- name: DeleteJobtraceAnswer :execrows
delete from jobs.jobtrace_answers
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid;

-- name: ListJobtraceCoverLetters :many
select id::text, profile_id, coalesce(job_id::text, '')::text as job_id, title, job_title, job_company, body, tone, source, model, created_at, updated_at
from jobs.jobtrace_cover_letters
where profile_id = $1::uuid
order by created_at desc;

-- name: PageJobtraceCoverLetters :many
select id::text, profile_id, coalesce(job_id::text, '')::text as job_id, title, job_title, job_company, body, tone, source, model, created_at, updated_at
from jobs.jobtrace_cover_letters
where profile_id = sqlc.arg(profile_id)::uuid
  and (sqlc.arg(search_query)::text = ''
    or position(lower(sqlc.arg(search_query)::text) in lower(title)) > 0
    or position(lower(sqlc.arg(search_query)::text) in lower(job_title)) > 0
    or position(lower(sqlc.arg(search_query)::text) in lower(job_company)) > 0
    or position(lower(sqlc.arg(search_query)::text) in lower(body)) > 0)
order by created_at desc, id desc
limit sqlc.arg(page_limit)::int offset sqlc.arg(page_offset)::int;

-- name: GetJobtraceCoverLetter :one
select id::text, profile_id, coalesce(job_id::text, '')::text as job_id, title, job_title, job_company, body, tone, source, model, created_at, updated_at
from jobs.jobtrace_cover_letters
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid;

-- name: InsertJobtraceCoverLetter :one
insert into jobs.jobtrace_cover_letters (profile_id, job_id, title, job_title, job_company, body, tone, source, model)
values (sqlc.arg(profile_id)::uuid, sqlc.narg(job_id)::uuid, sqlc.arg(title), sqlc.arg(job_title), sqlc.arg(job_company), sqlc.arg(body), sqlc.arg(tone), sqlc.arg(source), sqlc.arg(model))
returning id::text, profile_id, coalesce(job_id::text, '')::text as job_id, title, job_title, job_company, body, tone, source, model, created_at, updated_at;

-- name: UpdateJobtraceCoverLetter :one
update jobs.jobtrace_cover_letters
set title      = coalesce(sqlc.narg(title), title),
    body       = coalesce(sqlc.narg(body), body),
    tone       = coalesce(sqlc.narg(tone), tone),
    source     = case when sqlc.narg(body) <> body then 'manual' else source end,
    updated_at = now()
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid
returning id::text, profile_id, coalesce(job_id::text, '')::text as job_id, title, job_title, job_company, body, tone, source, model, created_at, updated_at;

-- name: DeleteJobtraceCoverLetter :execrows
delete from jobs.jobtrace_cover_letters
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid;

-- name: GetJobtraceApplyPreferences :one
select profile_id, titles, locations, remote_pref, match_floor, daily_cap, sources, excluded_companies, autopilot_enabled, created_at, updated_at
from jobs.jobtrace_apply_preferences
where profile_id = $1::uuid;

-- name: UpsertJobtraceApplyPreferences :one
insert into jobs.jobtrace_apply_preferences (profile_id, titles, locations, remote_pref, match_floor, daily_cap, sources, excluded_companies, autopilot_enabled)
values (sqlc.arg(profile_id)::uuid, sqlc.arg(titles), sqlc.arg(locations), sqlc.arg(remote_pref), sqlc.arg(match_floor), sqlc.arg(daily_cap), sqlc.arg(sources), sqlc.arg(excluded_companies), sqlc.arg(autopilot_enabled))
on conflict (profile_id) do update
  set titles             = excluded.titles,
      locations          = excluded.locations,
      remote_pref        = excluded.remote_pref,
      match_floor        = excluded.match_floor,
      daily_cap          = excluded.daily_cap,
      sources            = excluded.sources,
      excluded_companies = excluded.excluded_companies,
      autopilot_enabled  = excluded.autopilot_enabled,
      updated_at         = now()
returning profile_id, titles, locations, remote_pref, match_floor, daily_cap, sources, excluded_companies, autopilot_enabled, created_at, updated_at;

-- name: ListJobtraceAutopilotProfiles :many
-- Profiles with recommendation-queue refresh enabled. The worker only saves
-- private review candidates; it never submits or emails applications. Request
-- handlers remain the source of truth for submission entitlements and credits.
-- Keyset-paginated by profile_id, capped per pass so the query stays bounded as
-- the autopilot-enabled set grows; the caller resumes from the last profile_id
-- it saw, cycling back to the start once a pass returns fewer than the cap.
-- There's no processing-touched timestamp on this row to self-cursor by (unlike
-- the poll loop's last_polled_at), so the sweep uses the primary key instead.
select pr.profile_id, pr.titles, pr.locations, pr.remote_pref, pr.match_floor, pr.daily_cap, pr.sources, pr.excluded_companies, pr.autopilot_enabled, pr.created_at, pr.updated_at
from jobs.jobtrace_apply_preferences pr
where pr.autopilot_enabled = true
  and pr.profile_id > sqlc.arg(cursor)::uuid
order by pr.profile_id asc
limit sqlc.arg(lim)::int;

-- name: UpsertJobtraceReviewDecision :one
insert into jobs.jobtrace_review_decisions (profile_id, job_id, decision, reason, snooze_until)
values (sqlc.arg(profile_id)::uuid, sqlc.arg(job_id)::uuid, sqlc.arg(decision), sqlc.arg(reason), sqlc.narg(snooze_until)::timestamptz)
on conflict (profile_id, job_id) do update
  set decision     = excluded.decision,
      reason       = excluded.reason,
      snooze_until = excluded.snooze_until
returning id, profile_id, job_id::text, decision, reason, snooze_until, created_at;

-- name: ListJobtraceReviewedJobIDs :many
-- All job ids a profile has already decided on OR already tracks — used to
-- exclude them from the Quick Review feed. A skip whose snooze_until has passed
-- is deliberately NOT returned: that is what makes "Skip for now" temporary.
-- A null snooze_until still hides the row forever (apply/decline always mean
-- that, and pre-049 skips were backfilled null).
select job_id::text from jobs.jobtrace_review_decisions
where profile_id = $1::uuid
  and (decision <> 'skip' or snooze_until is null or snooze_until > now())
union
select job_id::text from jobs.jobtrace_applications where profile_id = $1::uuid and job_id is not null;

-- name: ListJobtraceDeclinedJobs :many
-- The decline list, so a decline can be reviewed and undone instead of being
-- write-only. Joined to the job so the UI can name what was declined.
select
  d.id,
  d.job_id::text as job_id,
  d.decision,
  d.reason,
  d.snooze_until,
  d.created_at,
  j.title,
  j.location,
  j.remote,
  j.department,
  j.apply_url,
  j.status as job_status,
  c.name as company_name,
  c.slug as company_slug,
  c.logo_url as company_logo_url
from jobs.jobtrace_review_decisions d
join jobs.jobtrace_jobs j on j.id = d.job_id
join jobs.jobtrace_companies c on c.id = j.company_id
where d.profile_id = sqlc.arg(profile_id)::uuid
  and d.decision = 'decline'
order by d.created_at desc, d.id desc
limit sqlc.arg(lim)::int offset sqlc.arg(off)::int;

-- name: CountJobtraceDeclinedJobs :one
-- The total for ListJobtraceDeclinedJobs' pager. A decline is only reachable
-- through this list (it is excluded from the review deck), so without a pager
-- everything past the first page would be unreachable and un-undoable.
select count(*)::bigint
from jobs.jobtrace_review_decisions d
join jobs.jobtrace_jobs j on j.id = d.job_id
join jobs.jobtrace_companies c on c.id = j.company_id
where d.profile_id = sqlc.arg(profile_id)::uuid
  and d.decision = 'decline';

-- name: DeleteJobtraceReviewDecision :execrows
-- Undo: dropping the row returns the job to the Quick Review feed. Owner-scoped,
-- and :execrows so the caller can tell "undone" from "was never decided".
delete from jobs.jobtrace_review_decisions
where profile_id = sqlc.arg(profile_id)::uuid and job_id = sqlc.arg(job_id)::uuid;

-- name: GetJobtraceCreditBalance :one
select balance from jobs.jobtrace_apply_credits where profile_id = $1::uuid;

-- name: EnsureJobtraceCreditBalance :exec
-- Seeds a first balance once, with its initial_grant ledger row, so the
-- ledger adds up to the balance from the start.
with seeded as (
  insert into jobs.jobtrace_apply_credits (profile_id, balance)
  values ($1::uuid, $2)
  on conflict (profile_id) do nothing
  returning profile_id, balance
)
insert into jobs.jobtrace_credit_ledger (profile_id, delta, reason, ref_id)
select profile_id, balance, 'initial_grant', ''
  from seeded
 where balance > 0;

-- name: AdjustJobtraceCreditBalance :one
-- Guards against going negative: returns the row unchanged (no error) if the
-- balance would drop below zero, and the caller checks rows_affected.
update jobs.jobtrace_apply_credits
set balance    = balance + sqlc.arg(delta)::int,
    updated_at = now()
where profile_id = sqlc.arg(profile_id)::uuid and balance + sqlc.arg(delta)::int >= 0
returning balance;

-- name: InsertJobtraceCreditLedger :exec
insert into jobs.jobtrace_credit_ledger (profile_id, delta, reason, ref_id)
values ($1::uuid, $2, $3, $4);

-- name: ListJobtraceCreditLedger :many
select id, profile_id, delta, reason, ref_id, created_at
from jobs.jobtrace_credit_ledger
where profile_id = $1::uuid
order by created_at desc
limit 50;

-- name: CountJobtraceEmailAppliesInWindow :one
-- Counts email applies that actually went out within the last N hours, so
-- autopilot can enforce a real per-day cap across passes and process restarts
-- rather than a per-pass one. Durable operations are counted only after the
-- provider accepted the message. Applications created before the outbox migration
-- have no operation row, so their historical applied_at remains the fallback.
select count(*)::int
from jobs.jobtrace_applications a
left join jobs.jobtrace_email_apply_operations o
  on o.application_id = a.id
 and o.profile_id = a.profile_id
where a.profile_id = sqlc.arg(profile_id)::uuid
  and a.apply_method = 'email'
  and (
    (o.state in ('sent', 'completed')
      and o.sent_at >= now() - (sqlc.arg(window_hours)::int * interval '1 hour'))
    or
    (o.id is null
      and a.applied_at >= now() - (sqlc.arg(window_hours)::int * interval '1 hour'))
  );

-- name: LockJobtraceCreditBalance :one
-- Row-locks the credit balance so a per-cycle grant serializes against any
-- concurrent grant for the same profile (the monthly-grant idempotency gate).
select balance from jobs.jobtrace_apply_credits
where profile_id = $1::uuid
for update;

-- name: SumJobtraceMonthlyGrantForPeriod :one
-- Total monthly-grant credits already applied for one canonical calendar cycle (keyed by
-- ref_id = the period). Lets a grant top up incrementally: the first grant of a
-- period adds the full allotment, a mid-cycle upgrade adds only the difference,
-- and a re-delivered event / downgrade adds nothing. Purchased packs live under
-- a different reason, so they never suppress the recurring grant.
select coalesce(sum(delta), 0)::int from jobs.jobtrace_credit_ledger
where profile_id = sqlc.arg(profile_id)::uuid
  and reason = 'monthly_grant'
  and ref_id = sqlc.arg(ref_id);

-- name: InsertJobtraceNotification :one
insert into jobs.jobtrace_notifications (profile_id, kind, title, body, job_id, application_id)
values (sqlc.arg(profile_id)::uuid, sqlc.arg(kind), sqlc.arg(title), sqlc.arg(body), sqlc.narg(job_id)::uuid, sqlc.narg(application_id)::uuid)
returning id, profile_id, kind, title, body, coalesce(job_id::text, '')::text as job_id, coalesce(application_id::text, '')::text as application_id, read_at, created_at;

-- name: ListJobtraceNotifications :many
-- Before transactional deletion, the application FK nulled the link on old run alerts.
-- Only run notifications carry this prefix. Account-level AI Apply alerts remain visible.
-- Older handoffs and expiry alerts omitted the run ID. Infer it only when the
-- application has one run and the notification's timestamp fits that run.
with linked as (
  select n.*, r.id as run_id, r.status as run_status, r.reason as run_reason
  from jobs.jobtrace_notifications n
  left join jobs.jobtrace_ai_apply_runs r
    on n.kind = 'ai_apply' and (n.title like 'AI Apply needs you: %' or n.title like 'AI Apply stopped waiting: %')
    and r.profile_id = n.profile_id and r.application_id = n.application_id
    and (split_part(n.body, chr(10), 1) = 'ai-apply-run:' || r.id::text
      or (n.body not like 'ai-apply-run:%'
        and n.created_at >= r.created_at
        and (r.finished_at is null or n.created_at <= r.finished_at or n.title like 'AI Apply stopped waiting: %')
        and not exists (
          select 1 from jobs.jobtrace_ai_apply_runs other
          where other.profile_id = r.profile_id and other.application_id = r.application_id and other.id <> r.id
        )))
  where n.profile_id = sqlc.arg(profile_id)::uuid
    and not (n.kind = 'ai_apply' and n.application_id is null and n.body like 'ai-apply-run:%')
), alerts as (
  select n.id, n.profile_id, n.kind, n.job_id, n.application_id, n.read_at, n.created_at,
    (case
      when n.title like 'AI Apply needs you: %' and n.run_status = 'submitted' and n.run_reason = 'finished by you'
        then 'Applied: ' || substr(n.title, length('AI Apply needs you: ') + 1)
      when n.title like 'AI Apply needs you: %' and n.run_status = 'failed' and n.run_reason like 'expired after waiting % days for you'
        then 'AI Apply stopped waiting: ' || substr(n.title, length('AI Apply needs you: ') + 1)
      else n.title end)::text as title,
    (case
      when n.title like 'AI Apply needs you: %' and n.run_status = 'submitted' and n.run_reason = 'finished by you'
        then 'ai-apply-run:' || n.run_id::text || chr(10) || 'You marked this application as applied.'
      when n.title like 'AI Apply needs you: %' and n.run_status = 'failed' and n.run_reason like 'expired after waiting % days for you'
        then 'ai-apply-run:' || n.run_id::text || chr(10) || 'This handoff expired. Open the run to review it or retry.'
      when n.run_id is not null and n.body not like 'ai-apply-run:%'
        then 'ai-apply-run:' || n.run_id::text || chr(10) || n.body
      else n.body end)::text as body
  from linked n
)
select id, profile_id, kind, title, body, coalesce(job_id::text, '')::text as job_id, coalesce(application_id::text, '')::text as application_id, read_at, created_at
from alerts
where (
    not sqlc.arg(updates_only)::boolean
    or not (
      kind in ('email_reply', 'interview_request')
      and (body like 'mail-thread:%' or position(chr(10) || 'mail-thread:' in body) > 0)
    )
  )
  and (
    sqlc.arg(search_query)::text = ''
    or position(lower(sqlc.arg(search_query)::text) in lower(title)) > 0
    or position(lower(sqlc.arg(search_query)::text) in lower(body)) > 0
  )
order by created_at desc, id desc
limit sqlc.arg(page_limit)::int offset sqlc.arg(page_offset)::int;

-- name: CountJobtraceUnreadNotifications :one
select count(*)::int as unread,
  count(*) filter (where not (
    kind in ('email_reply', 'interview_request')
    and (body like 'mail-thread:%' or position(chr(10) || 'mail-thread:' in body) > 0)
  ))::int as unread_updates
from jobs.jobtrace_notifications
where profile_id = $1::uuid and read_at is null
  and not (kind = 'ai_apply' and application_id is null and body like 'ai-apply-run:%');

-- name: MarkJobtraceNotificationRead :execrows
update jobs.jobtrace_notifications
set read_at = now()
where id = sqlc.arg(id) and profile_id = sqlc.arg(profile_id)::uuid and read_at is null;

-- name: MarkAllJobtraceNotificationsRead :execrows
update jobs.jobtrace_notifications
set read_at = now()
where profile_id = $1::uuid and read_at is null;

-- name: SetJobtraceApplicationKit :one
-- Rebuilding a kit without a cover letter preserves any previously-linked one:
-- coalesce keeps the existing cover_letter_id when the arg is null instead of
-- silently unlinking it.
update jobs.jobtrace_applications
set cover_letter_id  = coalesce(sqlc.narg(cover_letter_id)::uuid, cover_letter_id),
    kit_ready         = sqlc.arg(kit_ready),
    answers_snapshot  = sqlc.arg(answers_snapshot),
    updated_at        = now()
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid
returning id::text;

-- name: SubmitJobtraceApplication :one
-- Atomic apply claim: only transitions a 'saved' application to 'applied', so a
-- re-submit/replay or a concurrent apply returns zero rows (already applied /
-- advanced in the pipeline) rather than re-charging a credit or resetting a
-- later status back to 'applied'. The RETURNING id present ⇔ this call won the claim.
update jobs.jobtrace_applications
set status       = 'applied',
    apply_method = sqlc.arg(apply_method),
    applied_at   = coalesce(applied_at, now()),
    updated_at   = now()
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid and status = 'saved'
returning id::text;

-- name: RevertJobtraceApplicationApply :execrows
-- Rolls an application back from 'applied' to 'saved' when the credit charge or
-- email send that followed a successful claim failed, so the user can retry.
-- Clears applied_at too, so a later re-apply stamps a fresh timestamp and the
-- per-day send-cap window stays accurate.
update jobs.jobtrace_applications
set status       = 'saved',
    applied_at   = null,
    updated_at   = now()
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid
  and status = 'applied' and apply_method = sqlc.arg(apply_method);
