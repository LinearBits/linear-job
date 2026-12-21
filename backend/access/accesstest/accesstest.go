// Package accesstest builds in-memory Pad plan catalogs for standalone Jobs tests.
package accesstest

import (
	"context"
	"net/http"
	"sync"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// MemoryEngine implements jobcontract.EntitlementEngine in memory for tests.
type MemoryEngine struct {
	flags  map[string]map[string]bool
	meters map[string]map[string]int
	mu     sync.Mutex
	spent  map[string]int
	refs   map[string]bool
	hosted map[string]int
}

// periodOf is how often a meter's allowance resets.
func periodOf(meterKey string) string {
	if meterKey == jobcontract.MeterTrackedJobs {
		return "day"
	}
	return "month"
}

// Engine is a catalog in which every plan holds résumés and Jobs, paid plans
// hold AI résumé tools, AI Apply requires Pro, and job_applies/saved_searches
// carry Pad's shipped allowances.
func Engine() *MemoryEngine { return newEngine(true) }

// EngineWithoutAIResume is the shipped catalog shape: no plan grants AI résumé tools.
func EngineWithoutAIResume() *MemoryEngine { return newEngine(false) }

func newEngine(aiResume bool) *MemoryEngine {
	flags := map[string]map[string]bool{
		"free":    {jobcontract.FlagResumes: true, jobcontract.FlagJobtrace: true},
		"starter": {jobcontract.FlagResumes: true, jobcontract.FlagJobtrace: true, jobcontract.FlagAIResume: aiResume},
		"pro":     {jobcontract.FlagResumes: true, jobcontract.FlagJobtrace: true, jobcontract.FlagAutoApply: true, jobcontract.FlagAIResume: aiResume},
	}
	meters := map[string]map[string]int{
		"free":    {jobcontract.MeterJobApplies: 5, jobcontract.MeterSavedSearches: 10, jobcontract.MeterTrackedJobs: 20},
		"starter": {jobcontract.MeterJobApplies: 5, jobcontract.MeterSavedSearches: 10, jobcontract.MeterTrackedJobs: 20},
		"pro":     {jobcontract.MeterJobApplies: 200, jobcontract.MeterSavedSearches: 50, jobcontract.MeterTrackedJobs: jobcontract.Unlimited},
	}
	return &MemoryEngine{
		flags:  flags,
		meters: meters,
		spent:  map[string]int{},
		refs:   map[string]bool{},
		hosted: map[string]int{},
	}
}

// SetHostedResumeDraftsLimit configures hosted_resume_drafts allowance for plan in tests.
func (e *MemoryEngine) SetHostedResumeDraftsLimit(plan string, limit int) {
	e.setMeterLimit(plan, jobcontract.MeterHostedResumeDrafts, limit)
}

// SetTrackedJobsLimit configures how many jobs plan adds or applies to a day.
func (e *MemoryEngine) SetTrackedJobsLimit(plan string, limit int) {
	e.setMeterLimit(plan, jobcontract.MeterTrackedJobs, limit)
}

func (e *MemoryEngine) setMeterLimit(plan, meterKey string, limit int) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.meters[plan] == nil {
		e.meters[plan] = map[string]int{}
	}
	e.meters[plan][meterKey] = limit
}

func (e *MemoryEngine) Require(_ context.Context, opts jobcontract.ResolveOptions, flag string) (int, string) {
	if jobcontract.Bypass(opts) {
		return 0, ""
	}
	plan := jobcontract.EffectivePlanIDAt(opts.PlanID, opts.SubscriptionStatus, opts.CurrentPeriodEnd, time.Now())
	if e.flags[plan][flag] {
		return 0, ""
	}
	return http.StatusPaymentRequired, "upgrade required"
}

func (e *MemoryEngine) MeterLimit(_ context.Context, opts jobcontract.ResolveOptions, meterKey string) int {
	if jobcontract.Bypass(opts) {
		return jobcontract.Unlimited
	}
	plan := jobcontract.EffectivePlanIDAt(opts.PlanID, opts.SubscriptionStatus, opts.CurrentPeriodEnd, time.Now())
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.meters[plan][meterKey]
}

func (e *MemoryEngine) MonthlyApplyCredits(ctx context.Context, opts jobcontract.ResolveOptions) int {
	return e.MeterLimit(ctx, opts, jobcontract.MeterJobApplies)
}

