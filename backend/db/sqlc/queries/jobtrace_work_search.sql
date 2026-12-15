-- Work-search activities a member logs by hand (migration 441). Rows are
-- addressed by the browser's own id (client_id), never the uuid, so a retried
-- save or a second upload of a device's log lands on the same row.

-- name: LockJobtraceWorkSearchActivities :exec
-- Serialises one member's inserts so the per-member cap holds under
-- concurrent saves from several tabs or devices.
select pg_advisory_xact_lock(hashtextextended('jobtrace_work_search_activities:' || sqlc.arg(profile_id)::text, 0));

-- name: ListJobtraceWorkSearchActivities :many
select *
from linear_job.jobtrace_work_search_activities
where profile_id = sqlc.arg(profile_id)::uuid
order by activity_date desc, created_at desc, client_id
limit sqlc.arg(max_rows)::int;

-- name: CountJobtraceWorkSearchActivities :one
select count(*)::int
from linear_job.jobtrace_work_search_activities
where profile_id = sqlc.arg(profile_id)::uuid;

-- name: ListJobtraceWorkSearchActivityClientIDs :many
select client_id
from linear_job.jobtrace_work_search_activities
where profile_id = sqlc.arg(profile_id)::uuid;

-- name: UpdateJobtraceWorkSearchActivity :one
update linear_job.jobtrace_work_search_activities
set activity_date  = sqlc.arg(activity_date)::date,
    category       = sqlc.arg(category),
    organization   = sqlc.arg(organization),
    role_or_topic  = sqlc.arg(role_or_topic),
    contact_person = sqlc.arg(contact_person),
    method         = sqlc.arg(method),
    result         = sqlc.arg(result),
    notes          = sqlc.arg(notes),
    updated_at     = now()
where profile_id = sqlc.arg(profile_id)::uuid
  and client_id = sqlc.arg(client_id)
returning *;

-- name: InsertJobtraceWorkSearchActivity :one
-- Returns no row when the member already has this client_id: the one-time
-- upload of a device's log keeps whatever the account already holds.
insert into linear_job.jobtrace_work_search_activities (
  profile_id, client_id, activity_date, category, organization, role_or_topic,
  contact_person, method, result, notes, created_at, updated_at
) values (
  sqlc.arg(profile_id)::uuid,
  sqlc.arg(client_id),
  sqlc.arg(activity_date)::date,
  sqlc.arg(category),
  sqlc.arg(organization),
  sqlc.arg(role_or_topic),
  sqlc.arg(contact_person),
  sqlc.arg(method),
  sqlc.arg(result),
  sqlc.arg(notes),
  coalesce(sqlc.narg(created_at)::timestamptz, now()),
  now()
)
on conflict (profile_id, client_id) do nothing
returning *;

-- name: ImportJobtraceWorkSearchActivities :many
insert into linear_job.jobtrace_work_search_activities (
  profile_id, client_id, activity_date, category, organization, role_or_topic,
  contact_person, method, result, notes, created_at, updated_at
)
select sqlc.arg(profile_id)::uuid, entry.client_id, entry.activity_date, entry.category,
       entry.organization, entry.role_or_topic, entry.contact_person, entry.method,
       entry.result, entry.notes, coalesce(entry.created_at, now()), now()
from jsonb_populate_recordset(null::linear_job.jobtrace_work_search_activities, sqlc.arg(activities)::jsonb) as entry
on conflict (profile_id, client_id) do nothing
returning client_id;

-- name: DeleteJobtraceWorkSearchActivity :execrows
delete from linear_job.jobtrace_work_search_activities
where profile_id = sqlc.arg(profile_id)::uuid
  and client_id = sqlc.arg(client_id);
