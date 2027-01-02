package jobs

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

type upcomingFollowUpAppRow struct {
	AppID           string
	Title           string
	Company         string
	Status          string
	ApplyURL        string
	EmploymentType  string
	ContractType    string
	LeadPriority    string
	LeadSource      string
	NextAction      string
	DueAt           time.Time
	IsSnoozed       bool
	Kind            string
	ReminderNote    string
	ContactID       string
	ContactName     string
	ContactEmail    string
	ContactLinkedIn string
	ThreadID        string
	CounterpartMail string
}

type upcomingFollowUpContactRow struct {
	ContactID     string
	FullName      string
	CompanyName   string
	Role          string
	Email         string
	LinkedInURL   string
	Relationship  string
	LeadStatus    string
	DueAt         time.Time
	Summary       string
	ApplicationID string
	AppTitle      string
	AppStatus     string
}

type followUpHistoryStore interface {
	ListUpcomingFollowUpAppRows(ctx context.Context, profileID string, now, horizon time.Time, limit int) ([]upcomingFollowUpAppRow, error)
	ListUpcomingFollowUpContactRows(ctx context.Context, profileID string, horizon time.Time, limit int) ([]upcomingFollowUpContactRow, error)
	ListFollowUpHistoryEvents(ctx context.Context, profileID string, limit int) ([]FollowUpHistoryItem, error)
}

