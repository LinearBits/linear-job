package jobs

import (
	"context"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/eligibility"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/jobs/ingest"
	"github.com/LinearBits/linear-job/jobs/policyrules"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

// JobSignalFactor explains one contributing signal to freshness / ghost risk.
type JobSignalFactor struct {
	Key    string `json:"key"`
	Label  string `json:"label"`
	Impact int    `json:"impact"` // negative lowers risk (fresh/verified), positive raises ghost risk
	Detail string `json:"detail"`
}

// JobSignalsDTO breaks down freshness, provenance velocity, and ghost score.
type JobSignalsDTO struct {
	JobID          string            `json:"jobId"`
	GhostScore     int               `json:"ghostScore"`
	RiskTier       string            `json:"riskTier"`      // low | moderate | high
	FreshnessTier  string            `json:"freshnessTier"` // hot | fresh | aging | stale | unknown
	AgeDays        int               `json:"ageDays"`
	LastSeenHours  int               `json:"lastSeenHours"`
	HasSalary      bool              `json:"hasSalary"`
	IsDirectATS    bool              `json:"isDirectAts"`
	SourceCount    int               `json:"sourceCount"`
	RepostedCount  int               `json:"repostedCount"`
	Status         string            `json:"status"`
	Recommendation string            `json:"recommendation"`
	Factors        []JobSignalFactor `json:"factors"`
}

// CompBenchmarkDTO holds market salary distribution percentiles and optional
// comparison percentile for a user-provided offer/target figure.
type CompBenchmarkDTO struct {
	RoleCategory      string `json:"roleCategory,omitempty"`
	Country           string `json:"country,omitempty"`
	Seniority         string `json:"seniority,omitempty"`
	Currency          string `json:"currency"`
	SampleSize        int    `json:"sampleSize"`
	Min               int    `json:"min"`
	P25               int    `json:"p25"`
	P50               int    `json:"p50"`
	P75               int    `json:"p75"`
	P90               int    `json:"p90"`
	Max               int    `json:"max"`
	OfferedAnnual     int    `json:"offeredAnnual,omitempty"`
	OfferedPercentile *int   `json:"offeredPercentile,omitempty"`
}

// SponsorshipFlag explains one detected visa/clearance signal in a job posting.
type SponsorshipFlag struct {
	Code        string `json:"code"`
	Label       string `json:"label"`
	Sentiment   string `json:"sentiment"` // positive | restrictive | neutral
	Explanation string `json:"explanation"`
}

// JobSponsorshipAnalysisDTO returns structured visa sponsorship & clearance info.
type JobSponsorshipAnalysisDTO struct {
	JobID       string            `json:"jobId"`
	Status      string            `json:"status"` // yes | no | unspecified
	Details     string            `json:"details,omitempty"`
	Summary     string            `json:"summary"`
	Flags       []SponsorshipFlag `json:"flags"`
	USCitizen   bool              `json:"usCitizenRequired"`
	Clearance   bool              `json:"clearanceRequired"`
	VisaSupport bool              `json:"visaSupport"`
}

// ApplicationEventDTO represents a timeline stage change, note, or reminder.
type ApplicationEventDTO struct {
	ID            string     `json:"id"`
	ApplicationID string     `json:"applicationId"`
	Kind          string     `json:"kind"` // stage_change | note | call | reminder
	FromStatus    string     `json:"fromStatus,omitempty"`
	ToStatus      string     `json:"toStatus,omitempty"`
	Note          string     `json:"note"`
	DueAt         *time.Time `json:"dueAt,omitempty"`
	CompletedAt   *time.Time `json:"completedAt,omitempty"`
	CreatedAt     time.Time  `json:"createdAt"`
}

// DueReminderDTO includes joined application context for pipeline nudges.
type DueReminderDTO struct {
	ID                string     `json:"id"`
	ApplicationID     string     `json:"applicationId"`
	Note              string     `json:"note"`
	DueAt             *time.Time `json:"dueAt,omitempty"`
	CreatedAt         time.Time  `json:"createdAt"`
	JobTitle          string     `json:"jobTitle"`
	JobCompany        string     `json:"jobCompany"`
	ApplicationStatus string     `json:"applicationStatus"`
}

// StaleApplicationNudgeDTO flags applications waiting on follow-up.
type StaleApplicationNudgeDTO struct {
	ApplicationID string    `json:"applicationId"`
	JobTitle      string    `json:"jobTitle"`
	JobCompany    string    `json:"jobCompany"`
	Status        string    `json:"status"`
	DaysInStage   int       `json:"daysInStage"`
	StageSince    time.Time `json:"stageSince"`
	UpdatedAt     time.Time `json:"updatedAt"`
	SuggestedNote string    `json:"suggestedNote"`
}

type featurePipelineStore interface {
	QuerySalaryBenchmarks(ctx context.Context, roleCategory, country, seniority, currency string, offered int) (CompBenchmarkDTO, error)
	InsertApplicationEvent(ctx context.Context, applicationID, profileID, kind, fromStatus, toStatus, note string, dueAt *time.Time) (ApplicationEventDTO, error)
	ListApplicationEvents(ctx context.Context, applicationID, profileID string) ([]ApplicationEventDTO, error)
	CompleteApplicationReminder(ctx context.Context, id, profileID string) (bool, error)
	ListDueApplicationReminders(ctx context.Context, profileID string) ([]DueReminderDTO, error)
	ListStaleApplications(ctx context.Context, profileID string) ([]StaleApplicationNudgeDTO, error)
}

func (h *Handler) pipelineStore() (featurePipelineStore, bool) {
	if s, ok := h.repo.(featurePipelineStore); ok {
		return s, true
	}
	return nil, false
}

// --- #7 Freshness & Ghost-Score Breakdown ---

func (h *Handler) handleJobSignals(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	detail := h.visibleJobDetail(w, r, id)
	if detail == nil {
		return
	}
	activeSources := make(map[string]struct{})
	if detail.Status == "active" && strings.TrimSpace(detail.Source) != "" {
		activeSources[strings.ToLower(strings.TrimSpace(detail.Source))] = struct{}{}
	}
	if store, ok := h.discoveryStore(); ok && detail.SourceCount > 1 {
		if _, sightings, err := store.ListJobSourceSightings(r.Context(), detail.ID); err == nil {
			for _, sighting := range sightings {
				provider := strings.ToLower(strings.TrimSpace(sighting.Source))
				if sighting.JobStatus == "active" && !sighting.Hidden && provider != "" {
					activeSources[provider] = struct{}{}
				}
			}
		}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"signals": buildJobSignals(detail, time.Now().UTC(), len(activeSources))})
}

