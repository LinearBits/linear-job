package jobs

import (
	"context"
	"fmt"
	"math"
	"net/url"
	"strconv"
	"strings"

	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

const annualWorkHours = 2080

func parseNonnegativeInt32(raw string) (int32, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0, true
	}
	value, err := strconv.ParseInt(raw, 10, 32)
	if err != nil || value < 0 {
		return 0, false
	}
	return int32(value), true
}

func annualizeHourlyBound(hourly int32) int32 {
	if hourly <= 0 {
		return 0
	}
	const maxHourly = math.MaxInt32 / annualWorkHours
	if hourly > maxHourly {
		return math.MaxInt32
	}
	return hourly * annualWorkHours
}

func applyHourlyBounds(salaryMin, salaryMax int32, payPeriod string) (int32, int32) {
	if payPeriod != "hour" {
		return salaryMin, salaryMax
	}
	if salaryMin > 0 {
		salaryMin = annualizeHourlyBound(salaryMin)
	}
	if salaryMax > 0 {
		salaryMax = annualizeHourlyBound(salaryMax)
	}
	return salaryMin, salaryMax
}

// parseEnumList merges two comma lists, drops blanks and repeats, and fails
// on any value outside allowed.
func parseEnumList(allowed map[string]bool, lists ...string) ([]string, bool) {
	var out []string
	seen := map[string]bool{}
	for _, list := range lists {
		for _, part := range strings.Split(list, ",") {
			v := strings.ToLower(strings.TrimSpace(part))
			if v == "" || seen[v] {
				continue
			}
			if !allowed[v] {
				return nil, false
			}
			seen[v] = true
			out = append(out, v)
		}
	}
	return out, true
}

func parseEmploymentTypeList(primary, secondary string) (string, bool) {
	out, ok := parseEnumList(applicationEmploymentTypes, primary, secondary)
	return strings.Join(out, ","), ok
}

func parseContractTypeList(primary, secondary string) ([]string, bool) {
	return parseEnumList(applicationContractTypes, primary, secondary)
}

func parseBoardTypePayParams(q url.Values) (employmentType string, contractTypes []string, payUnit, payPeriod, errMsg string) {
	var ok bool
	if employmentType, ok = parseEmploymentTypeList(q.Get("employmentType"), q.Get("employmentTypes")); !ok {
		return "", nil, "", "", "invalid employmentType"
	}
	if contractTypes, ok = parseContractTypeList(q.Get("contractType"), q.Get("contractTypes")); !ok {
		return "", nil, "", "", "invalid contractType"
	}
	payUnit = strings.ToLower(strings.TrimSpace(q.Get("payUnit")))
	switch payUnit {
	case "", "hour", "day", "week", "month", "year":
	default:
		return "", nil, "", "", "invalid payUnit"
	}
	payPeriod = strings.ToLower(strings.TrimSpace(q.Get("payPeriod")))
	switch payPeriod {
	case "", "year", "hour":
	default:
		return "", nil, "", "", "invalid payPeriod"
	}
	return employmentType, contractTypes, payUnit, payPeriod, ""
}

// savedFilter is the wire/stored shape of a JobFilter for a saved search. It is
// intentionally a subset of the board filter: resume_id, limit, offset and status
// are owned by the search row / dispatcher, never the stored filter. Unknown JSON
// keys are dropped by the plain struct decode, which is the "unknown keys are
// dropped" guarantee.
type savedFilter struct {
	Q                  string   `json:"q,omitempty"`
	Country            string   `json:"country,omitempty"`
	Company            string   `json:"company,omitempty"`
	Remote             string   `json:"remote,omitempty"`
	Source             string   `json:"source,omitempty"`
	Location           string   `json:"location,omitempty"`
	Department         string   `json:"department,omitempty"`
	WorkMode           string   `json:"workMode,omitempty"`
	EmploymentType     string   `json:"employmentType,omitempty"`
	EmploymentTypes    []string `json:"employmentTypes,omitempty"`
	ContractTypes      []string `json:"contractTypes,omitempty"`
	PayPeriod          string   `json:"payPeriod,omitempty"`
	PayUnit            string   `json:"payUnit,omitempty"`
	Seniority          string   `json:"seniority,omitempty"`
	SalaryMin          int32    `json:"salaryMin,omitempty"`
	SalaryMax          int32    `json:"salaryMax,omitempty"`
	SalaryCurrency     string   `json:"salaryCurrency,omitempty"`
	Sponsorship        string   `json:"sponsorship,omitempty"`
	Benefits           []string `json:"benefits,omitempty"`
	Industry           string   `json:"industry,omitempty"`
	CompanySize        string   `json:"companySize,omitempty"`
	ApplicationChannel string   `json:"applicationChannel,omitempty"`
	PostedWithinDays   int32    `json:"postedWithinDays,omitempty"`
	PostedWithinHours  int32    `json:"postedWithinHours,omitempty"`
	ExcludedCompanies  []string `json:"excludedCompanies,omitempty"`
	ExcludedSkills     []string `json:"excludedSkills,omitempty"`
	Roles              []string `json:"roles,omitempty"`
	ChangedWithinDays  int32    `json:"changedWithinDays,omitempty"`
	GhostRisk          string   `json:"ghostRisk,omitempty"`
	Sort               string   `json:"sort,omitempty"`
	Skills             []string `json:"skills,omitempty"`
	Lat                float64  `json:"lat,omitempty"`
	Lng                float64  `json:"lng,omitempty"`
	RadiusKm           float64  `json:"radiusKm,omitempty"`
	IncludeRemote      *bool    `json:"includeRemote,omitempty"`
	MatchFloor         int32    `json:"matchFloor,omitempty"`
	// EligibleOnly false turns off the vault eligibility defaults (unset = on).
	EligibleOnly *bool `json:"eligibleOnly,omitempty"`
	// ExcludeClearance true or false is an explicit choice over the vault.
	ExcludeClearance *bool `json:"excludeClearance,omitempty"`
	// ExcludeCitizenship true or false is an explicit choice over the vault.
	ExcludeCitizenship *bool  `json:"excludeCitizenship,omitempty"`
	PayTransparency    string `json:"payTransparency,omitempty"`
}

