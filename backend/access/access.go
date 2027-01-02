package access

import (
	"context"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httproute"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

var featureLabels = map[string]string{
	jobcontract.FlagAIResume:  "AI résumé tools",
	jobcontract.FlagAutoApply: "AI Apply",
	jobcontract.FlagResumes:   "Résumés",
	jobcontract.FlagJobtrace:  "Jobs",
}

// Options is the entitlement lookup for p.
func Options(p *jobcontract.Profile) jobcontract.ResolveOptions {
	if p == nil {
		return jobcontract.ResolveOptions{PlanID: "free", SubscriptionStatus: "none"}
	}
	return jobcontract.ResolveOptions{
		ProfileID:          p.ID,
		PlanID:             p.PlanID,
		SubscriptionStatus: p.SubscriptionStatus,
		CurrentPeriodEnd:   p.CurrentPeriodEnd,
		IsAdmin:            p.HasStaffEntitlements(),
	}
}

// Has reports whether p holds flag. A missing engine grants staff only.
func Has(ctx context.Context, e jobcontract.EntitlementEngine, p *jobcontract.Profile, flag string) bool {
	code, _ := Require(ctx, e, p, flag)
	return code == 0
}

// Require returns 0 when p holds flag, else the status and message to answer.
func Require(ctx context.Context, e jobcontract.EntitlementEngine, p *jobcontract.Profile, flag string) (int, string) {
	opts := Options(p)
	if jobcontract.Bypass(opts) {
		return 0, ""
	}
	if e == nil {
		return http.StatusForbidden, label(flag) + " is unavailable"
	}
	code, msg := e.Require(ctx, opts, flag)
	if code == http.StatusPaymentRequired && !e.GrantedByAnyPlan(ctx, flag) {
		if flag == jobcontract.FlagAIResume {
			return http.StatusForbidden, label(flag) + " are not included in any plan yet; connect your own AI key in Settings to use them"
		}
		return http.StatusForbidden, label(flag) + " is not included in any plan yet"
	}
	return code, msg
}

// MeterLimit is p's allowance for meterKey; jobcontract.Unlimited for staff.
func MeterLimit(ctx context.Context, e jobcontract.EntitlementEngine, p *jobcontract.Profile, meterKey string) int {
	opts := Options(p)
	if jobcontract.Bypass(opts) {
		return jobcontract.Unlimited
	}
	if e == nil {
		return 0
	}
	return e.MeterLimit(ctx, opts, meterKey)
}

// MonthlyApplyCredits is p's job_applies allowance for the current period.
func MonthlyApplyCredits(ctx context.Context, e jobcontract.EntitlementEngine, p *jobcontract.Profile) int {
	opts := Options(p)
	if jobcontract.Bypass(opts) {
		return ProMonthlyApplies
	}
	if e == nil {
		return 0
	}
	return e.MonthlyApplyCredits(ctx, opts)
}

func label(flag string) string {
	if l, ok := featureLabels[flag]; ok {
		return l
	}
	return strings.ReplaceAll(flag, "_", " ")
}

// Switch reports whether background Jobs work may run on this tick.
type Switch func(context.Context) bool

// On reports whether work may run now.
func (s Switch) On(ctx context.Context) bool {
	return s == nil || s(ctx)
}

// Router is the registration surface the Jobs handlers mount their routes on.
type Router = httproute.Router
