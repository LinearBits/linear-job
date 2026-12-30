package jobs

import (
	"context"
	"fmt"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

var _ jobcontract.CreditsLedgerPort = (*Repository)(nil)

// AdjustCreditsAudited satisfies the transport-agnostic CreditsLedgerPort
// contract without passing a pgx.Tx across service boundaries.
func (r *Repository) AdjustCreditsAudited(ctx context.Context, req jobcontract.CreditAdjustmentRequest) (jobcontract.CreditAdjustmentResult, error) {
	balance, adjusted, err := r.AdjustCreditsWithAudit(ctx, req.ProfileID, req.Delta, req.Reason, req.RefID, req.InitialGrant, nil)
	if err != nil {
		return jobcontract.CreditAdjustmentResult{}, err
	}
	return jobcontract.CreditAdjustmentResult{Balance: balance, Adjusted: adjusted}, nil
}

// AdjustCreditsWithAudit is the operator correction on the Jobs apply-credit
// ledger: the balance change, its ledger row and the caller's audit row
// commit together. refID makes it idempotent — a replay of an applied
// operation returns the current balance and writes nothing, the audit
// callback included. ok=false means a deduction would go below zero.
func (r *Repository) AdjustCreditsWithAudit(
	ctx context.Context,
	profileID string,
	delta int,
	reason, refID string,
	initialGrant int,
	audit func(context.Context, pgx.Tx, int) error,
) (balance int, ok bool, err error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, false, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return 0, false, err
	}
	defer database.RollbackTx(ctx, tx)
	if err := r.db.Q.WithTx(tx).EnsureJobtraceCreditBalance(ctx, postgres.EnsureJobtraceCreditBalanceParams{Column1: pid, Balance: database.Int32Clamp(initialGrant)}); err != nil {
		return 0, false, fmt.Errorf("seed credit balance: %w", err)
	}
	var current int
	if err := tx.QueryRow(ctx, `
select balance from jobs.jobtrace_apply_credits where profile_id = $1::uuid for update`, pid).Scan(&current); err != nil {
		return 0, false, err
	}
	var replay bool
	if err := tx.QueryRow(ctx, `
select exists (
  select 1 from jobs.jobtrace_credit_ledger where profile_id = $1::uuid and ref_id = $2
)`, pid, refID).Scan(&replay); err != nil {
		return 0, false, err
	}
	if replay {
		return current, true, tx.Commit(ctx)
	}
	if current+delta < 0 {
		return current, false, tx.Commit(ctx)
	}
	next := current + delta
	if _, err := tx.Exec(ctx, `
update jobs.jobtrace_apply_credits set balance = $2, updated_at = now() where profile_id = $1::uuid`, pid, next); err != nil {
		return 0, false, err
	}
	if _, err := tx.Exec(ctx, `
insert into jobs.jobtrace_credit_ledger (profile_id, delta, reason, ref_id) values ($1::uuid, $2, $3, $4)`,
		pid, delta, reason, refID); err != nil {
		return 0, false, err
	}
	if audit != nil {
		if err := audit(ctx, tx, next); err != nil {
			return 0, false, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, false, err
	}
	return next, true, nil
}
