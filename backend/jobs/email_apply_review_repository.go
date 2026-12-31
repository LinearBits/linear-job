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

func (r *Repository) QuarantineEmailApply(ctx context.Context, op EmailApplyOperation, reason string) (bool, error) {
	reason = clampLen(strings.TrimSpace(reason), 2000)
	tag, err := r.db.Pool().Exec(ctx, `
    update jobs.jobtrace_email_apply_operations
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
    from jobs.jobtrace_email_apply_operations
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
	defer database.RollbackTx(ctx, tx)

	loadAudit := func() (emailApplyResolutionAudit, error) {
		return scanEmailApplyResolutionAudit(tx.QueryRow(ctx, `
      select operation_id::text, application_id::text, profile_id::text, resolution, provider_id
      from jobs.jobtrace_email_apply_resolution_audit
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
      select coalesce((select balance from jobs.jobtrace_apply_credits where profile_id=$1::uuid), 0)`,
			audit.ProfileID).Scan(&balance); err != nil {
			return EmailApplyResolutionResult{}, err
		}
		applicationState := "applied"
		if audit.Resolution == EmailApplyConfirmedNotSent {
			applicationState = "saved"
		}
		if err := tx.QueryRow(ctx, `select status from jobs.jobtrace_applications where id=$1::uuid and profile_id=$2::uuid`, audit.ApplicationID, audit.ProfileID).Scan(&applicationState); err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return EmailApplyResolutionResult{}, err
		}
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
    from jobs.jobtrace_email_apply_operations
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
	if resolution == EmailApplyConfirmedSent && strings.HasPrefix(op.LastError, "prepared email ") {
		return EmailApplyResolutionResult{}, fmt.Errorf("%w: email was stopped before sending and cannot be confirmed sent", ErrEmailApplyResolutionConflict)
	}
	if resolution == EmailApplyConfirmedSent && providerID == "" {
		providerID = "manual-confirmation:" + op.ID
	}
	if _, err := tx.Exec(ctx, `
    insert into jobs.jobtrace_email_apply_resolution_audit (
      operation_id, application_id, profile_id, actor_profile_id,
      actor_was_admin, resolution, provider_id, note
    ) values ($1, $2::uuid, $3::uuid, $4, $5, $6, $7, $8)`,
		operationID, op.ApplicationID, op.ProfileID, actorID,
		in.ActorIsAdmin, resolution, providerID, note); err != nil {
		return EmailApplyResolutionResult{}, err
	}
	if resolution == EmailApplyConfirmedNotSent {
		if err := settleEmailAIApplyRunTx(ctx, tx, op.ApplicationID, op.ProfileID, aiRunFailed, "email not sent", ""); err != nil {
			return EmailApplyResolutionResult{}, err
		}
	}

	var applicationState string
	if resolution == EmailApplyConfirmedSent {
		if _, err := tx.Exec(ctx, `
      update jobs.jobtrace_email_apply_operations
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
      from jobs.jobtrace_applications
      where id=$1::uuid and profile_id=$2::uuid
      for update`, op.ApplicationID, op.ProfileID).Scan(&currentStatus, &applyMethod); err != nil {
			return EmailApplyResolutionResult{}, err
		}
		tag, err := tx.Exec(ctx, `
      update jobs.jobtrace_apply_credits
      set balance=balance+1, updated_at=now()
      where profile_id=$1::uuid`, op.ProfileID)
		if err != nil {
			return EmailApplyResolutionResult{}, err
		}
		if tag.RowsAffected() == 0 {
			return EmailApplyResolutionResult{}, errors.New("apply credits account missing for refund")
		}
		if _, err := tx.Exec(ctx, `
      insert into jobs.jobtrace_credit_ledger (profile_id, delta, reason, ref_id)
      values ($1::uuid, 1, 'email_apply_refund', $2)`, op.ProfileID, op.ID); err != nil {
			return EmailApplyResolutionResult{}, err
		}
		if currentStatus == "applied" && applyMethod == "email" {
			if _, err := tx.Exec(ctx, `
      update jobs.jobtrace_applications
      set status='saved', applied_at=null, updated_at=now()
      where id=$1::uuid and profile_id=$2::uuid`, op.ApplicationID, op.ProfileID); err != nil {
				return EmailApplyResolutionResult{}, err
			}
		}
		if _, err := tx.Exec(ctx, `
      delete from jobs.jobtrace_email_apply_operations where id=$1`, operationID); err != nil {
			return EmailApplyResolutionResult{}, err
		}
	}
	if err := tx.QueryRow(ctx, `select status from jobs.jobtrace_applications where id=$1::uuid and profile_id=$2::uuid`, op.ApplicationID, op.ProfileID).Scan(&applicationState); err != nil {
		return EmailApplyResolutionResult{}, err
	}

	var balance int
	if err := tx.QueryRow(ctx, `
    select balance from jobs.jobtrace_apply_credits where profile_id=$1::uuid`, op.ProfileID).Scan(&balance); err != nil {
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
