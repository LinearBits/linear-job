package jobs

import (
	"context"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

// followUpRankedSQL is the caller's 200 most pressing open applications: every
// read of the queue starts from the same rows.
const followUpRankedSQL = `
from (
  select app.*,
    row_number() over (order by
      (least(app.next_follow_up_at, due.next_due_at) <= now() + interval '24 hours') desc nulls last,
      (app.status in ('offer', 'interviewing', 'in_progress')) desc,
      (app.priority = 'high') desc,
      coalesce(app.pipeline_activity_at, app.applied_at, app.updated_at) asc
    ) as queue_rank
  from linear_job.jobtrace_applications app
  left join (
    select application_id, min(due_at) as next_due_at
    from linear_job.jobtrace_application_events
    where profile_id = $1 and kind = 'reminder' and completed_at is null and due_at is not null
    group by application_id
  ) due on due.application_id = app.id
  where app.profile_id = $1
    and app.status in ('saved', 'in_progress', 'applied', 'interviewing', 'offer')
    and (app.snoozed_until is null or app.snoozed_until <= now())
  order by queue_rank
  limit 200
) a`

// followUpSignalsSQL is what the cadence rules read about one application: its
// last finished interview round, and its outreach and reminders.
const followUpSignalsSQL = `
left join lateral (
  select p.id, p.round_name, coalesce(p.scheduled_at, p.updated_at) as past_round_at
  from linear_job.jobtrace_interview_prep_notes p
  where p.application_id = a.id and p.profile_id = a.profile_id
    and p.thank_you_sent_at is null
    and (p.outcome in ('passed', 'mixed') or (p.scheduled_at is not null and p.scheduled_at < now()))
  order by coalesce(p.scheduled_at, p.updated_at) desc
  limit 1
) lp on true
left join lateral (
  select
    max(e.completed_at) filter (where e.kind in ('note','reminder')) as last_completed_at,
    max(e.created_at) filter (where e.kind = 'outreach') as last_outreach_at,
    min(e.due_at) filter (where e.kind = 'reminder' and e.completed_at is null and e.due_at is not null) as next_reminder_due_at,
    (array_agg(e.note order by e.due_at asc) filter (where e.kind = 'reminder' and e.completed_at is null and e.due_at is not null))[1] as next_reminder_note
  from linear_job.jobtrace_application_events e
  where e.application_id = a.id and e.profile_id = a.profile_id
    and (e.kind in ('outreach', 'reminder') or (e.kind = 'note' and e.completed_at is not null))
) le on true`

// ListFollowUpCandidates picks and ranks the queue first, so the per-row thread,
// contact, interview and reminder reads run for the returned rows only.
func (r *Repository) ListFollowUpCandidates(ctx context.Context, profileID string) ([]followUpCandidateRow, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select
  a.id::text,
  coalesce(nullif(trim(a.job_title), ''), nullif(trim(j.title), ''), 'Role'),
  coalesce(nullif(trim(a.job_company), ''), nullif(trim(c.name), ''), 'Company'),
  a.status,
  a.applied_at,
  coalesce(a.pipeline_activity_at, a.applied_at, a.updated_at, a.created_at),
  coalesce(lt.id::text, ''),
  coalesce(lt.counterpart, ''),
  coalesce(pc.id::text, ''),
  coalesce(pc.email, ''),
  coalesce(pc.full_name, ''),
  coalesce(pc.linkedin_url, ''),
  coalesce(lp.id::text, ''),
  coalesce(lp.round_name, ''),
  lp.past_round_at,
  le.last_outreach_at, le.last_completed_at,
  coalesce(nullif(a.employment_type, ''), coalesce(j.employment_type, '')),
  coalesce(nullif(a.contract_type, ''), coalesce(j.contract_type, '')),
  coalesce(a.priority, 'medium'),
  coalesce(a.lead_source, ''),
  least(a.next_follow_up_at, le.next_reminder_due_at),
  coalesce(nullif(a.next_action, ''), coalesce(le.next_reminder_note, '')),
  a.snoozed_until,
  coalesce(nullif(j.apply_url, ''), nullif(a.capture_payload->>'applyUrl', ''), nullif(a.canonical_url, ''), a.source_url, '')
`+followUpRankedSQL+`
left join linear_job.jobtrace_jobs j on j.id = a.job_id
left join linear_job.jobtrace_companies c on c.id = j.company_id
left join lateral (
  select t.id, t.counterpart
  from linear_job.jobtrace_email_threads t
  where t.application_id = a.id and t.profile_id = a.profile_id and t.deleted_at is null
  order by t.last_message_at desc
  limit 1
) lt on true
left join lateral (
  select ct.id, ct.email, ct.full_name, ct.linkedin_url from linear_job.jobtrace_application_contacts ac
  join linear_job.jobtrace_contacts ct on ct.id = ac.contact_id
  where ac.application_id = a.id and ct.profile_id = a.profile_id
  order by (ct.email <> '') desc, ct.updated_at desc, ct.id
  limit 1
) pc on true
`+followUpSignalsSQL+`
order by a.queue_rank`, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]followUpCandidateRow, 0, 32)
	for rows.Next() {
		var row followUpCandidateRow
		var appliedAt, pastRoundAt, lastOutreachAt, lastCompletedAt, nextFollowUpAt, snoozedUntil pgtype.Timestamptz
		if err := rows.Scan(
			&row.AppID, &row.Title, &row.Company, &row.Status,
			&appliedAt, &row.ActivityAt,
			&row.ThreadID, &row.CounterpartMail,
			&row.ContactID, &row.ContactEmail, &row.ContactName, &row.ContactLinkedIn,
			&row.PastRoundID, &row.PastRoundName, &pastRoundAt,
			&lastOutreachAt, &lastCompletedAt,
			&row.EmploymentType, &row.ContractType, &row.LeadPriority, &row.LeadSource,
			&nextFollowUpAt, &row.NextAction, &snoozedUntil, &row.ApplyURL,
		); err != nil {
			return nil, err
		}
		row.AppliedAt = pgTimestamptzPtr(appliedAt)
		row.PastRoundAt = pgTimestamptzPtr(pastRoundAt)
		row.LastOutreachAt = pgTimestamptzPtr(lastOutreachAt)
		row.LastCompletedAt = pgTimestamptzPtr(lastCompletedAt)
		row.NextFollowUpAt = pgTimestamptzPtr(nextFollowUpAt)
		row.SnoozedUntil = pgTimestamptzPtr(snoozedUntil)
		out = append(out, row)
	}
	return out, rows.Err()
}

// CountDueFollowUps is how many items the follow-up queue would hold. It reads
// only what the cadence rules look at, not the people, threads and links a
// drafted follow-up needs, and applies the same rules.
func (r *Repository) CountDueFollowUps(ctx context.Context, profileID string, now time.Time) (int, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select
  a.id::text,
  a.status,
  coalesce(a.pipeline_activity_at, a.applied_at, a.updated_at, a.created_at),
  coalesce(lp.id::text, ''),
  lp.past_round_at,
  le.last_outreach_at,
  le.last_completed_at,
  coalesce(nullif(a.employment_type, ''), j.employment_type, ''),
  coalesce(a.priority, 'medium'),
  least(a.next_follow_up_at, le.next_reminder_due_at),
  a.snoozed_until`+followUpRankedSQL+`
left join linear_job.jobtrace_jobs j on j.id = a.job_id`+followUpSignalsSQL, pid)
	if err != nil {
		return 0, err
	}
	candidates, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (followUpCandidateRow, error) {
		var c followUpCandidateRow
		err := row.Scan(&c.AppID, &c.Status, &c.ActivityAt, &c.PastRoundID, &c.PastRoundAt,
			&c.LastOutreachAt, &c.LastCompletedAt, &c.EmploymentType, &c.LeadPriority, &c.NextFollowUpAt, &c.SnoozedUntil)
		return c, err
	})
	if err != nil {
		return 0, err
	}
	var contacts int
	err = r.db.Pool().QueryRow(ctx, `
select count(*)
from linear_job.jobtrace_contacts c
where c.profile_id = $1
  and coalesce(c.next_follow_up_at, (
    select min(t.follow_up_at)
    from linear_job.jobtrace_contact_touches t
    where t.contact_id = c.id and t.profile_id = c.profile_id
  )) <= $2`, pid, now.Add(24*time.Hour)).Scan(&contacts)
	if err != nil {
		return 0, err
	}
	return len(buildUnifiedFollowUpQueue(candidates, nil, "", now)) + min(contacts, followUpContactLimit), nil
}
