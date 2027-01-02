package jobs

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const emailApplyLeaseInterval = "5 minutes"

var errEmailApplyLeaseChanged = errors.New("email delivery lease is no longer active")

type emailApplySendGuardStore interface {
	EmailApplySendReviewReason(context.Context, EmailApplyOperation) (string, error)
}

var _ emailApplySendGuardStore = (*Repository)(nil)

func (r *Repository) EmailApplySendReviewReason(ctx context.Context, op EmailApplyOperation) (string, error) {
	var status, method string
	var available bool
	err := r.db.Pool().QueryRow(ctx, `
select a.status, a.apply_method,
  case when o.job_id is null then true
       else coalesce(j.status='active' and not j.hidden, false) end
from jobs.jobtrace_email_apply_operations o
join jobs.jobtrace_applications a on a.id=o.application_id and a.profile_id=o.profile_id
left join jobs.jobtrace_jobs j on j.id=o.job_id
where o.id=$1::uuid and o.profile_id=$2::uuid and o.application_id=$3::uuid
  and o.lease_token=$4 and o.lease_expires_at>now() and o.state='sending'`,
		op.ID, op.ProfileID, op.ApplicationID, op.LeaseToken).Scan(&status, &method, &available)
	if database.IsNoRows(err) {
		return "", errEmailApplyLeaseChanged
	}
	if err != nil {
		return "", err
	}
	if status != "applied" || method != "email" {
		return "prepared email stopped for review: application state changed before sending", nil
	}
	if !available {
		return "prepared email stopped for review: job posting is no longer available before sending", nil
	}
	return "", nil
}

// HasDeliveringEmailApply reports whether an email apply operation for the
// application is already sent (awaiting finalization) or actively leased by a worker.
func (r *Repository) HasDeliveringEmailApply(ctx context.Context, profileID, applicationID string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	aid, err := database.ParseUUID(applicationID)
	if err != nil {
		return false, err
	}
	var delivering bool
	err = r.db.Pool().QueryRow(ctx, `
select exists(
  select 1 from jobs.jobtrace_email_apply_operations
  where profile_id = $1 and application_id = $2 and completed_at is null
    and (state = 'sent' or (lease_token <> '' and coalesce(lease_expires_at > now(), false)))
)`, pid, aid).Scan(&delivering)
	return delivering, err
}

type emailApplyRow interface {
	Scan(dest ...any) error
}

func scanEmailApplyOperation(row emailApplyRow, claimable *bool) (*EmailApplyOperation, error) {
	op := &EmailApplyOperation{}
	dest := []any{
		&op.ID, &op.ApplicationID, &op.ProfileID, &op.JobID, &op.State,
		&op.IdempotencyKey, &op.FromAddress, &op.ToAddress, &op.Subject,
		&op.BodyText, &op.BodyHTML, &op.AttachmentFilename,
		&op.AttachmentContentType, &op.AttachmentContent, &op.JobTitle,
		&op.JobCompany, &op.Attempts, &op.LeaseToken, &op.ProviderID, &op.LastError, &op.CreatedAt,
	}
	if claimable != nil {
		dest = append(dest, claimable)
	}
	if err := row.Scan(dest...); err != nil {
		return nil, err
	}
	return op, nil
}

const emailApplyColumns = `
  id::text, application_id::text, profile_id::text, coalesce(job_id::text, ''), state,
  idempotency_key, from_address, to_address, subject, body_text, body_html,
  attachment_filename, attachment_content_type, coalesce(attachment_content, ''::bytea),
  job_title, job_company, attempts, lease_token, provider_id, last_error, created_at`

