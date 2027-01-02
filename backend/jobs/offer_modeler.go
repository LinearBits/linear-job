package jobs

import (
	"math"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"

	"github.com/LinearBits/linear-job/access"
)

// OfferModelRequest models 4-year vesting schedules, equity sensitivity,
// effective taxes, and Cost-of-Living purchasing power for an offer.
type OfferModelRequest struct {
	CompanyName     string    `json:"companyName"`
	RoleTitle       string    `json:"roleTitle"`
	Currency        string    `json:"currency"`
	BaseSalary      int       `json:"baseSalary"`
	AnnualBonusPct  float64   `json:"annualBonusPct"`
	SignOnBonus     int       `json:"signOnBonus"`
	SignOnYear2     int       `json:"signOnYear2"`
	EquityTotal     int       `json:"equityTotal"`
	VestingPreset   string    `json:"vestingPreset"` // "standard" | "frontloaded" | "amazon" | "custom"
	CustomVestPcts  []float64 `json:"customVestPcts,omitempty"`
	BenefitsAnnual  int       `json:"benefitsAnnual"`
	PTODays         int       `json:"ptoDays"`
	CityHub         string    `json:"cityHub"` // e.g. "sf", "nyc", "seattle", "austin", "chicago", "remote_us", "london"
	EffectiveTaxPct *float64  `json:"effectiveTaxPct,omitempty"`
}

// OfferYearProjection breaks down compensation for one vesting year.
type OfferYearProjection struct {
	Year             int     `json:"year"`
	VestPct          float64 `json:"vestPct"`
	Base             int     `json:"base"`
	Bonus            int     `json:"bonus"`
	SignOn           int     `json:"signOn"`
	Equity           int     `json:"equity"`
	Benefits         int     `json:"benefits"`
	GrossTotal       int     `json:"grossTotal"`
	EstimatedNet     int     `json:"estimatedNet"`
	COLAdjustedGross int     `json:"colAdjustedGross"`
}

// OfferEquityScenario models 4-year total comp under equity valuation shifts.
type OfferEquityScenario struct {
	Label       string  `json:"label"`
	Multiplier  float64 `json:"multiplier"`
	FourYearTC  int     `json:"fourYearTotalComp"`
	AnnualAvgTC int     `json:"annualAverageComp"`
}

// OfferModelResponse is returned by POST /api/jobs/offers/model.
type OfferModelResponse struct {
	CompanyName        string                `json:"companyName"`
	RoleTitle          string                `json:"roleTitle"`
	Currency           string                `json:"currency"`
	VestingPreset      string                `json:"vestingPreset"`
	CityHub            string                `json:"cityHub"`
	COLIndex           float64               `json:"colIndex"`
	EffectiveTaxPct    float64               `json:"effectiveTaxPct"`
	FourYearGrossTotal int                   `json:"fourYearGrossTotal"`
	FourYearNetTotal   int                   `json:"fourYearNetTotal"`
	AnnualAvgGross     int                   `json:"annualAvgGross"`
	AnnualAvgNet       int                   `json:"annualAvgNet"`
	COLAdjustedAnnual  int                   `json:"colAdjustedAnnual"`
	EffectiveHourly    int                   `json:"effectiveHourly"`
	Years              []OfferYearProjection `json:"years"`
	EquityScenarios    []OfferEquityScenario `json:"equityScenarios"`
}

var cityCOLAndTax = map[string]struct {
	label  string
	colIdx float64
	taxPct float64
}{
	"sf":        {"San Francisco Bay Area", 1.38, 34.0},
	"nyc":       {"New York City", 1.36, 34.5},
	"seattle":   {"Seattle", 1.18, 26.0},
	"boston":    {"Boston", 1.24, 30.0},
	"la":        {"Los Angeles", 1.26, 33.0},
	"chicago":   {"Chicago", 1.04, 29.5},
	"austin":    {"Austin", 1.00, 24.5},
	"denver":    {"Denver", 1.06, 28.5},
	"remote_us": {"US National Baseline", 1.00, 28.0},
	"london":    {"London", 1.22, 36.0},
	"toronto":   {"Toronto", 1.08, 35.0},
	"berlin":    {"Berlin", 0.96, 39.0},
}

func init() {
	RegisterFeatureModule(StaticFeatureModule{
		ID:          "offer-modeler",
		Group:       "market",
		Description: "4-year vesting curve, equity sensitivity, after-tax take-home, and Cost-of-Living offer modeler.",
		Workspace:   "discover",
		ModuleFlag:  jobcontract.FlagJobsMarket,
		Endpoints:   []string{"POST /api/jobs/offers/model"},
		Mount: func(h *Handler, mux access.Router) {
			mux.HandleFunc("POST /api/jobs/offers/model", h.handleModelOffer)
		},
	})
}

