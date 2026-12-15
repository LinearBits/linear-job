package jobs

import "time"

const (
	defaultSalaryInsightsWindow  = 180
	salaryInsightsComputeTimeout = 40 * time.Second
	minSalaryInsightSamples      = 5
	minSalaryInsightCompanies    = 2
	maxSalaryTitleQueryLength    = 120
	maxSalaryCountryLength       = 80
	// salaryTitleListLimit is how many title rows one response carries.
	salaryTitleListLimit = 50
)

type SalaryInsightsFilter struct {
	Country    string
	Currency   string
	WindowDays int
	TitleQuery string
	// Role limits the cohort to one IT role category ('' = every tech role).
	Role string
}

type SalaryInsights struct {
	GeneratedAt   time.Time `json:"generatedAt"`
	Country       string    `json:"country"`
	Currency      string    `json:"currency"`
	WindowDays    int       `json:"windowDays"`
	Total         int       `json:"total"`
	Disclosed     int       `json:"disclosed"`
	ExcludedCount int       `json:"excludedCount"`
	// SampleSize and CompanyCount back the percentiles: complete ranges left
	// after outliers, a subset of Disclosed (which counts one-sided ranges).
	SampleSize       int                        `json:"sampleSize"`
	CompanyCount     int                        `json:"companyCount"`
	Coverage         float64                    `json:"coverage"`
	P10              *int                       `json:"p10"`
	P25              *int                       `json:"p25"`
	Median           *int                       `json:"median"`
	P75              *int                       `json:"p75"`
	P90              *int                       `json:"p90"`
	ChangePercent90d *float64                   `json:"changePercent90d"`
	Titles           []SalaryTitleInsight       `json:"titles"`
	Distribution     []SalaryDistributionBucket `json:"distribution"`
	History          []SalaryHistoryPoint       `json:"history"`
	WorkModes        []SalaryDimensionInsight   `json:"workModes"`
	Seniority        []SalaryDimensionInsight   `json:"seniority"`
	// Currencies lists every currency with disclosed pay in this market, role
	// and window, busiest first, so the picker offers only real options.
	Currencies []SalaryCurrencyCount `json:"currencies"`
	// Role echoes the role-category filter ('' = every tech role).
	Role        string                    `json:"role,omitempty"`
	Methodology SalaryInsightsMethodology `json:"methodology"`
	Preview     bool                      `json:"preview"`
	// TitleQuery echoes a title search; Titles then lists its best-supported
	// matches (up to salaryTitleListLimit) and TitleMatches counts them all.
	TitleQuery   string `json:"titleQuery,omitempty"`
	TitleMatches int    `json:"titleMatches,omitempty"`
	// Stale marks figures older than salarySnapshotFreshFor, served while a
	// newer snapshot is computed; GeneratedAt says how old they are.
	Stale bool `json:"stale,omitempty"`
}

// salaryInsightsSnapshot is one market's precomputed figures. Insights holds
// the default page (TitleQuery empty); TitleIndex holds every title group with
// a complete range, in list order, so any title search is answered from it.
type salaryInsightsSnapshot struct {
	Insights   SalaryInsights       `json:"insights"`
	TitleIndex []SalaryTitleInsight `json:"titleIndex"`
}

type SalaryCurrencyCount struct {
	Code  string `json:"code"`
	Count int    `json:"count"`
}

type SalaryTitleInsight struct {
	Key              string   `json:"key"`
	Label            string   `json:"label"`
	SampleSize       int      `json:"sampleSize"`
	CompanyCount     int      `json:"companyCount"`
	ExcludedCount    int      `json:"excludedCount"`
	P10              *int     `json:"p10"`
	P25              *int     `json:"p25"`
	Median           *int     `json:"median"`
	P75              *int     `json:"p75"`
	P90              *int     `json:"p90"`
	Confidence       string   `json:"confidence"`
	ChangePercent90d *float64 `json:"changePercent90d"`
	OpenJobs         int      `json:"openJobs"`
	NewJobs30d       int      `json:"newJobs30d"`
	// RoleCategory is the IT discipline the title reads as (the salary
	// page's job families); omitted when the label is not a tech title.
	RoleCategory string `json:"roleCategory,omitempty"`
}

type SalaryDimensionInsight struct {
	Key          string `json:"key"`
	Label        string `json:"label"`
	SampleSize   int    `json:"sampleSize"`
	CompanyCount int    `json:"companyCount"`
	P25          *int   `json:"p25"`
	Median       *int   `json:"median"`
	P75          *int   `json:"p75"`
	Confidence   string `json:"confidence"`
}

type SalaryDistributionBucket struct {
	Key        string  `json:"key"`
	Label      string  `json:"label"`
	Lower      int     `json:"min"`
	Upper      int     `json:"max"`
	Count      int     `json:"count"`
	Percentage float64 `json:"percentage"`
}

type SalaryHistoryPoint struct {
	Date         string `json:"date"`
	SampleSize   int    `json:"sampleSize"`
	CompanyCount int    `json:"companyCount"`
	P25          *int   `json:"p25"`
	Median       *int   `json:"median"`
	P75          *int   `json:"p75"`
	Confidence   string `json:"confidence"`
}

type SalaryInsightsMethodology struct {
	Basis                string `json:"basis"`
	Statistic            string `json:"statistic"`
	Source               string `json:"source"`
	IncludesEstimates    bool   `json:"includesEstimates"`
	MinimumSampleSize    int    `json:"minimumSampleSize"`
	MinimumCompanyCount  int    `json:"minimumCompanyCount"`
	MinimumOutlierCohort int    `json:"minimumOutlierCohort"`
	TitleGrouping        string `json:"titleGrouping"`
	DimensionDerivation  string `json:"dimensionDerivation"`
	OutlierPolicy        string `json:"outlierPolicy"`
	OneSidedRanges       string `json:"oneSidedRanges"`
	History              string `json:"history"`
	Note                 string `json:"note"`
}

func salaryInsightsMethodology() SalaryInsightsMethodology {
	return SalaryInsightsMethodology{
		Basis:                "annualized",
		Statistic:            "percentiles of complete posted-range midpoints",
		Source:               "employer-disclosed job posts",
		IncludesEstimates:    false,
		MinimumSampleSize:    minSalaryInsightSamples,
		MinimumCompanyCount:  minSalaryInsightCompanies,
		MinimumOutlierCohort: 20,
		TitleGrouping:        "normalized posted title; machine-learned role labels are descriptive only",
		DimensionDerivation:  "explicit structured or text markers only; ambiguous seniority and work mode are Unspecified",
		OutlierPolicy:        "within normalized-title cohorts of at least 20 complete ranges, excludes log-midpoint robust z-scores above 3.5 using median absolute deviation; smaller cohorts and zero-deviation cohorts retain all values",
		OneSidedRanges:       "included in disclosure coverage, excluded from midpoint percentiles",
		History:              "point-in-time salary states captured from database writes; collection begins at migration",
		Note:                 "Currencies are never mixed or converted. Posted ranges are not realized employee compensation.",
	}
}

func salaryConfidence(sampleSize, companyCount int) string {
	switch {
	case sampleSize >= 30 && companyCount >= 10:
		return "high"
	case sampleSize >= 10 && companyCount >= 4:
		return "medium"
	case sampleSize >= minSalaryInsightSamples && companyCount >= minSalaryInsightCompanies:
		return "low"
	default:
		return "insufficient"
	}
}