func buildJobSignals(detail *JobDetail, now time.Time, srcCount int) JobSignalsDTO {
	refTime := eligibility.EarliestKnownDate(detail.PostedAt, detail.FirstSeenAt)
	canApply := eligibility.EvaluateWithLastSeen(detail.Status, detail.PostedAt, detail.FirstSeenAt, detail.LastSeenAt, now)
	knownPublication := detail.PostedAt != nil && !detail.PostedAt.IsZero() && !detail.PostedAt.After(now)
	ageDays := 0
	if !refTime.IsZero() && now.After(refTime) {
		ageDays = int(now.Sub(refTime).Hours() / 24)
	}
	lastSeenHours := 0
	knownHeartbeat := !detail.LastSeenAt.IsZero() && !detail.LastSeenAt.After(now)
	if knownHeartbeat {
		lastSeenHours = int(now.Sub(detail.LastSeenAt).Hours())
	}
	repostedCount := 0
	for _, ev := range detail.Events {
		if strings.EqualFold(ev.Kind, "reopened") || strings.EqualFold(ev.Kind, "resurrected") {
			repostedCount++
		}
	}
	hasSalary := (detail.SalaryMin != nil && *detail.SalaryMin > 0) || (detail.SalaryMax != nil && *detail.SalaryMax > 0)
	isDirectATS := ingest.SourcePriority(detail.Source) >= 90

	factors := make([]JobSignalFactor, 0, 6)
	ageLabel := "Posted"
	if knownPublication && refTime.Before(*detail.PostedAt) {
		ageLabel = "First seen"
	}
	switch {
	case !knownPublication:
		evidence := "The employer publication date is unavailable."
		if !refTime.IsZero() && !refTime.After(now) {
			evidence = fmt.Sprintf("First seen %d days ago.", ageDays)
		}
		factors = append(factors, JobSignalFactor{Key: "age", Label: "Publication date unknown", Detail: evidence})
	case ageDays <= 3:
		factors = append(factors, JobSignalFactor{Key: "age", Label: ageLabel + " within 3 days", Impact: -15, Detail: fmt.Sprintf("%d days old — early applicant window", ageDays)})
	case ageDays <= 14:
		factors = append(factors, JobSignalFactor{Key: "age", Label: ageLabel + " within 2 weeks", Impact: -5, Detail: fmt.Sprintf("%d days old — active hiring window", ageDays)})
	case ageDays < 30:
		factors = append(factors, JobSignalFactor{Key: "age", Label: ageLabel + " over 14 days ago", Impact: 15, Detail: fmt.Sprintf("%d days old — pipeline may already have finalists", ageDays)})
	default:
		factors = append(factors, JobSignalFactor{Key: "age", Label: ageLabel + " 30+ days ago", Impact: 35, Detail: fmt.Sprintf("%d days old — evergreen or slow-moving requisition", ageDays)})
	}

	if hasSalary {
		factors = append(factors, JobSignalFactor{Key: "salary", Label: "Disclosed salary band", Impact: -10, Detail: "Budgeted reqs with explicit compensation close faster"})
	} else {
		factors = append(factors, JobSignalFactor{Key: "salary", Label: "No salary disclosed", Impact: 10, Detail: "Compensation band omitted in posting text"})
	}

	if isDirectATS {
		factors = append(factors, JobSignalFactor{Key: "ats", Label: "Verified direct ATS", Impact: -12, Detail: fmt.Sprintf("Synced directly from %s board", detail.Source)})
	} else {
		factors = append(factors, JobSignalFactor{Key: "ats", Label: "Aggregator or secondary feed", Impact: 5, Detail: fmt.Sprintf("Sourced via %s", detail.Source)})
	}

	if srcCount > 1 {
		factors = append(factors, JobSignalFactor{Key: "provenance", Label: "Cross-source corroborated", Impact: -8, Detail: fmt.Sprintf("Active across %d providers", srcCount)})
	}

	if repostedCount > 0 {
		factors = append(factors, JobSignalFactor{Key: "repost", Label: "Repeatedly reopened", Impact: repostedCount * 12, Detail: fmt.Sprintf("Reopened %d time(s) after disappearing", repostedCount)})
	}

	if knownHeartbeat && detail.Status == "active" && lastSeenHours <= 24 {
		factors = append(factors, JobSignalFactor{Key: "heartbeat", Label: "Seen in last 24h", Impact: -5, Detail: "Verified active in recent crawler sweep"})
	} else if lastSeenHours > 72 {
		factors = append(factors, JobSignalFactor{Key: "heartbeat", Label: "Not recently re-verified", Impact: 12, Detail: fmt.Sprintf("Last seen %d hours ago", lastSeenHours)})
	}

	freshnessTier := "fresh"
	switch {
	case !canApply.CanApply:
		freshnessTier = "stale"
	case !knownPublication:
		freshnessTier = "unknown"
	case ageDays <= 2:
		freshnessTier = "hot"
	case ageDays <= 10:
		freshnessTier = "fresh"
	case ageDays <= 25:
		freshnessTier = "aging"
	default:
		freshnessTier = "stale"
	}

	riskTier := "low"
	rec := "Strong active signal — prioritize applying directly."
	switch {
	case !canApply.CanApply:
		riskTier = "high"
		rec = canApply.Reason
	case detail.GhostScore >= 60:
		riskTier = "high"
		rec = "Elevated ghost risk (aging or repeatedly reopened). Reach out to a team lead or recruiter if applying."
	case detail.GhostScore >= 30:
		riskTier = "moderate"
		rec = "Moderate queue depth; tailor resume keywords before submitting."
	}
	if canApply.Category == "unknown" {
		rec = canApply.Reason
	}

	return JobSignalsDTO{
		JobID:          detail.ID,
		GhostScore:     detail.GhostScore,
		RiskTier:       riskTier,
		FreshnessTier:  freshnessTier,
		AgeDays:        ageDays,
		LastSeenHours:  lastSeenHours,
		HasSalary:      hasSalary,
		IsDirectATS:    isDirectATS,
		SourceCount:    srcCount,
		RepostedCount:  repostedCount,
		Status:         detail.Status,
		Recommendation: rec,
		Factors:        factors,
	}
}

