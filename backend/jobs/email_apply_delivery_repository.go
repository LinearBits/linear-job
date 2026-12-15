package jobs

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5"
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
from linear_job.jobtrace_email_apply_operations o
join linear_job.jobtrace_applications a on a.id=o.application_id and a.profile_id=o.profile_id
left join linear_job.jobtrace_jobs j on j.id=o.job_id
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
		return "application state changed; automatic email delivery stopped for review", nil
	}
	if !available {
		return "job posting is no longer available; automatic email delivery stopped for review", nil
	}
	return "", nil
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
	defer tx.Rollback(ctx)

	claimable := false
	op, err := scanEmailApplyOperation(tx.QueryRow(ctx, `select `+emailApplyColumns+`,
      next_attempt_at <= now()
        and (lease_token = '' or lease_expires_at is null or lease_expires_at <= now())
    from linear_job.jobtrace_email_apply_operations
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
        update linear_job.jobtrace_email_apply_operations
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
        update linear_job.jobtrace_email_apply_operations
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

	var status string
	if err := tx.QueryRow(ctx, `
    select status from linear_job.jobtrace_applications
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
	if err := tx.QueryRow(ctx, `select exists(select 1 from linear_job.jobtrace_ai_apply_runs
where application_id=$1 and profile_id=$2 and status in ('queued', 'running', 'needs_user')
  and channel = 'browser')`,
		applicationID, profileID).Scan(&browserRunOpen); err != nil {
		return EmailApplyPrepareResult{}, err
	}
	if browserRunOpen {
		return EmailApplyPrepareResult{}, errAIApplyRunOpen
	}

	if _, err := tx.Exec(ctx, `
    insert into linear_job.jobtrace_apply_credits (profile_id, balance)
    values ($1, 0)
    on conflict (profile_id) do nothing`, profileID); err != nil {
		return EmailApplyPrepareResult{}, err
	}
	var balance int
	if err := tx.QueryRow(ctx, `
    select balance from linear_job.jobtrace_apply_credits
    where profile_id=$1 for update`, profileID).Scan(&balance); err != nil {
		return EmailApplyPrepareResult{}, err
	}
	var reserved int
	if err := tx.QueryRow(ctx, `
    select count(*)::int from linear_job.jobtrace_ai_apply_runs
    where profile_id=$1 and status in ('queued', 'running', 'needs_user')
      and not (application_id=$2::uuid and channel='email')`, profileID, applicationID).Scan(&reserved); err != nil {
		return EmailApplyPrepareResult{}, err
	}
	if balance <= reserved {
		if err := tx.Commit(ctx); err != nil {
			return EmailApplyPrepareResult{}, err
		}
		return EmailApplyPrepareResult{Disposition: EmailApplyOutOfCredits, Balance: balance}, nil
	}
	err = tx.QueryRow(ctx, `
    update linear_job.jobtrace_apply_credits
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
    update linear_job.jobtrace_applications
    set status='applied', apply_method='email', applied_at=coalesce(applied_at, now()), updated_at=now()
    where id=$1 and profile_id=$2 and status='saved'`, applicationID, profileID); err != nil {
		return EmailApplyPrepareResult{}, err
	}
	if _, err := tx.Exec(ctx, `
    insert into linear_job.jobtrace_credit_ledger (profile_id, delta, reason, ref_id)
    values ($1, -1, 'email_apply', $2)`, profileID, in.ApplicationID); err != nil {
		return EmailApplyPrepareResult{}, err
	}

	var priorResolutions int
	if err := tx.QueryRow(ctx, `
    select count(*)::int
    from linear_job.jobtrace_email_apply_resolution_audit
    where application_id=$1`, applicationID).Scan(&priorResolutions); err != nil {
		return EmailApplyPrepareResult{}, err
	}
	idempotencyKey := "linear-job-email-apply-" + strings.ToLower(in.ApplicationID)
	if priorResolutions > 0 {
		idempotencyKey += fmt.Sprintf("-r%d", priorResolutions+1)
	}
	op, err = scanEmailApplyOperation(tx.QueryRow(ctx, `insert into linear_job.jobtrace_email_apply_operations (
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
	err := tx.QueryRow(ctx, `select balance from linear_job.jobtrace_apply_credits where profile_id=$1`, profileID).Scan(&balance)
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
      from linear_job.jobtrace_email_apply_operations
      where completed_at is null and next_attempt_at <= now() and (
        state='pending' or
        (state in ('sending', 'sent') and (lease_token='' or lease_expires_at is null or lease_expires_at <= now()))
      )
      order by next_attempt_at, created_at
      for update skip locked
      limit 1
    )
    update linear_job.jobtrace_email_apply_operations op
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
    update linear_job.jobtrace_email_apply_operations
    set state='sent', provider_id=$3, sent_at=coalesce(sent_at, now()),
        last_error='', next_attempt_at=now(), lease_expires_at=now()+$4::interval, updated_at=now()
    where id=$1::uuid and lease_token=$2 and state='sending'`,
		op.ID, op.LeaseToken, providerID, emailApplyLeaseInterval)
	return tag.RowsAffected() > 0, err
}

func (r *Repository) RescheduleEmailApply(ctx context.Context, op EmailApplyOperation, next time.Time, deliveryErr string) (bool, error) {
	deliveryErr = clampLen(strings.TrimSpace(deliveryErr), 2000)
	tag, err := r.db.Pool().Exec(ctx, `
    update linear_job.jobtrace_email_apply_operations
    set state=case when state='sent' then 'sent' else 'pending' end,
        next_attempt_at=$3, last_error=$4, lease_token='', lease_expires_at=null, updated_at=now()
    where id=$1::uuid and lease_token=$2 and state in ('sending', 'sent')`,
		op.ID, op.LeaseToken, next.UTC(), deliveryErr)
	return tag.RowsAffected() > 0, err
}

func (r *Repository) QuarantineEmailApply(ctx context.Context, op EmailApplyOperation, reason string) (bool, error) {
	reason = clampLen(strings.TrimSpace(reason), 2000)
	tag, err := r.db.Pool().Exec(ctx, `
    update linear_job.jobtrace_email_apply_operations
    set state='needs_review', last_error=$3, lease_token='', lease_expires_at=null, updated_at=now()
    where id=$1::uuid and lease_token=$2 and state='sending'`,
		op.ID, op.LeaseToken, reason)
	return tag.RowsAffected() > 0, err
}

func (r *Repository) ListEmailApplyReviews(ctx context.Context, profileID string, beforeAt *time.Time, beforeID string, limit int) ([]EmailApplyReview, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	if limit < 1 || limit > emailApplyReviewMaxLimit+1 {
		return nil, fmt.Errorf("invalid email review limit")
	}
	query := `
    select id::text, application_id::text, coalesce(job_title, ''), coalesce(job_company, ''),
           coalesce(to_address, ''),
           case when last_error like 'prepared email %' then 'content' else 'delivery' end,
           created_at
    from linear_job.jobtrace_email_apply_operations
	where profile_id=$1 and state='needs_review'`
	args := []any{pid}
	if beforeAt != nil {
		id, err := database.ParseUUID(beforeID)
		if err != nil {
			return nil, err
		}
		query += ` and (created_at, id) < ($2, $3)`
		args = append(args, *beforeAt, id)
	}
	query += ` order by created_at desc, id desc limit $` + fmt.Sprint(len(args)+1)
	args = append(args, limit)
	rows, err := r.db.Pool().Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	reviews := make([]EmailApplyReview, 0)
	for rows.Next() {
		var review EmailApplyReview
		if err := rows.Scan(&review.ID, &review.ApplicationID, &review.JobTitle, &review.JobCompany,
			&review.ToAddress, &review.Kind, &review.CreatedAt); err != nil {
			return nil, err
		}
		reviews = append(reviews, review)
	}
	return reviews, rows.Err()
}

func (r *Repository) CompleteEmailApply(ctx context.Context, op EmailApplyOperation) (bool, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx)
	tag, err := tx.Exec(ctx, `
    update linear_job.jobtrace_email_apply_operations
    set state='completed', completed_at=coalesce(completed_at, now()),
        attachment_content=null, lease_token='', lease_expires_at=null, last_error='', updated_at=now()
    where id=$1::uuid and lease_token=$2 and state='sent' and completed_at is null`, op.ID, op.LeaseToken)
	if err != nil || tag.RowsAffected() == 0 {
		return false, err
	}
	if err := settleEmailAIApplyRunTx(ctx, tx, op.ApplicationID, aiRunSubmitted, "",
		"Emailed "+op.ToAddress+" from your apply address with your résumé attached."); err != nil {
		return false, err
	}
	if _, err := tx.Exec(ctx, `
    insert into linear_job.jobtrace_notifications (profile_id, kind, title, body, job_id, application_id)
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

type emailApplyResolutionAudit struct {
	OperationID   string
	ApplicationID string
	ProfileID     string
	Resolution    string
	ProviderID    string
}

func scanEmailApplyResolutionAudit(row emailApplyRow) (emailApplyResolutionAudit, error) {
	var audit emailApplyResolutionAudit
	err := row.Scan(
		&audit.OperationID,
		&audit.ApplicationID,
		&audit.ProfileID,
		&audit.Resolution,
		&audit.ProviderID,
	)
	return audit, err
}

// ResolveEmailApply records a human-confirmed outcome for an ambiguous send.
// The decision, application state, and any credit refund commit atomically.
// operation_id is the idempotency key for repeated or concurrent resolutions.
func (r *Repository) ResolveEmailApply(ctx context.Context, in EmailApplyResolutionInput) (EmailApplyResolutionResult, error) {
	if r == nil || r.db == nil || r.db.Pool() == nil {
		return EmailApplyResolutionResult{}, fmt.Errorf("database unavailable")
	}
	operationID, err := database.ParseUUID(strings.TrimSpace(in.OperationID))
	if err != nil {
		return EmailApplyResolutionResult{}, fmt.Errorf("invalid operation id")
	}
	actorID, err := database.ParseUUID(strings.TrimSpace(in.ActorID))
	if err != nil {
		return EmailApplyResolutionResult{}, fmt.Errorf("invalid actor id")
	}
	resolution := strings.TrimSpace(in.Resolution)
	if resolution != EmailApplyConfirmedSent && resolution != EmailApplyConfirmedNotSent {
		return EmailApplyResolutionResult{}, fmt.Errorf("invalid email apply resolution")
	}
	note := strings.TrimSpace(in.Note)
	if note == "" {
		return EmailApplyResolutionResult{}, fmt.Errorf("resolution note is required")
	}
	note = clampLen(note, 2000)
	providerID := strings.TrimSpace(in.ProviderID)
	providerID = clampLen(providerID, 500)

	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return EmailApplyResolutionResult{}, err
	}
	defer tx.Rollback(ctx)

	loadAudit := func() (emailApplyResolutionAudit, error) {
		return scanEmailApplyResolutionAudit(tx.QueryRow(ctx, `
      select operation_id::text, application_id::text, profile_id::text, resolution, provider_id
      from linear_job.jobtrace_email_apply_resolution_audit
      where operation_id=$1`, operationID))
	}
	resultFromAudit := func(audit emailApplyResolutionAudit, already bool) (EmailApplyResolutionResult, error) {
		if !strings.EqualFold(audit.ProfileID, strings.TrimSpace(in.ActorID)) && !in.ActorIsAdmin {
			return EmailApplyResolutionResult{}, ErrEmailApplyResolutionForbidden
		}
		if audit.Resolution != resolution {
			return EmailApplyResolutionResult{}, fmt.Errorf("%w: operation was already resolved as %s", ErrEmailApplyResolutionConflict, audit.Resolution)
		}
		var balance int
		if err := tx.QueryRow(ctx, `
      select coalesce((select balance from linear_job.jobtrace_apply_credits where profile_id=$1::uuid), 0)`,
			audit.ProfileID).Scan(&balance); err != nil {
			return EmailApplyResolutionResult{}, err
		}
		applicationState := "applied"
		if audit.Resolution == EmailApplyConfirmedNotSent {
			applicationState = "saved"
		}
		_ = tx.QueryRow(ctx, `select status from linear_job.jobtrace_applications where id=$1::uuid`, audit.ApplicationID).Scan(&applicationState)
		return EmailApplyResolutionResult{
			OperationID: audit.OperationID, ApplicationID: audit.ApplicationID,
			ProfileID: audit.ProfileID, Resolution: audit.Resolution, ProviderID: audit.ProviderID,
			ApplicationState: applicationState, Balance: balance, AlreadyResolved: already,
		}, nil
	}

	if audit, err := loadAudit(); err == nil {
		result, err := resultFromAudit(audit, true)
		if err != nil {
			return EmailApplyResolutionResult{}, err
		}
		if err := tx.Commit(ctx); err != nil {
			return EmailApplyResolutionResult{}, err
		}
		return result, nil
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return EmailApplyResolutionResult{}, err
	}

	op, err := scanEmailApplyOperation(tx.QueryRow(ctx, `
    select `+emailApplyColumns+`
    from linear_job.jobtrace_email_apply_operations
    where id=$1
    for update`, operationID), nil)
	if errors.Is(err, pgx.ErrNoRows) {
		// A concurrent confirmed-not-sent resolution deletes the operation. Under
		// READ COMMITTED, a second statement observes its committed audit row.
		if audit, auditErr := loadAudit(); auditErr == nil {
			result, resultErr := resultFromAudit(audit, true)
			if resultErr != nil {
				return EmailApplyResolutionResult{}, resultErr
			}
			if err := tx.Commit(ctx); err != nil {
				return EmailApplyResolutionResult{}, err
			}
			return result, nil
		}
		return EmailApplyResolutionResult{}, ErrEmailApplyResolutionNotFound
	}
	if err != nil {
		return EmailApplyResolutionResult{}, err
	}
	if !strings.EqualFold(op.ProfileID, strings.TrimSpace(in.ActorID)) && !in.ActorIsAdmin {
		return EmailApplyResolutionResult{}, ErrEmailApplyResolutionForbidden
	}
	if op.State != "needs_review" {
		if audit, auditErr := loadAudit(); auditErr == nil {
			result, resultErr := resultFromAudit(audit, true)
			if resultErr != nil {
				return EmailApplyResolutionResult{}, resultErr
			}
			if err := tx.Commit(ctx); err != nil {
				return EmailApplyResolutionResult{}, err
			}
			return result, nil
		}
		return EmailApplyResolutionResult{}, ErrEmailApplyResolutionConflict
	}
	if resolution == EmailApplyConfirmedSent && providerID == "" {
		providerID = "manual-confirmation:" + op.ID
	}
	if _, err := tx.Exec(ctx, `
    insert into linear_job.jobtrace_email_apply_resolution_audit (
      operation_id, application_id, profile_id, actor_profile_id,
      actor_was_admin, resolution, provider_id, note
    ) values ($1, $2::uuid, $3::uuid, $4, $5, $6, $7, $8)`,
		operationID, op.ApplicationID, op.ProfileID, actorID,
		in.ActorIsAdmin, resolution, providerID, note); err != nil {
		return EmailApplyResolutionResult{}, err
	}
	if resolution == EmailApplyConfirmedNotSent {
		if err := settleEmailAIApplyRunTx(ctx, tx, op.ApplicationID, aiRunFailed, "email not sent", ""); err != nil {
			return EmailApplyResolutionResult{}, err
		}
	}

	var applicationState string
	if resolution == EmailApplyConfirmedSent {
		if _, err := tx.Exec(ctx, `
      update linear_job.jobtrace_email_apply_operations
      set state='sent', provider_id=$2, sent_at=coalesce(sent_at, now()),
          next_attempt_at=now(), lease_token='', lease_expires_at=null,
          last_error='', updated_at=now()
      where id=$1`, operationID, providerID); err != nil {
			return EmailApplyResolutionResult{}, err
		}
	} else {
		var currentStatus, applyMethod string
		if err := tx.QueryRow(ctx, `
      select status, apply_method
      from linear_job.jobtrace_applications
      where id=$1::uuid and profile_id=$2::uuid
      for update`, op.ApplicationID, op.ProfileID).Scan(&currentStatus, &applyMethod); err != nil {
			return EmailApplyResolutionResult{}, err
		}
		if _, err := tx.Exec(ctx, `
      update linear_job.jobtrace_apply_credits
      set balance=balance+1, updated_at=now()
      where profile_id=$1::uuid`, op.ProfileID); err != nil {
			return EmailApplyResolutionResult{}, err
		}
		if _, err := tx.Exec(ctx, `
      insert into linear_job.jobtrace_credit_ledger (profile_id, delta, reason, ref_id)
      values ($1::uuid, 1, 'email_apply_refund', $2)`, op.ProfileID, op.ID); err != nil {
			return EmailApplyResolutionResult{}, err
		}
		if currentStatus == "applied" && applyMethod == "email" {
			if _, err := tx.Exec(ctx, `
      update linear_job.jobtrace_applications
      set status='saved', applied_at=null, updated_at=now()
      where id=$1::uuid and profile_id=$2::uuid`, op.ApplicationID, op.ProfileID); err != nil {
				return EmailApplyResolutionResult{}, err
			}
		}
		if _, err := tx.Exec(ctx, `
      delete from linear_job.jobtrace_email_apply_operations where id=$1`, operationID); err != nil {
			return EmailApplyResolutionResult{}, err
		}
	}
	if err := tx.QueryRow(ctx, `select status from linear_job.jobtrace_applications where id=$1::uuid and profile_id=$2::uuid`, op.ApplicationID, op.ProfileID).Scan(&applicationState); err != nil {
		return EmailApplyResolutionResult{}, err
	}

	var balance int
	if err := tx.QueryRow(ctx, `
    select balance from linear_job.jobtrace_apply_credits where profile_id=$1::uuid`, op.ProfileID).Scan(&balance); err != nil {
		return EmailApplyResolutionResult{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return EmailApplyResolutionResult{}, err
	}
	return EmailApplyResolutionResult{
		OperationID: op.ID, ApplicationID: op.ApplicationID, ProfileID: op.ProfileID,
		Resolution: resolution, ProviderID: providerID, ApplicationState: applicationState,
		Balance: balance,
	}, nil
}

// settleEmailAIApplyRunTx closes a deferred AI Apply email run that was left
// waiting on its delivery (running or needs_user) once the delivery settles,
// so it stops holding a credit reservation.
func settleEmailAIApplyRunTx(ctx context.Context, tx pgx.Tx, applicationID, status, reason, confirmation string) error {
	_, err := tx.Exec(ctx, `
    update linear_job.jobtrace_ai_apply_runs
    set status = $2, reason = $3,
        confirmation = case when $4 <> '' then $4 else confirmation end,
        credit_charged = credit_charged or $2 = 'submitted',
        lease_expires_at = null, finished_at = now(), updated_at = now()
    where application_id = $1::uuid and channel = 'email' and status in ('running', 'needs_user')`,
		applicationID, status, reason, confirmation)
	return err
}