func (e *MemoryEngine) GrantedByAnyPlan(_ context.Context, flag string) bool {
	for _, plan := range []string{"free", "starter", "pro"} {
		if e.flags[plan][flag] {
			return true
		}
	}
	return false
}

func (e *MemoryEngine) AllowanceFor(_ context.Context, opts jobcontract.ResolveOptions, meterKey string, now time.Time) (jobcontract.Allowance, bool, error) {
	plan := jobcontract.EffectivePlanIDAt(opts.PlanID, opts.SubscriptionStatus, opts.CurrentPeriodEnd, now)
	e.mu.Lock()
	defer e.mu.Unlock()
	limit, ok := e.meters[plan][meterKey]
	if !ok {
		return jobcontract.Allowance{}, false, nil
	}
	period := periodOf(meterKey)
	if limit == jobcontract.Unlimited || jobcontract.Bypass(opts) {
		return jobcontract.Allowance{Key: meterKey, Limit: jobcontract.Unlimited, Unlimited: true, Period: period}, true, nil
	}
	periodRef, resetsAt := jobcontract.AllowancePeriodRef(period, now)
	used := e.spent[opts.ProfileID+"|"+meterKey+"|"+periodRef]
	rem := limit - used
	if rem < 0 {
		rem = 0
	}
	return jobcontract.Allowance{
		Key:       meterKey,
		Limit:     limit,
		Remaining: rem,
		Period:    period,
		ResetsAt:  resetsAt,
	}, true, nil
}

func (e *MemoryEngine) SpendAllowance(_ context.Context, opts jobcontract.ResolveOptions, meterKey string, amount int, _, spendRef string, now time.Time) (jobcontract.Allowance, bool, bool, error) {
	plan := jobcontract.EffectivePlanIDAt(opts.PlanID, opts.SubscriptionStatus, opts.CurrentPeriodEnd, now)
	e.mu.Lock()
	defer e.mu.Unlock()
	limit, ok := e.meters[plan][meterKey]
	if !ok {
		return jobcontract.Allowance{}, false, false, nil
	}
	period := periodOf(meterKey)
	if limit == jobcontract.Unlimited || jobcontract.Bypass(opts) {
		return jobcontract.Allowance{Key: meterKey, Limit: jobcontract.Unlimited, Unlimited: true, Period: period}, true, true, nil
	}
	periodRef, resetsAt := jobcontract.AllowancePeriodRef(period, now)
	bucket := opts.ProfileID + "|" + meterKey + "|" + periodRef
	refKey := bucket + "|" + spendRef
	if spendRef != "" && e.refs[refKey] {
		rem := limit - e.spent[bucket]
		if rem < 0 {
			rem = 0
		}
		return jobcontract.Allowance{Key: meterKey, Limit: limit, Remaining: rem, Period: period, ResetsAt: resetsAt, Replayed: true}, true, true, nil
	}
	if e.spent[bucket]+amount > limit {
		rem := limit - e.spent[bucket]
		if rem < 0 {
			rem = 0
		}
		return jobcontract.Allowance{Key: meterKey, Limit: limit, Remaining: rem, Period: period, ResetsAt: resetsAt}, false, true, nil
	}
	e.spent[bucket] += amount
	if spendRef != "" {
		e.refs[refKey] = true
	}
	return jobcontract.Allowance{
		Key:       meterKey,
		Limit:     limit,
		Remaining: limit - e.spent[bucket],
		Period:    period,
		ResetsAt:  resetsAt,
		ChargedAt: now,
	}, true, true, nil
}

func (e *MemoryEngine) Refund(_ context.Context, profileID, meterKey string, amount int, _, _ string) (int, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	periodRef, _ := jobcontract.AllowancePeriodRef(periodOf(meterKey), time.Now())
	bucket := profileID + "|" + meterKey + "|" + periodRef
	e.spent[bucket] -= amount
	if e.spent[bucket] < 0 {
		e.spent[bucket] = 0
	}
	return e.spent[bucket], nil
}

func (e *MemoryEngine) LimitReachedBody(a jobcontract.Allowance, _ string) map[string]any {
	return map[string]any{
		"code":      "allowance_exhausted",
		"allowance": a.Body(),
	}
}
