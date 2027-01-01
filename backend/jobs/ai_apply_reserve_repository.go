package jobs

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// aiApplyUnsettledSubmitSQL is a run that submitted, or may have, and the
// candidate has not confirmed applying again since: it ended failed,
// canceled or waiting on the candidate after Submit, or it submitted. The
// application may since have been moved back to Saved, which the reapply
// check (it skips the application itself) cannot see.
const aiApplyUnsettledSubmitSQL = `((r.status in ('failed', 'canceled', 'needs_user') and ` + aiApplyPossibleSubmitSQL + `)
  or (r.status = 'submitted' and not exists(select 1 from jsonb_array_elements(r.steps) as event(value)
    where value->>'step' = 'reapply')))`

const aiApplyApplicationPossibleSubmitSQL = `select exists(select 1 from jobs.jobtrace_ai_apply_runs r
where r.profile_id = $1 and r.application_id = $2 and ` + aiApplyUnsettledSubmitSQL + `)`

// confirmNotSubmittedSQL records the candidate's confirmation on exactly the
// runs aiApplyApplicationPossibleSubmitSQL looks at, so the next fresh queue
// does not ask again: a retry step on a run that may have submitted, a
// reapply step on one that did.
const confirmNotSubmittedSQL = `update jobs.jobtrace_ai_apply_runs r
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
	err = tx.QueryRow(ctx, `select status from jobs.jobtrace_applications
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
	err = tx.QueryRow(ctx, `select id::text from jobs.jobtrace_ai_apply_runs
where application_id=$1 and status in ('queued', 'running', 'needs_user') limit 1`, appID).Scan(&existingID)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return AIApplyRun{}, false, err
	}
	if existingID != "" {
		eid, err := database.ParseUUID(existingID)
		if err != nil {
			return AIApplyRun{}, false, err
		}
		run, err := getAIApplyRunTx(ctx, tx, pid, eid)
		if err != nil {
			return AIApplyRun{}, false, err
		}
		if run == nil {
			return AIApplyRun{}, false, fmt.Errorf("existing AI Apply run not found")
		}
		if err := tx.Commit(ctx); err != nil {
			return AIApplyRun{}, false, err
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
	credits, err := r.lockApplyCredits(ctx, tx, pid, applyCreditRequest{initialGrant: initialGrant})
	if err != nil {
		return AIApplyRun{}, false, err
	}
	if queueMax > 0 && credits.queued >= queueMax {
		return AIApplyRun{}, false, errAIApplyQueueFull
	}
	if in.FreeTrial && in.Channel == "browser" {
		trial, err := readTrialCapacity(ctx, tx, pid, appID)
		if err != nil {
			return AIApplyRun{}, false, err
		}
		credits.available = trial.AvailableBalance
	}
	if credits.available == 0 {
		return AIApplyRun{}, false, errAIApplyQueueCapacity
	}
	id, err := insertAIApplyRun(ctx, tx, pid, appID, jobID, in)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return AIApplyRun{}, false, err
	}
	if id != "" && in.FreeTrial && in.Channel == "browser" {
		if _, err := tx.Exec(ctx, `
insert into jobs.jobtrace_credit_ledger (profile_id, delta, reason, ref_id)
values ($1, 0, 'ai_apply_trial', $2)`, pid, id); err != nil {
			return AIApplyRun{}, false, err
		}
	}
	if id != "" && possibleSubmit {
		if _, err := tx.Exec(ctx, confirmNotSubmittedSQL, pid, appID, aiApplyMaxSteps); err != nil {
			return AIApplyRun{}, false, err
		}
	}
	if id == "" {
		existing, err := getOpenAIApplyRunForApplicationTx(ctx, tx, pid, appID)
		if err != nil {
			return AIApplyRun{}, false, err
		}
		if existing == nil {
			return AIApplyRun{}, false, fmt.Errorf("conflicting AI Apply run not found")
		}
		if err := tx.Commit(ctx); err != nil {
			return AIApplyRun{}, false, err
		}
		return *existing, false, nil
	}
	rid, err := database.ParseUUID(id)
	if err != nil {
		return AIApplyRun{}, false, err
	}
	run, err := getAIApplyRunTx(ctx, tx, pid, rid)
	if err != nil {
		return AIApplyRun{}, false, err
	}
	if run == nil {
		return AIApplyRun{}, false, fmt.Errorf("reserved AI Apply run not found")
	}
	if err := tx.Commit(ctx); err != nil {
		return AIApplyRun{}, false, err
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
from jobs.jobtrace_applications where id = $1 and profile_id = $2`, appID, pid).Scan(&applyURL)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	return applyURL, err
}
