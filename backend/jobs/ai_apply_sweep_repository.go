package jobs

import (
	"context"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// aiApplyNeedsUserExpiryDays is how long a run waiting on the candidate keeps
// its credit reserved. aiApplyNeedsUserExpirySQL is the same span in SQL.
const (
	aiApplyNeedsUserExpiryDays = 14
	aiApplyNeedsUserExpirySQL  = `interval '14 days'`
)

// aiApplyHoldsCreditSQL is whether an AI Apply run reserves one of the
// profile's credits: queued and running runs do, and a needs_user run does
// until it has waited aiApplyNeedsUserExpiryDays untouched. An email run
// waiting on its delivery holds none: PrepareEmailApply already spent it. The
// columns are unqualified, so it only goes in queries over the runs table alone.
const aiApplyHoldsCreditSQL = `(status in ('queued', 'running') or (status = 'needs_user' and reason not in ('email-pending', 'email-review') and updated_at > now() - ` + aiApplyNeedsUserExpirySQL + `))`

// aiApplyNeedsUserExpiredReason is the reason on a waiting run the sweep
// failed after aiApplyNeedsUserExpiryDays.
var aiApplyNeedsUserExpiredReason = "expired after waiting " + strconv.Itoa(aiApplyNeedsUserExpiryDays) + " days for you"

// aiApplySweptRun is a run the background sweep moved, with what its
// notification names.
type aiApplySweptRun struct {
	ProfileID, RunID, ApplicationID, JobID string
	Status, Reason, JobTitle, JobCompany   string
	ApplyURL                               string
}

const sweptRunSelect = `select s.id::text, s.profile_id::text, s.application_id::text, coalesce(s.job_id::text, ''),
  s.status, s.reason, coalesce(a.job_title, ''), coalesce(a.job_company, ''), coalesce(s.apply_url, '')
from swept s left join jobs.jobtrace_applications a on a.id = s.application_id`

// releaseAllExpiredRunsSQL is the per-profile lease release for every profile.
const releaseAllExpiredRunsSQL = `with swept as (` + releaseExpiredRunsUpdateSQL + `
returning r.id, r.profile_id, r.application_id, r.job_id, r.status, r.reason, r.apply_url
) ` + sweptRunSelect

const releaseProfileExpiredRunsSQL = `with swept as (` + releaseExpiredRunsSQL + `
returning r.id, r.profile_id, r.application_id, r.job_id, r.status, r.reason, r.apply_url
) ` + sweptRunSelect

// expireWaitingRunsSQL fails browser runs that waited on the candidate past
// aiApplyNeedsUserExpiryDays. A run that may have submitted stays needs_user,
// visible to the candidate, and simply stops holding a credit
// (aiApplyHoldsCreditSQL).
const expireWaitingRunsSQL = `with swept as (
update jobs.jobtrace_ai_apply_runs r
set status = 'failed', reason = $1, lease_expires_at = null, finished_at = now(), updated_at = now()
where r.status = 'needs_user' and r.channel = 'browser'
  and r.updated_at <= now() - ` + aiApplyNeedsUserExpirySQL + `
  and r.reason <> 'uncertain-submit' and not ` + aiApplyPossibleSubmitSQL + `
returning r.id, r.profile_id, r.application_id, r.job_id, r.status, r.reason, r.apply_url
) ` + sweptRunSelect

func scanSweptRuns(rows pgx.Rows, err error) ([]aiApplySweptRun, error) {
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []aiApplySweptRun{}
	for rows.Next() {
		var s aiApplySweptRun
		if err := rows.Scan(&s.RunID, &s.ProfileID, &s.ApplicationID, &s.JobID, &s.Status, &s.Reason, &s.JobTitle, &s.JobCompany, &s.ApplyURL); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

// ReleaseAllExpiredAIApplyRuns releases every profile's lapsed leases, the
// way ReleaseExpiredAIApplyRuns does for one, and returns the runs it moved.
func (r *Repository) ReleaseAllExpiredAIApplyRuns(ctx context.Context) ([]aiApplySweptRun, error) {
	return scanSweptRuns(r.db.Pool().Query(ctx, releaseAllExpiredRunsSQL))
}

// ReleaseProfileExpiredAIApplyRuns is ReleaseExpiredAIApplyRuns returning the
// runs it moved, so the candidate hears about them whichever path got there.
func (r *Repository) ReleaseProfileExpiredAIApplyRuns(ctx context.Context, profileID string) ([]aiApplySweptRun, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	return scanSweptRuns(r.db.Pool().Query(ctx, releaseProfileExpiredRunsSQL, pid))
}

// ExpireWaitingAIApplyRuns fails needs_user runs that waited too long and
// returns them.
func (r *Repository) ExpireWaitingAIApplyRuns(ctx context.Context) ([]aiApplySweptRun, error) {
	return scanSweptRuns(r.db.Pool().Query(ctx, expireWaitingRunsSQL, aiApplyNeedsUserExpiredReason))
}

// CountAIApplyCreditHolds counts the profile's runs that reserve a credit.
func (r *Repository) CountAIApplyCreditHolds(ctx context.Context, profileID string) (int, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, err
	}
	var n int
	err = r.db.Pool().QueryRow(ctx, `select count(*)::int from jobs.jobtrace_ai_apply_runs r
where profile_id = $1 and not `+trialReservationSQL+` and `+aiApplyHoldsCreditSQL, pid).Scan(&n)
	return n, err
}

// RequeueInterruptedAIApplyRun puts back in the queue a run whose browser
// restarted before Submit, while the reporting runner still holds its lease
// and it has attempts left. A run that may have submitted is never requeued.
func (r *Repository) RequeueInterruptedAIApplyRun(ctx context.Context, profileID, runID, runnerID string) (*AIApplyRun, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rid, err := database.ParseUUID(runID)
	if err != nil {
		return nil, err
	}
	tag, err := r.db.Pool().Exec(ctx, `
update jobs.jobtrace_ai_apply_runs r
set status = 'queued', runner_id = '', lease_expires_at = null, reason = '', started_at = null,
    hold_reason = '', hold_until = null, queued_at = now(), updated_at = now()
where r.profile_id = $1 and r.id = $2 and r.status = 'running' and r.channel = 'browser'
  and r.runner_id = $3 and r.lease_expires_at > now() and r.attempts < `+aiApplyLeaseAttemptsSQL+`
  and not `+aiApplyPossibleSubmitSQL, pid, rid, clampLen(runnerID, 100))
	if err != nil || tag.RowsAffected() == 0 {
		return nil, err
	}
	return r.GetAIApplyRun(ctx, profileID, runID)
}

// ListAIApplyClaimPriors lists what a claim of runID is checked against for
// a duplicate: applications sent since the run was created (earlier ones were
// checked, or knowingly overridden, when it was queued) and since `since`,
// plus other applications whose AI Apply run may have submitted, or is
// running and started before this one (by id when both started together), so
// of two runs claimed at once only the later one stands down. In-flight rows
// carry status "in_progress".
func (r *Repository) ListAIApplyClaimPriors(ctx context.Context, profileID, runID string, since time.Time) ([]priorSubmittedRow, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rid, err := database.ParseUUID(runID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
with me as (
  select id, application_id, created_at, coalesce(started_at, now()) as started_at
    from jobs.jobtrace_ai_apply_runs where profile_id = $1 and id = $2
)
(select a.id::text, coalesce(a.job_id::text, ''),
  coalesce(nullif(a.canonical_url, ''), nullif(j.canonical_apply_url, ''), ''),
  coalesce(nullif(trim(a.job_company), ''), nullif(trim(c.name), ''), ''),
  coalesce(nullif(trim(a.job_title), ''), nullif(trim(j.title), ''), ''),
  a.status, coalesce(a.applied_at, a.created_at)
from me
join jobs.jobtrace_applications a on a.profile_id = $1 and a.id <> me.application_id
left join jobs.jobtrace_jobs j on j.id = a.job_id
left join jobs.jobtrace_companies c on c.id = j.company_id
where a.status in ('applied', 'interviewing', 'offer', 'accepted', 'rejected', 'no_response')
  and coalesce(a.applied_at, a.created_at) >= greatest($3::timestamptz, me.created_at)
order by coalesce(a.applied_at, a.created_at) desc
limit 500)
union all
(select a.id::text, coalesce(a.job_id::text, ''),
  coalesce(nullif(a.canonical_url, ''), nullif(j.canonical_apply_url, ''), r.apply_url),
  coalesce(nullif(trim(a.job_company), ''), nullif(trim(c.name), ''), ''),
  coalesce(nullif(trim(a.job_title), ''), nullif(trim(j.title), ''), ''),
  'in_progress', r.updated_at
from me
join jobs.jobtrace_ai_apply_runs r on r.profile_id = $1 and r.id <> $2 and r.application_id <> me.application_id
join jobs.jobtrace_applications a on a.id = r.application_id and a.profile_id = $1 and a.status = 'saved'
left join jobs.jobtrace_jobs j on j.id = a.job_id
left join jobs.jobtrace_companies c on c.id = j.company_id
where (r.updated_at >= $3::timestamptz
    and r.status = 'running' and r.lease_expires_at > now()
    and (coalesce(r.started_at, now()), r.id) < (me.started_at, me.id))
  or (`+aiApplyUnsettledSubmitSQL+`)
order by r.updated_at desc
limit 500)`, pid, rid, since)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []priorSubmittedRow{}
	for rows.Next() {
		var row priorSubmittedRow
		if err := rows.Scan(&row.ID, &row.JobID, &row.CanonicalURL, &row.Company, &row.Title, &row.Status, &row.AppliedAt); err != nil {
			return nil, err
		}
		out = append(out, row)
	}
	return out, rows.Err()
}