func (r *Repository) PrepareEmailApply(ctx context.Context, in EmailApplyPrepare) (EmailApplyPrepareResult, error) {
	if r == nil || r.db == nil || r.db.Pool() == nil {
		return EmailApplyPrepareResult{}, fmt.Errorf("database unavailable")
	}
	applicationID, err := database.ParseUUID(in.ApplicationID)
	if err != nil {
		return EmailApplyPrepareResult{}, err
	}
	profileID, err := database.ParseUUID(in.ProfileID)
	if err != nil {
		return EmailApplyPrepareResult{}, err
	}
	leaseToken, err := database.NewSessionToken()
	if err != nil {
		return EmailApplyPrepareResult{}, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return EmailApplyPrepareResult{}, err
	}
	defer database.RollbackTx(ctx, tx)

	claimable := false
	op, err := scanEmailApplyOperation(tx.QueryRow(ctx, `select `+emailApplyColumns+`,
      next_attempt_at <= now()
        and (lease_token = '' or lease_expires_at is null or lease_expires_at <= now())
    from jobs.jobtrace_email_apply_operations
    where application_id=$1 and profile_id=$2
    for update`, applicationID, profileID), &claimable)
	if err == nil {
		balance, berr := emailApplyBalance(ctx, tx, profileID)
		if berr != nil {
			return EmailApplyPrepareResult{}, berr
		}
		disposition := EmailApplyBusy
		switch op.State {
		case "completed":
			disposition = EmailApplyCompleted
		case "needs_review":
			disposition = EmailApplyNeedsReview
		case "sent":
			if claimable {
				disposition = EmailApplyFinalize
			}
		case "pending":
			if !time.Now().UTC().Before(op.CreatedAt.Add(23 * time.Hour)) {
				disposition = EmailApplyNeedsReview
			} else if claimable {
				disposition = EmailApplyReady
			}
		case "sending":
			if claimable && time.Now().UTC().Before(op.CreatedAt.Add(23*time.Hour)) {
				disposition = EmailApplyReady
			} else if claimable {
				disposition = EmailApplyNeedsReview
			}
		}
		if disposition == EmailApplyReady || disposition == EmailApplyFinalize {
			state := "sending"
			attemptDelta := 1
			if disposition == EmailApplyFinalize {
				state = "sent"
				attemptDelta = 0
			}
			if _, err := tx.Exec(ctx, `
        update jobs.jobtrace_email_apply_operations
        set state=$2, attempts=attempts+$3, lease_token=$4,
            lease_expires_at=now()+$5::interval, updated_at=now()
				where id=$1::uuid`, op.ID, state, attemptDelta, leaseToken, emailApplyLeaseInterval); err != nil {
				return EmailApplyPrepareResult{}, err
			}
			op.State = state
			op.Attempts += attemptDelta
			op.LeaseToken = leaseToken
		} else if disposition == EmailApplyNeedsReview && op.State != "needs_review" {
			if _, err := tx.Exec(ctx, `
        update jobs.jobtrace_email_apply_operations
        set state='needs_review', lease_token='', lease_expires_at=null,
            last_error='automatic retry window expired', updated_at=now()
        where id=$1::uuid`, op.ID); err != nil {
				return EmailApplyPrepareResult{}, err
			}
			op.State = "needs_review"
		}
		if err := tx.Commit(ctx); err != nil {
			return EmailApplyPrepareResult{}, err
		}
		return EmailApplyPrepareResult{Disposition: disposition, Balance: balance, Operation: op}, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return EmailApplyPrepareResult{}, err
	}

	// Same lock order as UpdateApplication and SubmitApplication: the run before
	// the application, avoiding AB-BA deadlocks with concurrent application edits.
	if in.RunID != "" {
		var running bool
		err := tx.QueryRow(ctx, `select status = 'running' from jobs.jobtrace_ai_apply_runs
where id=$1::uuid and profile_id=$2 for update`, in.RunID, profileID).Scan(&running)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return EmailApplyPrepareResult{}, err
		}
		if !running {
			return EmailApplyPrepareResult{}, errEmailApplyRunStopped
		}
	}

	var status string
	if err := tx.QueryRow(ctx, `
    select status from jobs.jobtrace_applications
    where id=$1 and profile_id=$2
    for update`, applicationID, profileID).Scan(&status); err != nil {
		return EmailApplyPrepareResult{}, err
	}
	if status != "saved" {
		balance, err := emailApplyBalance(ctx, tx, profileID)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return EmailApplyPrepareResult{}, err
		}
		if err := tx.Commit(ctx); err != nil {
			return EmailApplyPrepareResult{}, err
		}
		return EmailApplyPrepareResult{Disposition: EmailApplyAlreadyApplied, Balance: balance}, nil
	}
	var browserRunOpen bool
	if err := tx.QueryRow(ctx, `select exists(select 1 from jobs.jobtrace_ai_apply_runs
where application_id=$1 and profile_id=$2 and status in ('queued', 'running', 'needs_user')
  and channel = 'browser')`,
		applicationID, profileID).Scan(&browserRunOpen); err != nil {
		return EmailApplyPrepareResult{}, err
	}
	if browserRunOpen {
		return EmailApplyPrepareResult{}, errAIApplyRunOpen
	}

	credits, err := r.lockApplyCredits(ctx, tx, profileID, applyCreditRequest{convertingEmailFor: applicationID})
	if err != nil {
		return EmailApplyPrepareResult{}, err
	}
	balance := credits.balance
	if credits.available == 0 {
		if err := tx.Commit(ctx); err != nil {
			return EmailApplyPrepareResult{}, err
		}
		return EmailApplyPrepareResult{Disposition: EmailApplyOutOfCredits, Balance: balance}, nil
	}
	err = tx.QueryRow(ctx, `
    update jobs.jobtrace_apply_credits
    set balance=balance-1, updated_at=now()
    where profile_id=$1 and balance >= 1
    returning balance`, profileID).Scan(&balance)
	if errors.Is(err, pgx.ErrNoRows) {
		balance, err = emailApplyBalance(ctx, tx, profileID)
		if err != nil {
			return EmailApplyPrepareResult{}, err
		}
		if err := tx.Commit(ctx); err != nil {
			return EmailApplyPrepareResult{}, err
		}
		return EmailApplyPrepareResult{Disposition: EmailApplyOutOfCredits, Balance: balance}, nil
	}
	if err != nil {
		return EmailApplyPrepareResult{}, err
	}
	if _, err := tx.Exec(ctx, `
    update jobs.jobtrace_applications
    set status='applied', apply_method='email', applied_at=coalesce(applied_at, now()), updated_at=now()
    where id=$1 and profile_id=$2 and status='saved'`, applicationID, profileID); err != nil {
		return EmailApplyPrepareResult{}, err
	}
	if _, err := tx.Exec(ctx, `
    insert into jobs.jobtrace_credit_ledger (profile_id, delta, reason, ref_id)
    values ($1, -1, 'email_apply', $2)`, profileID, in.ApplicationID); err != nil {
		return EmailApplyPrepareResult{}, err
	}

	var priorResolutions int
	if err := tx.QueryRow(ctx, `
    select count(*)::int
    from jobs.jobtrace_email_apply_resolution_audit
    where application_id=$1`, applicationID).Scan(&priorResolutions); err != nil {
		return EmailApplyPrepareResult{}, err
	}
	idempotencyKey := "linear-job-email-apply-" + strings.ToLower(in.ApplicationID)
	if priorResolutions > 0 {
		idempotencyKey += fmt.Sprintf("-r%d", priorResolutions+1)
	}
	op, err = scanEmailApplyOperation(tx.QueryRow(ctx, `insert into jobs.jobtrace_email_apply_operations (
      application_id, profile_id, job_id, state, idempotency_key,
      from_address, to_address, subject, body_text, body_html,
      attachment_filename, attachment_content_type, attachment_content,
      job_title, job_company, attempts, lease_token, lease_expires_at
    ) values (
      $1, $2, nullif($3::text, '')::uuid, 'sending', $4,
      $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
      1, $15, now()+$16::interval
    ) returning `+emailApplyColumns,
		applicationID, profileID, in.JobID, idempotencyKey,
		in.FromAddress, in.ToAddress, in.Subject, in.BodyText, in.BodyHTML,
		in.AttachmentFilename, in.AttachmentContentType, in.AttachmentContent,
		in.JobTitle, in.JobCompany, leaseToken, emailApplyLeaseInterval), nil)
	if err != nil {
		return EmailApplyPrepareResult{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return EmailApplyPrepareResult{}, err
	}
	return EmailApplyPrepareResult{Disposition: EmailApplyReady, Balance: balance, Operation: op}, nil
}

