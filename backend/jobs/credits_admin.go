package jobs

import "context"

// CreditLedgerView is ListCreditLedger for callers that only serialize it
// (the Pad admin console), so they need not import this package's types.
func (r *Repository) CreditLedgerView(ctx context.Context, profileID string) (any, error) {
	ledger, err := r.ListCreditLedger(ctx, profileID)
	if ledger == nil {
		ledger = []CreditLedgerEntry{}
	}
	return ledger, err
}