// ListUpcomingFollowUpAppRows returns scheduled or snoozed application follow-ups
// whose next target time falls after the 24h due-queue window.
func (r *Repository) ListUpcomingFollowUpAppRows(ctx context.Context, profileID string, now, horizon time.Time, limit int) ([]upcomingFollowUpAppRow, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 250 {
		limit = 100
	}
	rows, err := r.db.Pool().Query(ctx, `
select
  a.id::text,
  coalesce(nullif(a.job_title, ''), j.title, ''),
  coalesce(nullif(a.job_company, ''), jc.name, ''),
  a.status,
  coalesce(nullif(a.canonical_url, ''), nullif(a.source_url, ''), nullif(a.capture_payload->>'applyUrl', ''), j.apply_url, ''),
  coalesce(a.employment_type, ''),
  coalesce(a.contract_type, ''),
  coalesce(a.priority, 'medium'),
  coalesce(a.lead_source, ''),
  coalesce(a.next_action, ''),
  case
    when a.snoozed_until is not null and a.snoozed_until > $2 then a.snoozed_until
    when a.next_follow_up_at is not null and a.next_follow_up_at > $3 then a.next_follow_up_at
    else pr.due_at
  end as due_at,
  (a.snoozed_until is not null and a.snoozed_until > $2) as is_snoozed,
  case
    when a.snoozed_until is not null and a.snoozed_until > $2 then 'snoozed'
    when a.next_follow_up_at is not null and a.next_follow_up_at > $3 then 'explicit_reminder'
    else 'scheduled_reminder'
  end as cadence_kind,
  coalesce(pr.note, ''),
  coalesce(lc.contact_id, ''),
  coalesce(lc.full_name, ''),
  coalesce(lc.email, ''),
  coalesce(lc.linkedin_url, ''),
  coalesce(lt.thread_id, ''),
  coalesce(lt.counterpart, '')
from jobs.jobtrace_applications a
left join jobs.jobtrace_jobs j on j.id = a.job_id
left join jobs.jobtrace_companies jc on jc.id = j.company_id
left join lateral (
  select e.due_at, e.note
  from jobs.jobtrace_application_events e
  where e.application_id = a.id
    and e.profile_id = a.profile_id
    and e.kind = 'reminder'
    and e.completed_at is null
    and e.due_at is not null
  order by e.due_at asc
  limit 1
) pr on true
left join lateral (
  select c.id::text as contact_id, c.full_name, c.email, c.linkedin_url
  from jobs.jobtrace_application_contacts ac
  join jobs.jobtrace_contacts c on c.id = ac.contact_id and c.profile_id = a.profile_id
  where ac.application_id = a.id
  order by c.updated_at desc
  limit 1
) lc on true
left join lateral (
  select t.id::text as thread_id, t.counterpart
  from jobs.jobtrace_email_threads t
  where t.profile_id = a.profile_id
    and t.application_id = a.id
    and t.deleted_at is null
  order by t.last_message_at desc
  limit 1
) lt on true
where a.profile_id = $1
  and a.status not in ('rejected', 'withdrawn', 'no_response', 'accepted')
  and (
    (a.snoozed_until is not null and a.snoozed_until > $2)
    or ((a.snoozed_until is null or a.snoozed_until <= $2) and a.next_follow_up_at is not null and a.next_follow_up_at > $3)
    or ((a.snoozed_until is null or a.snoozed_until <= $2) and a.next_follow_up_at is null and pr.due_at is not null and pr.due_at > $3)
  )
order by due_at asc
limit $4`, pid, now, horizon, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]upcomingFollowUpAppRow, 0, 16)
	for rows.Next() {
		var row upcomingFollowUpAppRow
		if err := rows.Scan(
			&row.AppID, &row.Title, &row.Company, &row.Status, &row.ApplyURL,
			&row.EmploymentType, &row.ContractType, &row.LeadPriority, &row.LeadSource,
			&row.NextAction, &row.DueAt, &row.IsSnoozed, &row.Kind, &row.ReminderNote,
			&row.ContactID, &row.ContactName, &row.ContactEmail, &row.ContactLinkedIn,
			&row.ThreadID, &row.CounterpartMail,
		); err != nil {
			return nil, err
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

// ListUpcomingFollowUpContactRows returns CRM contacts with follow-ups scheduled
// beyond the 24h due-queue horizon.
func (r *Repository) ListUpcomingFollowUpContactRows(ctx context.Context, profileID string, horizon time.Time, limit int) ([]upcomingFollowUpContactRow, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 250 {
		limit = 100
	}
	rows, err := r.db.Pool().Query(ctx, `
select
  c.id::text,
  c.full_name,
  c.company_name,
  c.role,
  c.email,
  c.linkedin_url,
  c.relationship,
  coalesce(c.lead_status, 'new'),
  coalesce(c.next_follow_up_at, ltf.follow_up_at) as due_at,
  coalesce(lt.summary, c.notes, ''),
  coalesce(la.id::text, ''),
  coalesce(la.job_title, ''),
  coalesce(la.status, '')
from jobs.jobtrace_contacts c
left join lateral (
  select t.summary, t.application_id
  from jobs.jobtrace_contact_touches t
  where t.profile_id = c.profile_id and t.contact_id = c.id
  order by t.occurred_at desc
  limit 1
) lt on true
left join lateral (
  select t.follow_up_at
  from jobs.jobtrace_contact_touches t
  where t.profile_id = c.profile_id and t.contact_id = c.id and t.follow_up_at is not null
  order by t.occurred_at desc
  limit 1
) ltf on true
left join lateral (
  select a.id, a.job_title, a.status
  from jobs.jobtrace_applications a
  where a.profile_id = c.profile_id
    and a.status not in ('rejected', 'withdrawn', 'no_response', 'accepted')
    and (
      a.id = lt.application_id
      or exists (select 1 from jobs.jobtrace_application_contacts ac where ac.contact_id = c.id and ac.application_id = a.id)
      or (c.company_name <> '' and lower(trim(a.job_company)) = lower(trim(c.company_name)))
    )
  order by
    (a.id = lt.application_id) desc,
    exists (select 1 from jobs.jobtrace_application_contacts ac where ac.contact_id = c.id and ac.application_id = a.id) desc,
    a.updated_at desc
  limit 1
) la on true
where c.profile_id = $1
  and coalesce(c.next_follow_up_at, ltf.follow_up_at) is not null
  and coalesce(c.next_follow_up_at, ltf.follow_up_at) > $2
order by due_at asc
limit $3`, pid, horizon, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]upcomingFollowUpContactRow, 0, 16)
	for rows.Next() {
		var row upcomingFollowUpContactRow
		if err := rows.Scan(
			&row.ContactID, &row.FullName, &row.CompanyName, &row.Role,
			&row.Email, &row.LinkedInURL, &row.Relationship, &row.LeadStatus,
			&row.DueAt, &row.Summary, &row.ApplicationID, &row.AppTitle, &row.AppStatus,
		); err != nil {
			return nil, err
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

// ListFollowUpHistoryEvents returns completed follow-ups, logged outreach,
// emails, calls, and contact touches ordered most-recent first.
func (r *Repository) ListFollowUpHistoryEvents(ctx context.Context, profileID string, limit int) ([]FollowUpHistoryItem, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 250 {
		limit = 120
	}
	rows, err := r.db.Pool().Query(ctx, `
with combined as (
  select
    'app_event:' || e.id::text as id,
    'application' as target_type,
    e.application_id::text as application_id,
    coalesce(lc.contact_id, '') as contact_id,
    coalesce(nullif(a.job_title, ''), j.title, '') as job_title,
    coalesce(nullif(a.job_company, ''), jc.name, '') as company,
    a.status as status,
    e.kind as kind,
    case
      when e.kind = 'email' then 'email'
      when e.kind = 'call' then 'call'
      when e.kind = 'outreach' then 'outreach'
      when e.kind = 'reminder' then 'reminder'
      else 'note'
    end as channel,
    'outbound' as direction,
    coalesce(lc.full_name, '') as recipient_name,
    coalesce(nullif(lc.email, ''), lt.counterpart, '') as recipient_email,
    coalesce(lc.linkedin_url, '') as linkedin_url,
    coalesce(nullif(a.canonical_url, ''), nullif(a.source_url, ''), nullif(a.capture_payload->>'applyUrl', ''), j.apply_url, '') as apply_url,
    e.note as note,
    e.due_at as due_at,
    coalesce(e.completed_at, e.created_at) as occurred_at,
    a.next_follow_up_at as follow_up_at
  from jobs.jobtrace_application_events e
  join jobs.jobtrace_applications a
    on a.id = e.application_id and a.profile_id = e.profile_id
  left join jobs.jobtrace_jobs j on j.id = a.job_id
  left join jobs.jobtrace_companies jc on jc.id = j.company_id
  left join lateral (
    select c.id::text as contact_id, c.full_name, c.email, c.linkedin_url
    from jobs.jobtrace_application_contacts ac
    join jobs.jobtrace_contacts c on c.id = ac.contact_id and c.profile_id = a.profile_id
    where ac.application_id = a.id
    order by c.updated_at desc
    limit 1
  ) lc on true
  left join lateral (
    select t.counterpart
    from jobs.jobtrace_email_threads t
    where t.profile_id = a.profile_id and t.application_id = a.id and t.deleted_at is null
    order by t.last_message_at desc
    limit 1
  ) lt on true
  where e.profile_id = $1
    and (
      e.kind in ('outreach', 'email', 'call')
      or (e.kind = 'reminder' and e.completed_at is not null)
      or (e.kind = 'note' and e.completed_at is not null)
    )

  union all

  select
    'touch:' || t.id::text as id,
    'contact' as target_type,
    coalesce(t.application_id::text, '') as application_id,
    t.contact_id::text as contact_id,
    coalesce(nullif(a.job_title, ''), c.role, '') as job_title,
    coalesce(nullif(a.job_company, ''), c.company_name, '') as company,
    coalesce(a.status, c.lead_status, '') as status,
    'touch' as kind,
    t.channel as channel,
    t.direction as direction,
    c.full_name as recipient_name,
    c.email as recipient_email,
    c.linkedin_url as linkedin_url,
    coalesce(nullif(a.canonical_url, ''), nullif(a.source_url, ''), nullif(a.capture_payload->>'applyUrl', ''), '') as apply_url,
    t.summary as note,
    t.follow_up_at as due_at,
    t.occurred_at as occurred_at,
    coalesce(c.next_follow_up_at, t.follow_up_at) as follow_up_at
  from jobs.jobtrace_contact_touches t
  join jobs.jobtrace_contacts c
    on c.id = t.contact_id and c.profile_id = t.profile_id
  left join jobs.jobtrace_applications a
    on a.id = t.application_id and a.profile_id = t.profile_id
  where t.profile_id = $1
)
select
  id, target_type, application_id, contact_id, job_title, company, status,
  kind, channel, direction, recipient_name, recipient_email, linkedin_url,
  apply_url, note, due_at, occurred_at, follow_up_at
from combined
order by occurred_at desc
limit $2`, pid, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]FollowUpHistoryItem, 0, 32)
	for rows.Next() {
		var item FollowUpHistoryItem
		var dueAt, followUpAt pgtype.Timestamptz
		if err := rows.Scan(
			&item.ID, &item.TargetType, &item.ApplicationID, &item.ContactID,
			&item.JobTitle, &item.Company, &item.Status, &item.Kind,
			&item.Channel, &item.Direction, &item.RecipientName,
			&item.RecipientEmail, &item.LinkedInURL, &item.ApplyURL,
			&item.Note, &dueAt, &item.OccurredAt, &followUpAt,
		); err != nil {
			return nil, err
		}
		if dueAt.Valid {
			t := database.PgTimestamptzTime(dueAt)
			item.DueAt = &t
		}
		if followUpAt.Valid {
			t := database.PgTimestamptzTime(followUpAt)
			item.FollowUpAt = &t
		}
		out = append(out, item)
	}
	return out, rows.Err()
}