// --- #8 Salary Normalization & Benchmark Percentiles ---

func (h *Handler) handleCompBenchmark(w http.ResponseWriter, r *http.Request) {
	store, ok := h.pipelineStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	q := r.URL.Query()
	roleCategory := strings.TrimSpace(q.Get("roleCategory"))
	country := normalizeGlobalCountry(q.Get("country"))
	seniority := strings.TrimSpace(q.Get("seniority"))
	currency := strings.ToUpper(strings.TrimSpace(q.Get("currency")))
	if currency == "" {
		currency = "USD"
	}
	offered := parseBoundedInt(q.Get("offered"), 0, 0, 5_000_000)

	bench, err := h.loadCompBenchmark(r.Context(), store, roleCategory, country, seniority, currency, offered)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"benchmark": bench})
}

func (h *Handler) loadCompBenchmark(ctx context.Context, store featurePipelineStore, roleCategory, country, seniority, currency string, offered int) (CompBenchmarkDTO, error) {
	compute := func() (CompBenchmarkDTO, error) {
		queryCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), salaryInsightsComputeTimeout)
		defer cancel()
		return store.QuerySalaryBenchmarks(queryCtx, roleCategory, country, seniority, currency, offered)
	}
	if h.benchmarkCache == nil {
		return compute()
	}
	key := fmt.Sprintf("%q/%q/%q/%q/%d", roleCategory, country, seniority, currency, offered)
	return h.benchmarkCache.load(key, compute)
}

