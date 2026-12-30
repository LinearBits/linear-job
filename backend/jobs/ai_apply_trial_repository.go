package jobs

import (
	"context"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

func (r *Repository) readAIApplyTrial(ctx context.Context, profileID string, appID pgtype.UUID) (aiApplyTrial, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return aiApplyTrial{}, err
	}
	return readTrialCapacity(ctx, r.db.Pool(), pid, appID)
}

// Trial rows have zero delta. A confirmed submission remains on the ledger
// even if its application is deleted, and a canceled run releases its hold.
const trialReservationSQL = `exists (select 1 from jobs.jobtrace_credit_ledger l
  where l.profile_id = r.profile_id and l.ref_id = r.id::text and l.reason = 'ai_apply_trial')`

const trialHoldSQL = `(` + aiApplyHoldsCreditSQL + ` or
  (r.status in ('failed', 'canceled', 'needs_user') and (r.reason = 'uncertain-submit' or ` + aiApplyPossibleSubmitSQL + `)))`

func readTrialCapacity(
	ctx context.Context,
	db postgres.DBTX,
	pid pgtype.UUID,
	appID pgtype.UUID,
) (aiApplyTrial, error) {
	var used, reserved int
	err := db.QueryRow(ctx, `
select (select count(*) from jobs.jobtrace_credit_ledger
        where profile_id = $1 and reason = 'ai_apply_trial_used'),
       (select count(*) from jobs.jobtrace_ai_apply_runs r
        where r.profile_id = $1 and ($2::uuid is null or r.application_id <> $2)
          and `+trialReservationSQL+` and `+trialHoldSQL+`)`, pid, appID).Scan(&used, &reserved)
	if err != nil {
		return aiApplyTrial{}, err
	}
	balance := max(0, aiApplyTrialLimit-used)
	return aiApplyTrial{
		Limit: aiApplyTrialLimit, Balance: balance, Reserved: reserved, AvailableBalance: max(0, balance-reserved),
	}, nil
}

// chargeAIApplyCreditTx spends one application credit for runID inside the
// caller's transaction. The ledger key (profile, 'ai_apply', run) is unique,
// so a run is never charged twice. When the balance is already empty (a
// support deduction or an email apply spent it after the run was reserved)
// it writes a zero-delta credit_debt row instead, which the next monthly
// grant settles, and returns false.
func chargeAIApplyCreditTx(ctx context.Context, tx pgx.Tx, pid, rid pgtype.UUID) (bool, error) {
	if _, err := tx.Exec(ctx, `
insert into jobs.jobtrace_apply_credits (profile_id, balance)
values ($1, 0) on conflict (profile_id) do nothing`, pid); err != nil {
		return false, err
	}
	var balance int
	if err := tx.QueryRow(ctx, `
select balance from jobs.jobtrace_apply_credits where profile_id = $1 for update`, pid).Scan(&balance); err != nil {
		return false, err
	}
	trial, err := tx.Exec(ctx, `
update jobs.jobtrace_credit_ledger set reason = 'ai_apply_trial_used', created_at = now()
where profile_id = $1 and reason = 'ai_apply_trial' and ref_id = $2::uuid::text`, pid, rid)
	if err != nil {
		return false, err
	}
	if trial.RowsAffected() > 0 {
		return true, nil
	}
	var already bool
	if err := tx.QueryRow(ctx, `
select exists(select 1 from jobs.jobtrace_credit_ledger
  where profile_id = $1 and reason in ('ai_apply', 'ai_apply_trial_used') and ref_id = $2::uuid::text)`, pid, rid).Scan(&already); err != nil {
		return false, err
	}
	if already {
		return true, nil
	}
	if balance < 1 {
		_, err := tx.Exec(ctx, `
insert into jobs.jobtrace_credit_ledger (profile_id, delta, reason, ref_id)
select $1, 0, 'credit_debt', $2::uuid::text
where not exists (select 1 from jobs.jobtrace_credit_ledger
  where profile_id = $1 and reason = 'credit_debt' and ref_id = $2::uuid::text)`, pid, rid)
		return false, err
	}
	if _, err := tx.Exec(ctx, `
update jobs.jobtrace_apply_credits set balance = balance - 1, updated_at = now()
where profile_id = $1`, pid); err != nil {
		return false, err
	}
	if _, err := tx.Exec(ctx, `
insert into jobs.jobtrace_credit_ledger (profile_id, delta, reason, ref_id)
values ($1, -1, 'ai_apply', $2::uuid::text)`, pid, rid); err != nil {
		return false, err
	}
	return true, nil
}
