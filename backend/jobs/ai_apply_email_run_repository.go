package jobs

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

var (
	errEmailApplyRunStopped = errors.New("the AI Apply run was stopped before its email was prepared")
	errEmailApplyDelivering = errors.New("the application email is already being delivered")
)

const canceledByCandidate = "canceled by you"

// CancelEmailAIApplyRun cancels an email run for the candidate. Once its
// delivery started the run is not simply canceled: a failed attempt does not
// prove the email stayed here, so a delivery waiting to retry stops and goes to
// Email reviews with the run. One being sent, or already sent, answers
// errEmailApplyDelivering. A nil run means it had already finished.
func (r *Repository) CancelEmailAIApplyRun(ctx context.Context, profileID, runID, why string) (*AIApplyRun, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rid, err := database.ParseUUID(runID)
	if err != nil {
		return nil, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	// Lock the delivery before the run, as every settlement does.
	const openDelivery = `
select o.id::text, o.state = 'sent' or (o.lease_token <> '' and coalesce(o.lease_expires_at > now(), false))
from jobs.jobtrace_email_apply_operations o
join jobs.jobtrace_ai_apply_runs r on r.application_id = o.application_id and r.profile_id = o.profile_id
where r.id = $1 and r.profile_id = $2 and r.channel = 'email' and o.completed_at is null`
	var operationID string
	var delivering bool
	err = tx.QueryRow(ctx, openDelivery+` for update of o`, rid, pid).Scan(&operationID, &delivering)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	var open bool
	err = tx.QueryRow(ctx, `select status in ('queued', 'running', 'needs_user') from jobs.jobtrace_ai_apply_runs
where id = $1 and profile_id = $2 for update`, rid, pid).Scan(&open)
	if errors.Is(err, pgx.ErrNoRows) || err == nil && !open {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if operationID == "" {
		// PrepareEmailApply holds the run while it creates the delivery, so one
		// that began meanwhile is visible now.
		err = tx.QueryRow(ctx, openDelivery, rid, pid).Scan(&operationID, &delivering)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return nil, err
		}
	}
	if delivering {
		return nil, errEmailApplyDelivering
	}
	status, reason := aiRunCanceled, firstNonBlank(why, canceledByCandidate)
	if operationID != "" {
		tag, err := tx.Exec(ctx, `
update jobs.jobtrace_email_apply_operations
set state='needs_review', lease_token='', lease_expires_at=null,
    last_error=$2 || ' before delivery was confirmed', updated_at=now()
where id=$1::uuid and state not in ('sent', 'needs_review')
  and (lease_token = '' or lease_expires_at is null or lease_expires_at <= now())`, operationID, reason)
		if err != nil {
			return nil, err
		}
		if tag.RowsAffected() == 0 {
			var state string
			var leased bool
			err := tx.QueryRow(ctx, `
select state, lease_token <> '' and coalesce(lease_expires_at > now(), false)
from jobs.jobtrace_email_apply_operations where id=$1::uuid`, operationID).Scan(&state, &leased)
			if err != nil && !errors.Is(err, pgx.ErrNoRows) {
				return nil, err
			}
			if state == "sent" || leased {
				return nil, errEmailApplyDelivering
			}
		}
		status, reason = aiRunNeedsUser, "email-review"
	}
	if _, err := finishAIApplyRun(ctx, tx, pid, rid, status, reason, "", false, []string{aiRunQueued, aiRunRunning, aiRunNeedsUser}, ""); err != nil {
		return nil, err
	}
	run, err := getAIApplyRunTx(ctx, tx, pid, rid)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return run, nil
}

// settleEmailAIApplyRunTx closes a deferred AI Apply email run that was left
// waiting on its delivery (running or needs_user) once the delivery settles,
// so it stops holding a credit reservation.
func settleEmailAIApplyRunTx(ctx context.Context, tx pgx.Tx, applicationID, profileID, status, reason, confirmation string) error {
	_, err := tx.Exec(ctx, `
    update jobs.jobtrace_ai_apply_runs
    set status = $3, reason = $4,
        confirmation = case when $5 <> '' then $5 else confirmation end,
        credit_charged = credit_charged or $3 = 'submitted',
        lease_expires_at = null, finished_at = now(), updated_at = now()
    where application_id = $1::uuid and profile_id = $2::uuid and channel = 'email' and status in ('running', 'needs_user')`,
		applicationID, profileID, status, reason, confirmation)
	return err
}