// --- #9 Deep Visa Sponsorship & Clearance Classifier ---

var (
	reH1B = regexp.MustCompile(`(?i)\bh[\s-]?1[\s-]?b\b`)
	reOPT = regexp.MustCompile(`(?i)\b(opt|cpt|stem\s+opt)\b`)
)

func (h *Handler) handleJobSponsorship(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	detail := h.visibleJobDetail(w, r, id)
	if detail == nil {
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"sponsorship": classifySponsorshipDetail(detail)})
}

func classifySponsorshipDetail(detail *JobDetail) JobSponsorshipAnalysisDTO {
	details := strings.TrimSpace(detail.SponsorshipDetails)
	explicit := detail.Sponsorship
	if !detail.LinkOut && strings.TrimSpace(detail.Description) != "" && (details == "clearance_or_citizenship" || details == "no_sponsorship_clearance") {
		// These stored values came from text inference. Re-evaluate them
		// against the current classifier, unless the text is a link-out
		// excerpt: ingest read them from the full posting.
		explicit = nil
		details = ""
	}
	sponBool, derivedDetails := ingest.ExtractSponsorshipDetails(detail.Title, detail.Description, explicit)
	if details == "" {
		details = derivedDetails
	}
	status := "unspecified"
	visaSupport := false
	if sponBool.Valid {
		if sponBool.Bool {
			status = "yes"
			visaSupport = true
		} else {
			status = "no"
		}
	}

	flags := make([]SponsorshipFlag, 0, 5)
	text := detail.Title + "\n" + detail.Description
	clearance, citizen := ingest.WorkAuthorizationRestrictions(text)
	if detail.LinkOut {
		for _, code := range detail.WorkRestrictions {
			clearance = clearance || code == policyrules.RequirementClearance
			citizen = citizen || strings.HasPrefix(code, policyrules.RequirementCitizenshipPrefix)
		}
	}

	if visaSupport {
		flags = append(flags, SponsorshipFlag{
			Code:        "visa_support",
			Label:       "Visa Sponsorship Supported",
			Sentiment:   "positive",
			Explanation: "Employer text indicates willingness to sponsor work authorization or visas.",
		})
	}
	if details == "relocation_offered" || details == "visa_sponsorship_and_relocation" {
		flags = append(flags, SponsorshipFlag{
			Code:        "relocation",
			Label:       "Relocation Assistance",
			Sentiment:   "neutral",
			Explanation: "Posting mentions relocation assistance.",
		})
	}
	if reH1B.MatchString(text) {
		sent := "neutral"
		exp := "Posting mentions H-1B work authorization."
		switch status {
		case "yes":
			sent = "positive"
		case "no":
			sent = "restrictive"
			exp = "H-1B mentioned alongside work-authorization restrictions."
		}
		flags = append(flags, SponsorshipFlag{
			Code:        "h1b",
			Label:       "H-1B Mentioned",
			Sentiment:   sent,
			Explanation: exp,
		})
	}
	if reOPT.MatchString(text) {
		flags = append(flags, SponsorshipFlag{
			Code:        "opt_cpt",
			Label:       "OPT / CPT Reference",
			Sentiment:   "neutral",
			Explanation: "Posting references F-1 OPT/CPT eligibility or restrictions.",
		})
	}
	if clearance {
		flags = append(flags, SponsorshipFlag{
			Code:        "clearance",
			Label:       "Security Clearance / ITAR",
			Sentiment:   "restrictive",
			Explanation: "Defense, federal, or export-controlled clearance requirements apply.",
		})
	}
	if citizen {
		flags = append(flags, SponsorshipFlag{
			Code:        "citizenship",
			Label:       "Citizenship Required",
			Sentiment:   "restrictive",
			Explanation: "Requires citizenship / domestic permanent work authorization.",
		})
	}
	if status == "no" && !clearance && !citizen {
		flags = append(flags, SponsorshipFlag{
			Code:        "no_sponsorship",
			Label:       "No Visa Sponsorship",
			Sentiment:   "restrictive",
			Explanation: "Posting states employer does not currently sponsor work visas.",
		})
	}

	summary := "Visa sponsorship policy is not explicitly stated in this posting."
	switch status {
	case "yes":
		summary = "Posting signals openness to visa sponsorship or transfer support."
	case "no":
		if clearance || citizen {
			summary = "Requires domestic citizenship or security clearance (no visa sponsorship)."
		} else {
			summary = "Posting explicitly restricts or declines visa sponsorship."
		}
	}

	return JobSponsorshipAnalysisDTO{
		JobID:       detail.ID,
		Status:      status,
		Details:     details,
		Summary:     summary,
		Flags:       flags,
		USCitizen:   citizen,
		Clearance:   clearance,
		VisaSupport: visaSupport,
	}
}