func normalizeSavedFilterTypeAndPay(f *savedFilter) {
	f.EmploymentType = strings.TrimSpace(f.EmploymentType)
	empCombined := make([]string, 0, len(f.EmploymentTypes)+1)
	if f.EmploymentType != "" {
		empCombined = append(empCombined, strings.Split(f.EmploymentType, ",")...)
	}
	empCombined = append(empCombined, f.EmploymentTypes...)
	validEmps := onlyValues(empCombined, jobTypeValues)
	f.EmploymentTypes = validEmps
	f.EmploymentType = strings.Join(validEmps, ",")
	f.ContractTypes = onlyValues(f.ContractTypes, contractTypeValues)
	switch strings.ToLower(strings.TrimSpace(f.PayPeriod)) {
	case "hour", "year":
		f.PayPeriod = strings.ToLower(strings.TrimSpace(f.PayPeriod))
	default:
		f.PayPeriod = ""
	}
	switch strings.ToLower(strings.TrimSpace(f.PayUnit)) {
	case "hour", "day", "week", "month", "year":
		f.PayUnit = strings.ToLower(strings.TrimSpace(f.PayUnit))
	default:
		f.PayUnit = ""
	}
}

func savedFilterEmploymentParam(f savedFilter) string {
	if f.EmploymentType != "" {
		return f.EmploymentType
	}
	return strings.Join(f.EmploymentTypes, ",")
}

// facetCountParams copies CountJobtraceJobs params into a facet-count params
// struct. Generated facet queries share identical column shapes/tags.
func facetCountParams[T any](base postgres.CountJobtraceJobsParams) (T, error) {
	var out T
	switch p := any(&out).(type) {
	case *postgres.FacetCountJobtraceSourcesParams:
		*p = postgres.FacetCountJobtraceSourcesParams(base)
	case *postgres.FacetCountJobtraceDepartmentsParams:
		*p = postgres.FacetCountJobtraceDepartmentsParams(base)
	case *postgres.FacetCountJobtraceWorkModesParams:
		*p = postgres.FacetCountJobtraceWorkModesParams(base)
	case *postgres.FacetCountJobtraceEmploymentTypesParams:
		*p = postgres.FacetCountJobtraceEmploymentTypesParams(base)
	case *postgres.FacetCountJobtraceSenioritiesParams:
		*p = postgres.FacetCountJobtraceSenioritiesParams(base)
	case *postgres.FacetCountJobtraceSalaryCurrenciesParams:
		*p = postgres.FacetCountJobtraceSalaryCurrenciesParams(base)
	case *postgres.FacetCountJobtraceBenefitsParams:
		*p = postgres.FacetCountJobtraceBenefitsParams(base)
	case *postgres.FacetCountJobtraceIndustriesParams:
		*p = postgres.FacetCountJobtraceIndustriesParams(base)
	case *postgres.FacetCountJobtraceCompanySizesParams:
		*p = postgres.FacetCountJobtraceCompanySizesParams(base)
	case *postgres.FacetCountJobtraceApplicationChannelsParams:
		*p = postgres.FacetCountJobtraceApplicationChannelsParams(base)
	case *postgres.FacetCountJobtraceRoleCategoriesParams:
		*p = postgres.FacetCountJobtraceRoleCategoriesParams(base)
	case *postgres.FacetCountJobtraceContractTypesParams:
		*p = postgres.FacetCountJobtraceContractTypesParams(base)
	case *postgres.FacetCountJobtracePayTransparencyParams:
		*p = postgres.FacetCountJobtracePayTransparencyParams(base)
	default:
		return out, fmt.Errorf("unsupported facet params type %T", out)
	}
	return out, nil
}

func (r *Repository) loadContractTypeFacet(ctx context.Context, base postgres.CountJobtraceJobsParams) ([]string, map[string]int, error) {
	return loadFacetDimension(
		ctx, base,
		func(p *postgres.CountJobtraceJobsParams) { p.ContractTypes = []string{} },
		r.db.Q.FacetCountJobtraceContractTypes,
		func(row postgres.FacetCountJobtraceContractTypesRow) (string, int64) {
			return row.Value, row.Count
		},
	)
}
