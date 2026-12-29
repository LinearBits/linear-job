package jobs

import (
	"context"
	"net/http"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-job/access"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5/pgtype"
)

const aiApplyTrialLimit = 5

type aiApplyTrial struct {
	Limit            int `json:"limit"`
	Balance          int `json:"balance"`
	Reserved         int `json:"reserved"`
	AvailableBalance int `json:"availableBalance"`
}

type aiApplyTrialReader interface {
	readAIApplyTrial(context.Context, string, pgtype.UUID) (aiApplyTrial, error)
}

func (h *Handler) usesAIApplyTrial(ctx context.Context, p *jobcontract.Profile) bool {
	if p == nil || p.IsAnonymous || p.ID == "" || h.engine == nil {
		return false
	}
	if jobcontract.EffectivePlanIDAt(p.PlanID, p.SubscriptionStatus, p.CurrentPeriodEnd, time.Now()) != "free" {
		return false
	}
	code, _ := access.Require(ctx, h.engine, p, jobcontract.FlagAutoApply)
	return code == http.StatusPaymentRequired && access.Has(ctx, h.engine, p, jobcontract.FlagJobtrace)
}

func (h *Handler) trialCredits(ctx context.Context, profileID string, appID pgtype.UUID) (aiApplyTrial, error) {
	reader, ok := h.repo.(aiApplyTrialReader)
	if !ok {
		return aiApplyTrial{}, nil
	}
	return reader.readAIApplyTrial(ctx, profileID, appID)
}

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