func (r *Repository) QuerySalaryBenchmarks(ctx context.Context, roleCategory, country, seniority, currency string, offered int) (CompBenchmarkDTO, error) {
	out := CompBenchmarkDTO{
		RoleCategory: roleCategory, Country: country, Seniority: seniority, Currency: currency, OfferedAnnual: offered,
	}
	err := r.db.Pool().QueryRow(ctx, `
		with salaries as (
		  select coalesce(nullif(j.salary_max, 0), j.salary_min) as annual_salary
		  from linear_job.jobtrace_jobs j
		  where not j.hidden
		    and j.is_canonical
		    and j.status = 'active'
		    and j.owner_profile_id is null
		    and coalesce(nullif(j.salary_max, 0), j.salary_min) between 15000 and 2500000
		    and ($1 = '' or j.role_category = $1)
		    and ($2 = '' or lower(j.country) = lower($2))
		    and ($3 = '' or j.seniority = $3)
		    and ($4 = '' or upper(coalesce(nullif(j.salary_currency, ''), 'USD')) = upper($4))
		)
		select count(*),
		  coalesce(min(annual_salary), 0),
		  coalesce(round(percentile_cont(0.25) within group (order by annual_salary)::numeric), 0)::int,
		  coalesce(round(percentile_cont(0.50) within group (order by annual_salary)::numeric), 0)::int,
		  coalesce(round(percentile_cont(0.75) within group (order by annual_salary)::numeric), 0)::int,
		  coalesce(round(percentile_cont(0.90) within group (order by annual_salary)::numeric), 0)::int,
		  coalesce(max(annual_salary), 0),
		  case when $5::bigint > 0 then
		    round(100.0 * count(*) filter (where annual_salary <= $5) / nullif(count(*), 0))::int
		  end
		from salaries
	`, roleCategory, country, seniority, currency, offered).Scan(
		&out.SampleSize, &out.Min, &out.P25, &out.P50, &out.P75, &out.P90, &out.Max, &out.OfferedPercentile,
	)
	return out, err
}