func (h *Handler) handleModelOffer(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireSession(w, r); !ok {
		return
	}
	var req OfferModelRequest
	if !decodeJSONBody(w, r, &req) {
		return
	}
	if req.BaseSalary <= 0 || req.BaseSalary > 10_000_000 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "validation_error", "baseSalary must be between 1 and 10,000,000")
		return
	}
	if req.AnnualBonusPct < 0 || req.AnnualBonusPct > 500 || req.EquityTotal < 0 || req.EquityTotal > 100_000_000 || req.SignOnBonus < 0 || req.SignOnYear2 < 0 || req.BenefitsAnnual < 0 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "validation_error", "compensation figures must be non-negative and within valid bounds")
		return
	}
	writeNoStoreJSON(w, http.StatusOK, modelFourYearOffer(req))
}

func modelFourYearOffer(req OfferModelRequest) OfferModelResponse {
	preset := strings.ToLower(strings.TrimSpace(req.VestingPreset))
	vest := []float64{25, 25, 25, 25}
	switch preset {
	case "frontloaded", "google":
		preset = "frontloaded"
		vest = []float64{33, 33, 22, 12}
	case "amazon", "backloaded":
		preset = "amazon"
		vest = []float64{5, 15, 40, 40}
	case "custom":
		if len(req.CustomVestPcts) == 4 {
			sum := 0.0
			valid := true
			for _, v := range req.CustomVestPcts {
				if v < 0 || v > 100 {
					valid = false
				}
				sum += v
			}
			if valid && sum > 0 {
				for i := 0; i < 4; i++ {
					vest[i] = (req.CustomVestPcts[i] * 100.0) / sum
				}
			}
		}
	default:
		preset = "standard"
	}

	hubKey := strings.ToLower(strings.TrimSpace(req.CityHub))
	hub, ok := cityCOLAndTax[hubKey]
	if !ok {
		hubKey = "remote_us"
		hub = cityCOLAndTax[hubKey]
	}
	taxPct := hub.taxPct
	if req.EffectiveTaxPct != nil && *req.EffectiveTaxPct >= 0 && *req.EffectiveTaxPct <= 65 {
		taxPct = *req.EffectiveTaxPct
	}

	currency := strings.ToUpper(strings.TrimSpace(req.Currency))
	if currency == "" {
		currency = "USD"
	}
	annualBonus := int(math.Round(float64(req.BaseSalary) * (req.AnnualBonusPct / 100.0)))
	years := make([]OfferYearProjection, 0, 4)
	fourYrGross, fourYrNet := 0, 0

	for i := 0; i < 4; i++ {
		signOn := 0
		if i == 0 {
			signOn = req.SignOnBonus
		} else if i == 1 {
			signOn = req.SignOnYear2
		}
		eq := int(math.Round(float64(req.EquityTotal) * (vest[i] / 100.0)))
		gross := req.BaseSalary + annualBonus + signOn + eq + req.BenefitsAnnual
		taxable := req.BaseSalary + annualBonus + signOn + eq
		net := int(math.Round(float64(taxable)*(1.0-taxPct/100.0))) + req.BenefitsAnnual
		colAdj := int(math.Round(float64(gross) / hub.colIdx))
		fourYrGross += gross
		fourYrNet += net
		years = append(years, OfferYearProjection{
			Year:             i + 1,
			VestPct:          math.Round(vest[i]*10) / 10,
			Base:             req.BaseSalary,
			Bonus:            annualBonus,
			SignOn:           signOn,
			Equity:           eq,
			Benefits:         req.BenefitsAnnual,
			GrossTotal:       gross,
			EstimatedNet:     net,
			COLAdjustedGross: colAdj,
		})
	}

	avgGross := fourYrGross / 4
	avgNet := fourYrNet / 4
	colAnnual := int(math.Round(float64(avgGross) / hub.colIdx))

	pto := req.PTODays
	if pto < 0 || pto > 60 {
		pto = 15
	}
	workHours := max(1000, annualWorkHours-pto*8)
	hourly := avgGross / workHours

	nonEquity4Yr := fourYrGross - req.EquityTotal
	scenarios := []OfferEquityScenario{}
	for _, sc := range []struct {
		label string
		mult  float64
	}{
		{"Bear (-30% equity)", 0.70},
		{"Base (grant value)", 1.00},
		{"Growth (+50% equity)", 1.50},
		{"Breakout (2x equity)", 2.00},
	} {
		tc := nonEquity4Yr + int(math.Round(float64(req.EquityTotal)*sc.mult))
		scenarios = append(scenarios, OfferEquityScenario{
			Label:       sc.label,
			Multiplier:  sc.mult,
			FourYearTC:  tc,
			AnnualAvgTC: tc / 4,
		})
	}

	return OfferModelResponse{
		CompanyName:        firstNonEmpty(strings.TrimSpace(req.CompanyName), "Offer"),
		RoleTitle:          firstNonEmpty(strings.TrimSpace(req.RoleTitle), "Role"),
		Currency:           currency,
		VestingPreset:      preset,
		CityHub:            hubKey,
		COLIndex:           hub.colIdx,
		EffectiveTaxPct:    taxPct,
		FourYearGrossTotal: fourYrGross,
		FourYearNetTotal:   fourYrNet,
		AnnualAvgGross:     avgGross,
		AnnualAvgNet:       avgNet,
		COLAdjustedAnnual:  colAnnual,
		EffectiveHourly:    hourly,
		Years:              years,
		EquityScenarios:    scenarios,
	}
}
