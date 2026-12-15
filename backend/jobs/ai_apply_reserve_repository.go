package jobs

import (
	"context"
	"errors"
	"fmt"
	"strings"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5"
)

// aiApplyUnsettledSubmitSQL is a run that submitted, or may have, and the
// candidate has not confirmed applying again since: it ended failed,
// canceled or waiting on the candidate after Submit, or it submitted. The
// application may since have been moved back to Saved, which the reapply
// check (it skips the application itself) cannot see.
const aiApplyUnsettledSubmitSQL = `((r.status in ('failed', 'canceled', 'needs_user') and ` + aiApplyPossibleSubmitSQL + `)
  or (r.status = 'submitted' and not exists(select 1 from jsonb_array_elements(r.steps) as event(value)
    where value->>'step' = 'reapply')))`

const aiApplyApplicationPossibleSubmitSQL = `select exists(select 1 from linear_job.jobtrace_ai_apply_runs r
where r.profile_id = $1 and r.application_id = $2 and ` + aiApplyUnsettledSubmitSQL + `)`

// confirmNotSubmittedSQL records the candidate's confirmation on exactly the
// runs aiApplyApplicationPossibleSubmitSQL looks at, so the next fresh queue
// does not ask again: a retry step on a run that may have submitted, a
// reapply step on one that did.
const confirmNotSubmittedSQL = `update linear_job.jobtrace_ai_apply_runs r
set steps = (case when jsonb_array_length(r.steps) >= $3 then r.steps - 0 else r.steps end)
  || case when r.status = 'submitted'
    then jsonb_build_array(jsonb_build_object('at', now(), 'step', 'reapply',
      'detail', 'Candidate chose to apply again'))
    else jsonb_build_array(jsonb_build_object('at', now(), 'step', 'retry',
      'detail', 'Candidate confirmed it was not submitted')) end
where r.profile_id = $1 and r.application_id = $2 and ` + aiApplyUnsettledSubmitSQL