func emailApplyBalance(ctx context.Context, tx pgx.Tx, profileID any) (int, error) {
	var balance int
	err := tx.QueryRow(ctx, `select balance from jobs.jobtrace_apply_credits where profile_id=$1`, profileID).Scan(&balance)
	return balance, err
}

func (r *Repository) ClaimEmailApply(ctx context.Context) (*EmailApplyOperation, error) {
	if r == nil || r.db == nil || r.db.Pool() == nil {
		return nil, fmt.Errorf("database unavailable")
	}
	token, err := database.NewSessionToken()
	if err != nil {
		return nil, err
	}
	// due names its key due_id: a bare id would be ambiguous with the
	// operation's own id in RETURNING.
	row := r.db.Pool().QueryRow(ctx, `with due as (
      select id as due_id
      from jobs.jobtrace_email_apply_operations
      where completed_at is null and next_attempt_at <= now() and (
        state='pending' or
        (state in ('sending', 'sent') and (lease_token='' or lease_expires_at is null or lease_expires_at <= now()))
      )
      order by next_attempt_at, created_at
      for update skip locked
      limit 1
    )
    update jobs.jobtrace_email_apply_operations op
    set state=case
          when op.state='sent' then 'sent'
          when op.created_at > now()-interval '23 hours' then 'sending'
          else 'needs_review'
        end,
        attempts=op.attempts+case
          when op.state<>'sent' and op.created_at > now()-interval '23 hours' then 1 else 0 end,
        lease_token=case
          when op.state='sent' or op.created_at > now()-interval '23 hours' then $1 else '' end,
        lease_expires_at=case
          when op.state='sent' or op.created_at > now()-interval '23 hours' then now()+$2::interval end,
        last_error=case
          when op.state<>'sent' and op.created_at <= now()-interval '23 hours'
            then 'automatic retry window expired' else op.last_error end,
        updated_at=now()
    from due
    where op.id=due.due_id
	    returning `+emailApplyColumns, token, emailApplyLeaseInterval)
	op, err := scanEmailApplyOperation(row, nil)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return op, err
}

