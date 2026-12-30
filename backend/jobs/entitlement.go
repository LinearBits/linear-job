package jobs

import (
	"context"
	"fmt"
	"net/http"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/LinearBits/linear-job/access"
)

const noApplicationCreditsMessage = "out of application credits available for this application. Check your balance and any credits held by open AI Apply runs" // #nosec G101 -- user-facing quota copy, not a credential.

// SetEntitlementEngine wires Jobs feature gates and allowances to Pad's plan
// catalog. Apply credits stay on the Jobs ledger (jobs tables); the
// catalog only decides the monthly allotment.
func (h *Handler) SetEntitlementEngine(e jobcontract.EntitlementEngine) {
	h.engine = e
}

func (h *Handler) requireEntitlement(ctx context.Context, p *jobcontract.Profile, flag string) (int, string) {
	if flag == jobcontract.FlagAutoApply && h.usesAIApplyTrial(ctx, p) {
		trial, err := h.trialCredits(ctx, p.ID, pgtype.UUID{})
		if err != nil {
			return http.StatusServiceUnavailable, "could not check your AI Apply trial"
		}
		if trial.Balance > 0 {
			return 0, ""
		}
		return http.StatusPaymentRequired, "Your five free AI Apply submissions are used. Upgrade to Pro to continue."
	}
	return access.Require(ctx, h.engine, p, flag)
}

func (h *Handler) hasEntitlement(ctx context.Context, p *jobcontract.Profile, flag string) bool {
	code, _ := h.requireEntitlement(ctx, p, flag)
	return code == 0
}

// planRefusal reports a requireEntitlement code that says the plan does not
// hold the feature; any other code means the plan could not be read.
func planRefusal(code int) bool {
	return code == http.StatusPaymentRequired || code == http.StatusForbidden
}

func (h *Handler) monthlyApplyCredits(ctx context.Context, p *jobcontract.Profile) int {
	return access.MonthlyApplyCredits(ctx, h.engine, p)
}

// monthlyCreditPeriodRef is one UTC calendar month for every plan, so the key
// survives plan and status changes within a month and the repository grants
// only an upgrade's shortfall instead of a second allotment.
func monthlyCreditPeriodRef(now time.Time) string {
	return "calendar:" + now.UTC().Format("2006-01")
}

func (h *Handler) ensureMonthlyCredits(ctx context.Context, p *jobcontract.Profile, allotment int) error {
	if p == nil || p.ID == "" {
		return fmt.Errorf("profile required for monthly credits")
	}
	_, err := h.repo.GrantMonthlyCredits(ctx, p.ID, allotment, monthlyCreditPeriodRef(time.Now()))
	return err
}

func (h *Handler) creditBalance(ctx context.Context, p *jobcontract.Profile, initialGrant int) (int, error) {
	if err := h.ensureMonthlyCredits(ctx, p, initialGrant); err != nil {
		return 0, err
	}
	return h.repo.GetCreditBalance(ctx, p.ID, initialGrant)
}
