package jobs

import (
	"context"
	"fmt"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5"
)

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
	defer tx.Rollback(ctx) //nolint:errcheck
	if err := r.db.Q.WithTx(tx).EnsureJobtraceCreditBalance(ctx, postgres.EnsureJobtraceCreditBalanceParams{Column1: pid, Balance: int32(initialGrant)}); err != nil {
		return 0, false, fmt.Errorf("seed credit balance: %w", err)
	}
	var current int
	if err := tx.QueryRow(ctx, `
select balance from linear_job.jobtrace_apply_credits where profile_id = $1::uuid for update`, pid).Scan(&current); err != nil {
		return 0, false, err
	}
	var replay bool
	if err := tx.QueryRow(ctx, `
select exists (
  select 1 from linear_job.jobtrace_credit_ledger where profile_id = $1::uuid and ref_id = $2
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
update linear_job.jobtrace_apply_credits set balance = $2, updated_at = now() where profile_id = $1::uuid`, pid, next); err != nil {
		return 0, false, err
	}
	if _, err := tx.Exec(ctx, `
insert into linear_job.jobtrace_credit_ledger (profile_id, delta, reason, ref_id) values ($1::uuid, $2, $3, $4)`,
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

// CreditLedgerView is ListCreditLedger for callers that only serialize it
// (the Pad admin console), so they need not import this package's types.
func (r *Repository) CreditLedgerView(ctx context.Context, profileID string) (any, error) {
	ledger, err := r.ListCreditLedger(ctx, profileID)
	if ledger == nil {
		ledger = []CreditLedgerEntry{}
	}
	return ledger, err
}
