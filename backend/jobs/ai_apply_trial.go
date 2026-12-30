package jobs

import (
	"context"
	"net/http"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/LinearBits/linear-job/access"
)

const aiApplyTrialLimit = access.FreeTrialSubmissions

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
	reader := h.storesView().aiApplyTrialReader
	if reader == nil {
		return aiApplyTrial{}, nil
	}
	return reader.readAIApplyTrial(ctx, profileID, appID)
}
