package jobs

import (
	"fmt"
	"math"
	"net/http"
	"strings"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

// NegotiationScript is a ready-to-send counter-offer email draft.
type NegotiationScript struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Subject string `json:"subject"`
	Body    string `json:"body"`
}

// NegotiationPlan summarizes deterministic counter-offer anchors and market positioning.
type NegotiationPlan struct {
	OfferAnnualBase       int                 `json:"offerAnnualBase"`
	OfferYear1Total       int                 `json:"offerYear1Total"`
	OfferRecurringTotal   int                 `json:"offerRecurringTotal"`
	MarketP50             int                 `json:"marketP50,omitempty"`
	MarketP75             int                 `json:"marketP75,omitempty"`
	MarketP90             int                 `json:"marketP90,omitempty"`
	OfferedPercentile     *int                `json:"offeredPercentile,omitempty"`
	ConservativeCounter   int                 `json:"conservativeCounter"`
	RecommendedCounter    int                 `json:"recommendedCounter"`
	StretchCounter        int                 `json:"stretchCounter"`
	SuggestedSignOnBridge int                 `json:"suggestedSignOnBridge"`
	Rationale             []string            `json:"rationale"`
	Scripts               []NegotiationScript `json:"scripts"`
}

func roundToNearest500(v float64) int {
	if v <= 0 {
		return 0
	}
	return int(math.Round(v/500.0) * 500)
}

func buildNegotiationPlan(in struct {
	CompanyName          string
	RoleTitle            string
	Currency             string
	BaseSalary           int
	AnnualBonusPct       float64
	SignOnBonus          int
	EquityTotal          int
	EquityVestYears      int
	BenefitsAnnual       int
	PTODays              int
	CompetingOfferAnnual int
	TargetAnnual         int
	SenderName           string
}, loadMarket func(int) CompBenchmarkDTO) NegotiationPlan {
	vest := in.EquityVestYears
	if vest <= 0 {
		vest = 4
	}
	dto := computeTotalComp(JobOfferDTO{
		CompanyName:     firstNonBlank(in.CompanyName, "the company"),
		RoleTitle:       firstNonBlank(in.RoleTitle, "the role"),
		Currency:        firstNonBlank(in.Currency, "USD"),
		BaseSalary:      in.BaseSalary,
		AnnualBonusPct:  in.AnnualBonusPct,
		SignOnBonus:     in.SignOnBonus,
		EquityTotal:     in.EquityTotal,
		EquityVestYears: vest,
		BenefitsAnnual:  in.BenefitsAnnual,
		PTODays:         in.PTODays,
	})

	plan := NegotiationPlan{
		OfferAnnualBase:     dto.BaseSalary,
		OfferYear1Total:     dto.Year1TotalComp,
		OfferRecurringTotal: dto.RecurringTotalComp,
		Rationale:           []string{},
		Scripts:             []NegotiationScript{},
	}

	var p50, p75, p90 int
	market := loadMarket(dto.RecurringTotalComp)
	if market.SampleSize >= 4 {
		p50, p75, p90 = market.P50, market.P75, market.P90
		plan.MarketP50 = p50
		plan.MarketP75 = p75
		plan.MarketP90 = p90
		plan.OfferedPercentile = market.OfferedPercentile
	}

	anchorBase := float64(dto.RecurringTotalComp)
	if anchorBase <= 0 {
		anchorBase = float64(dto.BaseSalary)
	}
	plan.ConservativeCounter = roundToNearest500(anchorBase * 1.07)
	plan.RecommendedCounter = roundToNearest500(anchorBase * 1.12)
	plan.StretchCounter = roundToNearest500(anchorBase * 1.18)

	if p75 > plan.RecommendedCounter {
		plan.RecommendedCounter = roundToNearest500(float64(p75))
		plan.Rationale = append(plan.Rationale, fmt.Sprintf("Market P75 sits at %s %d; anchoring near P75 keeps your ask market-grounded.", dto.Currency, p75))
	}
	if in.CompetingOfferAnnual > plan.RecommendedCounter {
		plan.RecommendedCounter = roundToNearest500(float64(in.CompetingOfferAnnual) * 1.04)
		plan.StretchCounter = max(plan.StretchCounter, roundToNearest500(float64(in.CompetingOfferAnnual)*1.08))
		plan.Rationale = append(plan.Rationale, fmt.Sprintf("Competing offer (%s %d) gives strong objective leverage for matching + modest upside.", dto.Currency, in.CompetingOfferAnnual))
	}
	if in.TargetAnnual > plan.RecommendedCounter && in.TargetAnnual <= int(anchorBase*1.35) {
		plan.RecommendedCounter = roundToNearest500(float64(in.TargetAnnual))
	}
	gap := max(0, plan.RecommendedCounter-dto.RecurringTotalComp)
	plan.SuggestedSignOnBridge = roundToNearest500(float64(max(10000, gap)))
	if len(plan.Rationale) == 0 {
		plan.Rationale = append(plan.Rationale, "A 10–14% total-comp counter leaves room to bridge via base, equity refresh, or sign-on bonus.")
	}
	if dto.AnnualEquity == 0 && dto.BaseSalary > 0 {
		plan.Rationale = append(plan.Rationale, "Offer currently shows zero equity; consider asking for an initial equity grant or sign-on bridge.")
	}

	signOff := firstNonBlank(in.SenderName, "Candidate")
	role := firstNonBlank(in.RoleTitle, "Software Engineer")
	company := firstNonBlank(in.CompanyName, "Team")
	cur := dto.Currency

	plan.Scripts = []NegotiationScript{
		{
			ID:      "initial_counter",
			Title:   "Collaborative market-aligned counter",
			Subject: fmt.Sprintf("%s Offer — %s", company, role),
			Body: fmt.Sprintf(
				"Hi [Recruiter Name],\n\nThank you again for extending the offer for the %s role at %s — I'm genuinely excited about the team and the problems ahead.\n\nAfter reviewing the full compensation package (%s %d recurring total comp) alongside current market benchmarks and my scope expectations, I would love to get closer to %s %d in annual total compensation (for example via base salary or equity). If we can align around that range, I am ready to move forward enthusiastically.\n\nHappy to jump on a brief call to discuss.\n\nBest,\n%s",
				role, company, cur, dto.RecurringTotalComp, cur, plan.RecommendedCounter, signOff,
			),
		},
		{
			ID:      "sign_on_bridge",
			Title:   "Sign-on & equity bridge (when base bands are tight)",
			Subject: fmt.Sprintf("Compensation flexibility on %s %s offer", company, role),
			Body: fmt.Sprintf(
				"Hi [Recruiter Name],\n\nI understand base salary bands can have tight guardrails. If base remains at %s %d, could we bridge the gap with a %s %d one-time sign-on bonus or additional 4-year equity?\n\nThat would make the Year-1 transition straightforward and allow me to sign right away.\n\nThank you for looking into this,\n%s",
				cur, dto.BaseSalary, cur, plan.SuggestedSignOnBridge, signOff,
			),
		},
		{
			ID:      "competing_offer",
			Title:   "Competing process leverage",
			Subject: fmt.Sprintf("Timeline & compensation discussion — %s (%s)", role, company),
			Body: fmt.Sprintf(
				"Hi [Recruiter Name],\n\n%s remains my top choice. As I wrap up another active offer at %s %d total compensation, matching or approaching %s %d would make this an easy decision for me to accept immediately and cancel remaining interviews.\n\nPlease let me know what's feasible on your side.\n\nBest,\n%s",
				company, cur, in.CompetingOfferAnnual, cur, plan.RecommendedCounter, signOff,
			),
		},
	}
	if in.CompetingOfferAnnual <= 0 {
		plan.Scripts = plan.Scripts[:2]
	}

	return plan
}