func (r *Repository) MarkEmailApplySent(ctx context.Context, op EmailApplyOperation, providerID string) (bool, error) {
	providerID = strings.TrimSpace(providerID)
	if providerID == "" {
		providerID = "idempotency:" + op.IdempotencyKey
	}
	tag, err := r.db.Pool().Exec(ctx, `
    update jobs.jobtrace_email_apply_operations
    set state='sent', provider_id=$3, sent_at=coalesce(sent_at, now()),
        last_error='', next_attempt_at=now(), lease_expires_at=now()+$4::interval, updated_at=now()
    where id=$1::uuid and lease_token=$2 and state='sending'`,
		op.ID, op.LeaseToken, providerID, emailApplyLeaseInterval)
	return tag.RowsAffected() > 0, err
}

func (r *Repository) RescheduleEmailApply(ctx context.Context, op EmailApplyOperation, next time.Time, deliveryErr string) (bool, error) {
	deliveryErr = clampLen(strings.TrimSpace(deliveryErr), 2000)
	tag, err := r.db.Pool().Exec(ctx, `
    update jobs.jobtrace_email_apply_operations
    set state=case when state='sent' then 'sent' else 'pending' end,
        next_attempt_at=$3, last_error=$4, lease_token='', lease_expires_at=null, updated_at=now()
    where id=$1::uuid and lease_token=$2 and state in ('sending', 'sent')`,
		op.ID, op.LeaseToken, next.UTC(), deliveryErr)
	return tag.RowsAffected() > 0, err
}

func (r *Repository) CompleteEmailApply(ctx context.Context, op EmailApplyOperation) (bool, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return false, err
	}
	defer database.RollbackTx(ctx, tx)
	tag, err := tx.Exec(ctx, `
    update jobs.jobtrace_email_apply_operations
    set state='completed', completed_at=coalesce(completed_at, now()),
        attachment_content=null, lease_token='', lease_expires_at=null, last_error='', updated_at=now()
    where id=$1::uuid and lease_token=$2 and state='sent' and completed_at is null`, op.ID, op.LeaseToken)
	if err != nil || tag.RowsAffected() == 0 {
		return false, err
	}
	if err := settleEmailAIApplyRunTx(ctx, tx, op.ApplicationID, op.ProfileID, aiRunSubmitted, "",
		"Emailed "+op.ToAddress+" from your apply address with your résumé attached."); err != nil {
		return false, err
	}
	if _, err := tx.Exec(ctx, `
    insert into jobs.jobtrace_notifications (profile_id, kind, title, body, job_id, application_id)
    values ($1::uuid, 'applied', $2, $3, nullif($4::text, '')::uuid, $5::uuid)`,
		op.ProfileID,
		"Emailed application: "+op.JobTitle,
		"Your application for "+op.JobTitle+" at "+op.JobCompany+" was sent to "+op.ToAddress+".",
		op.JobID, op.ApplicationID); err != nil {
		return false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return false, err
	}
	return true, nil
}