// ReserveAIApplyRun atomically enforces queueMax and credit balance under FOR
// UPDATE. It refuses with errAIApplyPossibleSubmit while an earlier run for
// the application may have submitted it, unless in.ConfirmNotSubmitted.
func (r *Repository) ReserveAIApplyRun(ctx context.Context, in AIApplyRunInput, initialGrant, queueMax int) (AIApplyRun, bool, error) {
	if (in.Channel != "browser" && in.Channel != "email") || in.Status != aiRunQueued || initialGrant < 0 {
		return AIApplyRun{}, false, fmt.Errorf("invalid AI Apply reservation")
	}
	pid, err := database.ParseUUID(in.ProfileID)
	if err != nil {
		return AIApplyRun{}, false, err
	}
	appID, err := database.ParseUUID(in.ApplicationID)
	if err != nil {
		return AIApplyRun{}, false, err
	}
	var jobID any
	if strings.TrimSpace(in.JobID) != "" {
		jid, err := database.ParseUUID(in.JobID)
		if err != nil {
			return AIApplyRun{}, false, err
		}
		jobID = jid
	}
	if in.Origin == "" {
		in.Origin = "manual"
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return AIApplyRun{}, false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var status string
	err = tx.QueryRow(ctx, `select status from linear_job.jobtrace_applications
where id=$1 and profile_id=$2 for no key update`, appID, pid).Scan(&status)
	if errors.Is(err, pgx.ErrNoRows) {
		return AIApplyRun{}, false, errAIApplyApplicationChanged
	}
	if err != nil {
		return AIApplyRun{}, false, err
	}
	if status != "saved" {
		return AIApplyRun{}, false, errAIApplyApplicationChanged
	}
	var existingID string
	err = tx.QueryRow(ctx, `select id::text from linear_job.jobtrace_ai_apply_runs
where application_id=$1 and status in ('queued', 'running', 'needs_user') limit 1`, appID).Scan(&existingID)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return AIApplyRun{}, false, err
	}
	if existingID != "" {
		if err := tx.Commit(ctx); err != nil {
			return AIApplyRun{}, false, err
		}
		run, err := r.GetAIApplyRun(ctx, in.ProfileID, existingID)
		if err != nil {
			return AIApplyRun{}, false, err
		}
		if run == nil {
			return AIApplyRun{}, false, fmt.Errorf("existing AI Apply run not found")
		}
		return *run, false, nil
	}
	var possibleSubmit bool
	if err := tx.QueryRow(ctx, aiApplyApplicationPossibleSubmitSQL, pid, appID).Scan(&possibleSubmit); err != nil {
		return AIApplyRun{}, false, err
	}
	if possibleSubmit && !in.ConfirmNotSubmitted {
		return AIApplyRun{}, false, errAIApplyPossibleSubmit
	}
	if err := r.db.Q.WithTx(tx).EnsureJobtraceCreditBalance(ctx, postgres.EnsureJobtraceCreditBalanceParams{Column1: pid, Balance: int32(initialGrant)}); err != nil {
		return AIApplyRun{}, false, err
	}
	var balance int
	if err := tx.QueryRow(ctx, `select balance from linear_job.jobtrace_apply_credits
where profile_id=$1 for update`, pid).Scan(&balance); err != nil {
		return AIApplyRun{}, false, err
	}
	var active, queued int
	if err := tx.QueryRow(ctx, `select count(*) filter (where `+aiApplyHoldsCreditSQL+`)::int, count(*) filter (where status='queued')::int
from linear_job.jobtrace_ai_apply_runs where profile_id=$1 and status in ('queued','running','needs_user')`, pid).Scan(&active, &queued); err != nil {
		return AIApplyRun{}, false, err
	}
	if queueMax > 0 && queued >= queueMax {
		return AIApplyRun{}, false, errAIApplyQueueFull
	}
	if balance <= active {
		return AIApplyRun{}, false, errAIApplyQueueCapacity
	}
	var id string
	err = tx.QueryRow(ctx, insertAIApplyRunSQL,
		pid, appID, jobID, in.Origin, in.Channel, in.Status, in.ApplyURL, in.ATSProvider, in.SiteKey,
		clampLen(in.Reason, 500), clampLen(in.Confirmation, 500), in.CreditCharged).Scan(&id)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return AIApplyRun{}, false, err
	}
	if id != "" && possibleSubmit {
		if _, err := tx.Exec(ctx, confirmNotSubmittedSQL, pid, appID, aiApplyMaxSteps); err != nil {
			return AIApplyRun{}, false, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return AIApplyRun{}, false, err
	}
	if id == "" {
		existing, err := r.GetOpenAIApplyRunForApplication(ctx, in.ProfileID, in.ApplicationID)
		if err != nil {
			return AIApplyRun{}, false, err
		}
		if existing == nil {
			return AIApplyRun{}, false, fmt.Errorf("conflicting AI Apply run not found")
		}
		return *existing, false, nil
	}
	run, err := r.GetAIApplyRun(ctx, in.ProfileID, id)
	if err != nil {
		return AIApplyRun{}, false, err
	}
	if run == nil {
		return AIApplyRun{}, false, fmt.Errorf("reserved AI Apply run not found")
	}
	return *run, true, nil
}

func (r *Repository) AIApplyApplicationPossiblySubmitted(ctx context.Context, profileID, applicationID string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	appID, err := database.ParseUUID(applicationID)
	if err != nil {
		return false, err
	}
	var possible bool
	err = r.db.Pool().QueryRow(ctx, aiApplyApplicationPossibleSubmitSQL, pid, appID).Scan(&possible)
	return possible, err
}

func (r *Repository) AIApplyCaptureApplyURL(ctx context.Context, profileID, applicationID string) (string, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return "", err
	}
	appID, err := database.ParseUUID(applicationID)
	if err != nil {
		return "", err
	}
	var applyURL string
	err = r.db.Pool().QueryRow(ctx, `select coalesce(capture_payload->>'applyUrl', '')
from linear_job.jobtrace_applications where id = $1 and profile_id = $2`, appID, pid).Scan(&applyURL)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	return applyURL, err
}