func (h *Handler) handleGetApplicationOffer(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.offersPrepStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	appID := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(appID); err != nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	offers, err := store.ListJobOffers(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "offer lookup failed")
		return
	}
	for _, o := range offers {
		if strings.EqualFold(o.ApplicationID, appID) {
			httputil.WriteJSON(w, http.StatusOK, map[string]any{"offer": computeTotalComp(o)})
			return
		}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"offer": nil})
}

func (h *Handler) handleNegotiationPlan(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	var body struct {
		CompanyName          string  `json:"companyName"`
		RoleTitle            string  `json:"roleTitle"`
		RoleCategory         string  `json:"roleCategory"`
		Country              string  `json:"country"`
		Seniority            string  `json:"seniority"`
		Currency             string  `json:"currency"`
		BaseSalary           int     `json:"baseSalary"`
		AnnualBonusPct       float64 `json:"annualBonusPct"`
		SignOnBonus          int     `json:"signOnBonus"`
		EquityTotal          int     `json:"equityTotal"`
		EquityVestYears      int     `json:"equityVestYears"`
		BenefitsAnnual       int     `json:"benefitsAnnual"`
		PTODays              int     `json:"ptoDays"`
		CompetingOfferAnnual int     `json:"competingOfferAnnual"`
		TargetAnnual         int     `json:"targetAnnual"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if body.BaseSalary <= 0 || body.BaseSalary > 10_000_000 {
		httputil.WriteErr(w, http.StatusBadRequest, "baseSalary must be between 1 and 10,000,000")
		return
	}
	cur := strings.ToUpper(strings.TrimSpace(body.Currency))
	if cur == "" {
		cur = "USD"
	}
	loadMarket := func(offered int) CompBenchmarkDTO {
		if benchStore, ok := h.repo.(salaryBenchmarkStore); ok {
			benchmark, err := benchStore.QuerySalaryBenchmarks(ctx, strings.TrimSpace(body.RoleCategory), normalizeGlobalCountry(body.Country), strings.TrimSpace(body.Seniority), cur, offered)
			if err == nil {
				return benchmark
			}
		}
		return CompBenchmarkDTO{}
	}
	senderName := strings.TrimSpace(p.DisplayName)
	if prof, err := h.repo.GetApplicantProfile(ctx, p.ID); err == nil && prof != nil && strings.TrimSpace(prof.FullName) != "" {
		senderName = prof.FullName
	}
	plan := buildNegotiationPlan(struct {
		CompanyName          string
		RoleTitle            string
		Currency             string
		BaseSalary           int
		AnnualBonusPct       float64
		SignOnBonus          int
		EquityTotal          int
		EquityVestYears      int
		BenefitsAnnual       int
		PTODays              int
		CompetingOfferAnnual int
		TargetAnnual         int
		SenderName           string
	}{
		CompanyName:          body.CompanyName,
		RoleTitle:            body.RoleTitle,
		Currency:             cur,
		BaseSalary:           body.BaseSalary,
		AnnualBonusPct:       body.AnnualBonusPct,
		SignOnBonus:          body.SignOnBonus,
		EquityTotal:          body.EquityTotal,
		EquityVestYears:      body.EquityVestYears,
		BenefitsAnnual:       body.BenefitsAnnual,
		PTODays:              body.PTODays,
		CompetingOfferAnnual: body.CompetingOfferAnnual,
		TargetAnnual:         body.TargetAnnual,
		SenderName:           senderName,
	}, loadMarket)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"plan": plan})
}
