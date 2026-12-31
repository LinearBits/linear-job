package jobs

import (
	"context"
	"math"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// AcceptOffer marks the application accepted and, when asked, withdraws the
// other open ones, in one transaction under the row lock: a concurrent stage
// change cannot slip between the check and the write.
func (r *Repository) AcceptOffer(ctx context.Context, profileID, applicationID string, acceptedAt time.Time, notes *string, withdrawOthers bool) (offerAcceptance, error) {
	out := offerAcceptance{Withdrawn: map[string][]string{}}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return out, err
	}
	aid, err := database.ParseUUID(applicationID)
	if err != nil {
		return out, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return out, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := tx.QueryRow(ctx, `select status from jobs.jobtrace_applications where id=$1 and profile_id=$2 for update`, aid, pid).Scan(&out.PreviousStatus); err != nil {
		if database.IsNoRows(err) {
			return out, errOfferMissing
		}
		return out, err
	}
	switch out.PreviousStatus {
	case "tentative", "withdrawn", "rejected", "accepted", "no_response":
		return out, errOfferNotAcceptable
	}
	var noteVal any
	if notes != nil {
		noteVal = *notes
	}
	if _, err := tx.Exec(ctx, `
update jobs.jobtrace_applications
set status = 'accepted',
    accepted_at = $3,
    notes = coalesce($4, notes),
    updated_at = now()
where id = $1 and profile_id = $2`, aid, pid, acceptedAt.UTC(), noteVal); err != nil {
		return out, err
	}
	if withdrawOthers {
		rows, err := tx.Query(ctx, `
with open as (
  select id, status from jobs.jobtrace_applications
  where profile_id = $1 and id <> $2 and status in ('saved', 'in_progress', 'applied', 'interviewing', 'offer')
  for update
)
update jobs.jobtrace_applications a
set status = 'withdrawn', updated_at = now()
from open
where a.id = open.id
returning a.id::text, open.status`, pid, aid)
		if err != nil {
			return out, err
		}
		var withdrawnUUIDs []string
		for rows.Next() {
			var id, from string
			if err := rows.Scan(&id, &from); err != nil {
				rows.Close()
				return out, err
			}
			out.Withdrawn[from] = append(out.Withdrawn[from], id)
			withdrawnUUIDs = append(withdrawnUUIDs, id)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return out, err
		}
		if len(withdrawnUUIDs) > 0 {
			tag, err := tx.Exec(ctx, `
update jobs.jobtrace_ai_apply_runs r
set status = 'canceled', reason = 'Offer accepted',
    lease_expires_at = null, finished_at = now(), updated_at = now()
where r.profile_id = $1 and r.application_id = any($2::uuid[])
  and r.status in ('queued', 'running', 'needs_user')
  and not `+aiApplyPossibleSubmitSQL+`
  and not `+aiApplyActiveEmailOpSQL, pid, withdrawnUUIDs)
			if err != nil {
				return out, err
			}
			out.CanceledRuns = int(tag.RowsAffected())
		}
	}
	return out, tx.Commit(ctx)
}

func (r *Repository) ListResumeApplicationStats(ctx context.Context, profileID string) ([]ResumeApplicationStat, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select
  coalesce(resume_id::text, '') as resume_id,
  count(*)::int as total,
  count(*) filter (where status = 'saved')::int as saved,
  count(*) filter (where status = 'applied')::int as applied,
  count(*) filter (where status = 'interviewing')::int as interviewing,
  count(*) filter (where status = 'offer')::int as offer,
  count(*) filter (where status = 'accepted')::int as accepted,
  count(*) filter (where status = 'rejected')::int as rejected,
  count(*) filter (where status = 'withdrawn')::int as withdrawn,
  count(*) filter (where status = 'no_response')::int as no_response
from jobs.jobtrace_applications
where profile_id = $1
  and status <> 'tentative'
  and resume_id is not null
group by resume_id
order by count(*) desc`, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ResumeApplicationStat{}
	for rows.Next() {
		var s ResumeApplicationStat
		if err := rows.Scan(&s.ResumeID, &s.Total, &s.Saved, &s.Applied, &s.Interviewing, &s.Offer, &s.Accepted, &s.Rejected, &s.Withdrawn, &s.NoResponse); err != nil {
			return nil, err
		}
		s.Submitted = s.Applied + s.Interviewing + s.Offer + s.Accepted + s.Rejected + s.Withdrawn + s.NoResponse
		if s.Submitted > 0 {
			responded := s.Interviewing + s.Offer + s.Accepted + s.Rejected
			interviews := s.Interviewing + s.Offer + s.Accepted
			s.ResponseRate = math.Round((float64(responded)/float64(s.Submitted))*1000) / 10
			s.InterviewRate = math.Round((float64(interviews)/float64(s.Submitted))*1000) / 10
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

func (r *Repository) InsertApplicationEventsBatch(ctx context.Context, applicationIDs []string, profileID, kind, fromStatus, toStatus, note string) error {
	if len(applicationIDs) == 0 {
		return nil
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	uids, err := database.ParseUUIDs(applicationIDs)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
insert into jobs.jobtrace_application_events
  (application_id, profile_id, kind, from_status, to_status, note, due_at)
select app_id, $2::uuid, $3, $4, $5, $6, null
from unnest($1::uuid[]) as app_id`, uids, pid, kind, fromStatus, toStatus, note)
	return err
}
