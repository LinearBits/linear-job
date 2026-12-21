// Package jobs models DTOs for the job freshness tracker.
package jobs

import (
	"encoding/json"
	"strings"
	"time"
	"unicode"

	"github.com/LinearBits/linear-job/eligibility"
	"github.com/LinearBits/linear-job/internal/applymail"
)

// Company is an ATS board registry entry.
type Company struct {
	LastListingComplete  *bool      `json:"lastListingComplete,omitempty"`
	ID                   string     `json:"id"`
	Name                 string     `json:"name"`
	Slug                 string     `json:"slug"`
	ATSProvider          string     `json:"atsProvider"`
	BoardToken           string     `json:"boardToken"`
	CareersURL           string     `json:"careersUrl,omitempty"`
	PollEnabled          bool       `json:"pollEnabled"`
	AutoCreated          bool       `json:"autoCreated"`
	LogoURL              string     `json:"logoUrl"`
	ActiveJobCount       int        `json:"activeJobCount"`
	LastUpdatedJobsCount int        `json:"lastUpdatedJobsCount,omitempty"`
	LastPolledAt         *time.Time `json:"lastPolledAt,omitempty"`
	LastPollStatus       string     `json:"-"`
	LastError            string     `json:"-"`
	ConsecutiveFailures  int        `json:"-"`
	CreatedAt            time.Time  `json:"createdAt"`
}

// CompanyUpdate is an operator edit of one ATS board; nil keeps the value.
type CompanyUpdate struct {
	Name        *string
	ATSProvider *string
	BoardToken  *string
	PollEnabled *bool
}

// CompanyProfile is the public employer popover payload (canonical + board).
type CompanyProfile struct {
	ID               string `json:"id"`
	BoardID          string `json:"boardId"`
	Slug             string `json:"slug"`
	Name             string `json:"name"`
	LogoURL          string `json:"logoUrl"`
	WebsiteURL       string `json:"websiteUrl"`
	CareersURL       string `json:"careersUrl"`
	LinkedinURL      string `json:"linkedinUrl"`
	ShortDescription string `json:"shortDescription"`
	Industry         string `json:"industry"`
	EmployeeRange    string `json:"employeeRange"`
	HQCity           string `json:"hqCity"`
	HQRegion         string `json:"hqRegion"`
	HQCountry        string `json:"hqCountry"`
	Domain           string `json:"domain"`
	EnrichmentStatus string `json:"enrichmentStatus"`
	ActiveJobCount   int    `json:"activeJobCount"`
	Resolved         bool   `json:"resolved"`
}

// JobSummary is a lightweight row for browse views.
type JobSummary struct {
	ApplicationEligibility *eligibility.Result `json:"applicationEligibility,omitempty"`
	ID                     string              `json:"id"`
	CompanyID              string              `json:"companyId"`
	CompanyName            string              `json:"companyName"`
	CompanySlug            string              `json:"companySlug"`
	CompanyLogoURL         string              `json:"companyLogoUrl"`
	Source                 string              `json:"source"`
	Title                  string              `json:"title"`
	Location               string              `json:"location"`
	Country                string              `json:"country,omitempty"`
	Remote                 bool                `json:"remote"`
	Department             string              `json:"department"`
	WorkMode               string              `json:"workMode,omitempty"`
	EmploymentType         string              `json:"employmentType,omitempty"`
	ContractType           string              `json:"contractType,omitempty"`
	Seniority              string              `json:"seniority,omitempty"`
	SalaryMin              *int                `json:"salaryMin,omitempty"`
	SalaryMax              *int                `json:"salaryMax,omitempty"`
	SalaryCurrency         string              `json:"salaryCurrency,omitempty"`
	// CompMin/CompMax/CompUnit are the range as posted ("18–27" per "hour");
	// SalaryMin/SalaryMax are the same range annualized.
	CompMin            *int     `json:"compMin,omitempty"`
	CompMax            *int     `json:"compMax,omitempty"`
	CompUnit           string   `json:"compUnit,omitempty"`
	Sponsorship        *bool    `json:"sponsorship,omitempty"`
	SponsorshipDetails string   `json:"sponsorshipDetails,omitempty"`
	IsCanonical        bool     `json:"isCanonical,omitempty"`
	CanonicalJobID     string   `json:"canonicalJobId,omitempty"`
	SourceCount        int      `json:"sourceCount,omitempty"`
	TopSources         []string `json:"topSources,omitempty"`
	IsPersonal         bool     `json:"isPersonal,omitempty"`
	Benefits           []string `json:"benefits,omitempty"`
	Industry           string   `json:"industry,omitempty"`
	CompanySize        string   `json:"companySize,omitempty"`
	ApplicationChannel string   `json:"applicationChannel,omitempty"`
	ApplyURL           string   `json:"applyUrl"`
	ApplyEmail         string   `json:"applyEmail,omitempty"`
	Status             string   `json:"status"`
	GhostScore         int      `json:"ghostScore"`
	// RoleCategory is the IT discipline (roles.ITCategories) the classifier
	// gave the title. Every catalog row carries one; an application's job to a
	// role that is not a tech role omits it.
	RoleCategory string `json:"roleCategory,omitempty"`
	// PostedAt is when the employer published the posting, or nil when the
	// source did not supply one. Never fall back to FirstSeenAt: that is our
	// crawl time, and printing it as the posting date is the exact lie the
	// column exists to retire.
	PostedAt      *time.Time `json:"postedAt,omitempty"`
	FirstSeenAt   time.Time  `json:"firstSeenAt"`
	LastSeenAt    time.Time  `json:"lastSeenAt"`
	LastChangedAt time.Time  `json:"lastChangedAt"`
	DisappearedAt *time.Time `json:"disappearedAt,omitempty"`
	// MatchScore/MatchVerdict carry the stored score against JobFilter.ResumeID.
	// Nil/empty means "not scored against this résumé yet" — which is not the
	// same as scoring zero, so the score stays a pointer.
	MatchScore   *int   `json:"matchScore,omitempty"`
	MatchVerdict string `json:"matchVerdict,omitempty"`
	// Present when the job has been geocoded (nearby / radius mode).
	Latitude  *float64 `json:"latitude,omitempty"`
	Longitude *float64 `json:"longitude,omitempty"`
	// Distance from the request origin when lat/lng/radiusKm were sent.
	DistanceKm *float64 `json:"distanceKm,omitempty"`
}

// JobDetail is the full detail view including lifecycle events.
type JobDetail struct {
	JobSummary
	Description        string          `json:"description"`
	ContentHash        string          `json:"contentHash"`
	ScreeningQuestions json.RawMessage `json:"screeningQuestions"`
	Events             []JobEvent      `json:"events"`
	// Skills are the canonical lowercase lexicon tokens stored on the row by the
	// ingest enrichment pass ("golang" is normalized to "go"). Already used to
	// back the `skills` search filter; surfaced here so the detail view can show
	// the stack without re-deriving it from the description client-side.
	Skills []string `json:"skills,omitempty"`
	// Role is the taxonomy bucket predicted by linearml-pad /predict/roles, or
	// empty when the prediction was below the write threshold.
	Role string `json:"role,omitempty"`
	// CompSource is provenance for the salary fields: 'posting' when the employer
	// stated it, 'extension' when a user reported it. Never a model estimate —
	// inferred bands travel in their own field so the two can't be confused.
	CompSource string `json:"compSource,omitempty"`
	// Sources carries the known boards and aggregators where this job was found.
	Sources []JobSourceListing `json:"sources,omitempty"`
	// SalaryBenchmark provides market percentile context against similar roles.
	SalaryBenchmark *SalaryBenchmark `json:"salaryBenchmark,omitempty"`
	// OwnerProfileID restricts personal extension-clipped rows to their creator.
	OwnerProfileID string `json:"-"`
	// LinkOut marks a posting whose source may not be republished: Description
	// is a short excerpt and readers go to LinkOutURL for the full posting.
	LinkOut    bool   `json:"linkOut,omitempty"`
	LinkOutURL string `json:"linkOutUrl,omitempty"`
	// RiskFlags are the posting-health, scam and user_reported flags that
	// raise GhostScore (jobs/policyrules).
	RiskFlags []string `json:"riskFlags,omitempty"`
	// WorkRestrictions are the clearance and citizenship requirements ingest
	// read from the full posting (policyrules.RequirementCodes).
	WorkRestrictions []string `json:"-"`
}

// JobSourceListing is one board or aggregator source where a posting was found.
type JobSourceListing struct {
	Source      string    `json:"source"`
	SourceName  string    `json:"sourceName"`
	ApplyURL    string    `json:"applyUrl"`
	IsDirectATS bool      `json:"isDirectAts"`
	FirstSeenAt time.Time `json:"firstSeenAt"`
	LastSeenAt  time.Time `json:"lastSeenAt"`
}

// SalaryBenchmark provides statistical market context for a job based on its role category, country, and seniority.
type SalaryBenchmark struct {
	P25         *int   `json:"p25,omitempty"`
	Median      *int   `json:"median,omitempty"`
	P75         *int   `json:"p75,omitempty"`
	Currency    string `json:"currency,omitempty"`
	SampleCount int    `json:"sampleCount"`
	Verdict     string `json:"verdict,omitempty"` // "top_percentile" | "above_median" | "at_market" | "below_median"
}

// RequirementVerdict is one stated requirement and whether the résumé evidences
// it. Coverage is always decided deterministically from literal surface forms —
// never by asking a model whether a résumé "matches".
type RequirementVerdict struct {
	Label    string `json:"label"`
	Kind     string `json:"kind"`
	Required bool   `json:"required"`
	Covered  bool   `json:"covered"`
	// Basis explains how coverage was decided:
	//   literal     — an alias appeared verbatim in the résumé
	//   paraphrase  — an embedding pass judged it covered without a literal hit
	//   unevaluable — the requirement has no searchable surface form ("8+ years
	//                 of experience"), so it is neither a hit nor a real gap
	Basis string `json:"basis"`
	// Evidence is the matched surface form, when there was one.
	Evidence string `json:"evidence,omitempty"`
}

// JobEvent is a lifecycle event on a job posting.
type JobEvent struct {
	ID         int64          `json:"id"`
	JobID      string         `json:"jobId"`
	Kind       string         `json:"kind"`
	OccurredAt time.Time      `json:"occurredAt"`
	Payload    map[string]any `json:"payload,omitempty"`
}

// JobsPage is a paginated response for the browse endpoint.
type JobsPage struct {
	Jobs   []JobSummary `json:"jobs"`
	Total  int64        `json:"total"`
	Limit  int          `json:"limit"`
	Offset int          `json:"offset"`
	Facets *JobFacets   `json:"facets,omitempty"`
	// RoleCounts tallies the visible jobs per IT role category under every
	// filter but role, on every page.
	RoleCounts map[string]int `json:"roleCounts"`
}

// JobFilter holds filter parameters for the list endpoint.
type JobFilter struct {
	// SkipAggregates is for internal scans; Total becomes a next-page sentinel.
	SkipAggregates bool
	// CountOnly keeps the real Total but skips role counts and facets, for a
	// caller that shows only jobs and a total.
	CountOnly          bool
	SeenAfter          *time.Time
	SeenAfterID        string
	Q                  string
	Country            string
	Company            string
	Remote             string // '' = all, 'true' = remote, 'false' = on-site
	Status             string // '' = all, 'active', 'gone'
	Source             string
	Location           string
	Department         string
	WorkMode           string
	EmploymentType     string
	ContractTypes      []string
	PayUnit            string
	Seniority          string
	SalaryMin          int32
	SalaryMax          int32
	SalaryCurrency     string
	Sponsorship        string
	Benefits           []string
	Industry           string
	CompanySize        string
	ApplicationChannel string
	PostedWithinDays   int32
	PostedWithinHours  int32
	ExcludedCompanies  []string
	ExcludedSkills     []string
	// Roles keeps jobs in any of these IT role categories (nil = all).
	Roles             []string
	ChangedWithinDays int32
	GhostRisk         string // '' = all, 'fresh', 'aging', 'stale'
	Sort              string // 'fresh', 'ghost', 'company', 'posted', 'match', 'distance', 'relevance', 'salary'
	// ResumeID decorates every row with that résumé's stored match score and is
	// what MatchFloor filters and sort='match' orders on. '' = no résumé, which
	// leaves MatchScore nil on every row and disables both.
	ResumeID string
	// MatchFloor drops rows scoring below it against ResumeID (0 = no floor).
	// Meaningless without ResumeID: with no résumé nothing is scored, so any
	// floor above 0 would match nothing.
	MatchFloor int32
	// Skills keeps jobs carrying at least one of these canonical lexicon tokens
	// (nil = all). Must be normalizeSkillToken'd by the caller: the column
	// stores canonical forms ("golang" is stored as "go").
	Skills []string
	// Nearby origin + radius (km). RadiusKm <= 0 disables geo filter. When set with a
	// location string, ungeocoded rows may still match that city text. When set,
	// remote jobs are kept alongside on-site roles within the circle.
	Lat      float64
	Lng      float64
	RadiusKm float64
	// Remote roles stay included for the location's country / worldwide unless
	// explicitly disabled or filtered to hybrid / on-site.
	IncludeRemote   *bool
	locationCountry string
	// MutedBy is the signed-in viewer whose jobtrace_mutes hide jobs.
	// ViewerProfileID scopes owner-private extension-clipped jobs (often same viewer).
	MutedBy         string
	ViewerProfileID string
	Limit           int32
	Offset          int32

	priorityAlertSearchID string
	priorityAlertSources  []string
	prioritySeenBefore    time.Time
}

func (f JobFilter) effectivePostedWithinParam() int32 {
	if f.PostedWithinHours > 0 {
		return -f.PostedWithinHours
	}
	return f.PostedWithinDays
}

func (f JobFilter) effectiveIncludeRemote() bool {
	if f.Remote == "false" || f.WorkMode == "on_site" || f.WorkMode == "hybrid" {
		return false
	}
	if f.IncludeRemote != nil {
		return *f.IncludeRemote
	}
	return true
}

// includeRemoteFor is effectiveIncludeRemote once the location filter is
// resolved: remote roles ride along only when the location names a country to
// scope them to. A location whose country cannot be resolved (a bare
// "London") would otherwise pull in every remote job in the catalog.
func (f JobFilter) includeRemoteFor(locCountry string) bool {
	if !f.effectiveIncludeRemote() {
		return false
	}
	// A multi-country area ("EMEA") already matches its remote roles by name
	// and country; riding along would pull in every remote job worldwide.
	if locationNamesWorldRegion(f.Location) {
		return false
	}
	return locCountry != "" || locationNamesRemote(f.Location) || (f.RadiusKm <= 0 && strings.TrimSpace(f.Location) == "")
}

// remoteLocationWords are location entries that ask for remote work itself
// ("Remote", "Anywhere", "Remote, US") rather than a place.
var remoteLocationWords = map[string]bool{"remote": true, "anywhere": true, "worldwide": true}

func locationNamesRemote(location string) bool {
	for _, word := range strings.FieldsFunc(strings.ToLower(location), func(r rune) bool { return !unicode.IsLetter(r) }) {
		if remoteLocationWords[word] {
			return true
		}
	}
	return false
}

// Stats is the snapshot count response.
type Stats struct {
	NewToday     int `json:"newToday"`
	UpdatedToday int `json:"updatedToday"`
	ActiveTotal  int `json:"activeTotal"`
	HighGhost    int `json:"highGhost"`
}

// Application is a per-profile pipeline entry for a tracked job.
// JobTitle/JobCompany are snapshots taken at create; Job is the live join.
type Application struct {
	// previousStatus is the stage an update moved the application from, read
	// under the row lock; empty when the update did not touch the stage.
	previousStatus      string
	CaptureSource       string          `json:"captureSource,omitempty"`
	ForwardedEmail      json.RawMessage `json:"forwardedEmail,omitempty"`
	PipelineActivityAt  *time.Time      `json:"pipelineActivityAt,omitempty"`
	ID                  string          `json:"id"`
	JobID               string          `json:"jobId"`
	Status              string          `json:"status"`
	Notes               string          `json:"notes"`
	ResumeID            *string         `json:"resumeId"`
	ResumeVariantID     *string         `json:"resumeVariantId"`
	CoverLetterID       *string         `json:"coverLetterId"`
	KitReady            bool            `json:"kitReady"`
	ApplyMethod         string          `json:"applyMethod"`
	AnswersSnapshot     json.RawMessage `json:"answersSnapshot,omitempty"`
	SourceURL           string          `json:"sourceUrl,omitempty"`
	CanonicalURL        string          `json:"canonicalUrl,omitempty"`
	ATSProvider         string          `json:"atsProvider,omitempty"`
	ExternalJobID       string          `json:"externalJobId,omitempty"`
	CapturedLocation    string          `json:"capturedLocation,omitempty"`
	CapturedDescription string          `json:"capturedDescription,omitempty"`
	JobTitle            string          `json:"jobTitle"`
	JobCompany          string          `json:"jobCompany"`
	Job                 *JobSummary     `json:"job"`
	EmploymentType      string          `json:"employmentType,omitempty"`
	ContractType        string          `json:"contractType,omitempty"`
	WorkMode            string          `json:"workMode,omitempty"`
	CompMin             *int            `json:"compMin,omitempty"`
	CompMax             *int            `json:"compMax,omitempty"`
	CompCurrency        string          `json:"compCurrency,omitempty"`
	CompUnit            string          `json:"compUnit,omitempty"`
	Priority            string          `json:"priority,omitempty"`
	LeadSource          string          `json:"leadSource,omitempty"`
	Tags                []string        `json:"tags,omitempty"`
	NextFollowUpAt      *time.Time      `json:"nextFollowUpAt,omitempty"`
	NextAction          string          `json:"nextAction,omitempty"`
	SnoozedUntil        *time.Time      `json:"snoozedUntil,omitempty"`
	AppliedAt           *time.Time      `json:"appliedAt"`
	CreatedAt           time.Time       `json:"createdAt"`
	UpdatedAt           time.Time       `json:"updatedAt"`

	// CompanyWebsite, ApplyURL and PostedAt come from the capture, or from the
	// live job when the capture has none. Fit is nil when there is no résumé or
	// job description to compare.
	CompanyWebsite string          `json:"companyWebsite,omitempty"`
	ApplyURL       string          `json:"applyUrl,omitempty"`
	PostedAt       *time.Time      `json:"postedAt,omitempty"`
	Fit            *ApplicationFit `json:"fit,omitempty"`
	// SeenOn lists the other websites this job was found on; SourceURL is the first.
	SeenOn         []JobSighting `json:"seenOn,omitempty"`
	jobDescription string
}

// ApplicationUpdate is a partial PATCH; Set* flags distinguish "clear to
// null" from "leave untouched" for the nullable resume links and dates.
type ApplicationUpdate struct {
	Status            *string
	Notes             *string
	SetResume         bool
	ResumeID          *string
	SetResumeVariant  bool
	ResumeVariantID   *string
	ExpectedUpdatedAt *time.Time
	EmploymentType    *string
	ContractType      *string
	WorkMode          *string
	SetCompMin        bool
	CompMin           *int
	SetCompMax        bool
	CompMax           *int
	CompCurrency      *string
	CompUnit          *string
	Priority          *string
	LeadSource        *string
	SetTags           bool
	Tags              []string
	SetNextFollowUpAt bool
	NextFollowUpAt    *time.Time
	NextAction        *string
	SetSnoozedUntil   bool
	SnoozedUntil      *time.Time
}

// JobMatchData is the job text bundle the match scorer consumes.
type JobMatchData struct {
	ID          string
	Title       string
	Department  string
	Description string
	CompanyName string
}

// MatchResult is one job's score against a resume.
type MatchResult struct {
	Score      int `json:"score"`
	SkillScore int `json:"skillScore"`
	RoleScore  int `json:"roleScore"`
	// VectorScore is 0-100 cosine similarity from ANN résumé→job retrieval.
	// Omitted from JSON when zero so lexicon-only responses stay unchanged.
	VectorScore      int      `json:"vectorScore,omitempty"`
	LexiconScore     int      `json:"lexiconScore,omitempty"`
	ScorerVersion    string   `json:"scorerVersion,omitempty"`
	MatchedSkills    []string `json:"matchedSkills"`
	MatchedRoleTerms []string `json:"matchedRoleTerms"`
	MissingSkills    []string `json:"missingSkills"`
	ResumeOnlySkills []string `json:"resumeOnlySkills"`
	Verdict          string   `json:"verdict"`
	Summary          string   `json:"summary"`
	Confidence       string   `json:"confidence"`
	RequirementCount int      `json:"requirementCount"`
	Recommendations  []string `json:"recommendations"`
	WhyItFits        string   `json:"whyItFits,omitempty"`
	// RejectionPenalty is how far the candidate's rejection patterns lowered
	// Score, and RejectionMatches names the patterns this job matched.
	RejectionPenalty int      `json:"rejectionPenalty,omitempty"`
	RejectionMatches []string `json:"rejectionMatches,omitempty"`
	// Requirements is the per-requirement breakdown behind the score: which
	// stated requirements the résumé evidences and which it does not. Empty when
	// the posting carried no parseable requirements.
	Requirements []RequirementVerdict `json:"requirements,omitempty"`
	// SemanticallyCovered lists "missing" skills that an embedding pass judged to
	// be paraphrased in the résumé (present only when the semantic layer ran).
	SemanticallyCovered []string `json:"semanticallyCovered,omitempty"`
	// SemanticMatches maps JD requirements/skills to the strongest matching résumé bullet.
	SemanticMatches []SemanticBulletMatch `json:"semanticMatches,omitempty"`
	// SemanticSkipped explains why an requested embedding pass did not run
	// (entitlement, client, or embeddings error). Empty when unused or
	// when the semantic layer blended successfully.
	SemanticSkipped string `json:"semanticSkipped,omitempty"`
}

// SemanticBulletMatch pairs a JD requirement or skill with the résumé bullet or
// entry that best evidences it via vector similarity.
type SemanticBulletMatch struct {
	Requirement   string  `json:"requirement"`
	MatchedBullet string  `json:"matchedBullet"`
	Section       string  `json:"section,omitempty"`
	Similarity    float64 `json:"similarity"`
}

// fillEmptyLists turns nil lists into [] so a persisted score (which stores
// only some lists) has the same JSON shape as a freshly computed one.
func (m *MatchResult) fillEmptyLists() {
	for _, list := range []*[]string{&m.MatchedSkills, &m.MatchedRoleTerms, &m.MissingSkills, &m.ResumeOnlySkills, &m.Recommendations} {
		if *list == nil {
			*list = []string{}
		}
	}
}

// ResumeJobMatch is one catalog match for GET /api/jobs/matches.
type ResumeJobMatch struct {
	Job   JobSummary  `json:"job"`
	Match MatchResult `json:"match"`
}

// ResumeMatchesPage is the catalog-ranked match list for ResumeLab.
type ResumeMatchesPage struct {
	ResumeID string           `json:"resumeId"`
	Scoring  string           `json:"scoring"` // "ready" | "pending"
	Matches  []ResumeJobMatch `json:"matches"`
}

// ApplicantProfile is the per-profile autofill vault: contact, work
// authorization, EEO (voluntary), and links used to assemble application kits.
type ApplicantProfile struct {
	ProfileID         string          `json:"profileId"`
	FullName          string          `json:"fullName"`
	Email             string          `json:"email"`
	Phone             string          `json:"phone"`
	Location          string          `json:"location"`
	Address           string          `json:"address"`
	WorkAuthorized    *bool           `json:"workAuthorized"`
	NeedsSponsorship  *bool           `json:"needsSponsorship"`
	WillingToRelocate *bool           `json:"willingToRelocate"`
	SalaryExpectation string          `json:"salaryExpectation"`
	LinkedInURL       string          `json:"linkedinUrl"`
	GitHubURL         string          `json:"githubUrl"`
	PortfolioURL      string          `json:"portfolioUrl"`
	Gender            string          `json:"gender"`
	VeteranStatus     string          `json:"veteranStatus"`
	DisabilityStatus  string          `json:"disabilityStatus"`
	Extra             json.RawMessage `json:"extra,omitempty"`
	// Migration 405. Dates are YYYY-MM-DD or ""; nil numbers and booleans are
	// "not given". Self-identification fields are only ever the candidate's
	// own words or a "prefer not to say".
	EmploymentStatus    string   `json:"employmentStatus"`
	StartMode           string   `json:"startMode"`
	StartDate           string   `json:"startDate"`
	DateOfBirth         string   `json:"dateOfBirth"`
	AddressLine2        string   `json:"addressLine2"`
	City                string   `json:"city"`
	Region              string   `json:"region"`
	PostalCode          string   `json:"postalCode"`
	Country             string   `json:"country"`
	Nationality         string   `json:"nationality"`
	RaceEthnicity       string   `json:"raceEthnicity"`
	SexualOrientation   string   `json:"sexualOrientation"`
	Transgender         string   `json:"transgender"`
	AuthorizedCountries []string `json:"authorizedCountries"`
	SecurityClearance   string   `json:"securityClearance"`
	DriversLicense      *bool    `json:"driversLicense"`
	CompCurrency        string   `json:"compCurrency"`
	CurrentSalary       *int     `json:"currentSalary"`
	ExpectedBonus       *int     `json:"expectedBonus"`
	WantsEquity         *bool    `json:"wantsEquity"`
	GPA                 *float64 `json:"gpa"`
	GPAScale            *float64 `json:"gpaScale"`
	// Vault fields stored as keys of Extra (vaultExtraKeys).
	FirstName      string                 `json:"firstName"`
	LastName       string                 `json:"lastName"`
	PreferredName  string                 `json:"preferredName"`
	NoticePeriod   string                 `json:"noticePeriod"`
	Languages      []ProfileLanguage      `json:"languages"`
	Certifications []ProfileCertification `json:"certifications"`
	// HasPhoto is read-only: the photo itself has its own endpoint.
	HasPhoto            bool      `json:"hasPhoto"`
	ApplyInboxLocalPart string    `json:"applyInboxLocalPart,omitempty"`
	ApplyInboxAddress   string    `json:"applyInboxAddress,omitempty"`
	ApplyInboxEnabled   bool      `json:"applyInboxEnabled"`
	CreatedAt           time.Time `json:"createdAt"`
	UpdatedAt           time.Time `json:"updatedAt"`
}

// EmailThread is one apply-mail conversation.
type EmailThread = applymail.EmailThread

// EmailMessage is one inbound or outbound message in a thread.
type EmailMessage = applymail.EmailMessage

// InterviewEvent is a candidate-visible interview from apply mail or a
// first-party employer submission.
type InterviewEvent = applymail.InterviewEvent

// InterviewEventInput is the classifier output plus the owning mail context.
type InterviewEventInput = applymail.InterviewEventInput

// Answer is a reusable answer to a common screening question.
type Answer struct {
	ID        string    `json:"id"`
	Category  string    `json:"category"`
	Question  string    `json:"question"`
	Answer    string    `json:"answer"`
	IsDefault bool      `json:"isDefault"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type AnswersPage struct {
	Answers []Answer            `json:"answers"`
	Totals  map[string]int      `json:"totals"`
	Stats   *AnswerLibraryStats `json:"stats,omitempty"`
}

type AnswerLibraryStats struct {
	CoveredCategories int `json:"coveredCategories"`
	DefaultCount      int `json:"defaultCount"`
}

// CoverLetter is a generated or hand-written letter, optionally tied to a job.
type CoverLetter struct {
	ID         string    `json:"id"`
	JobID      *string   `json:"jobId,omitempty"`
	Title      string    `json:"title"`
	JobTitle   string    `json:"jobTitle,omitempty"`
	JobCompany string    `json:"jobCompany,omitempty"`
	Body       string    `json:"body"`
	Tone       string    `json:"tone"`
	Source     string    `json:"source"`
	Model      string    `json:"model,omitempty"`
	CreatedAt  time.Time `json:"createdAt"`
	UpdatedAt  time.Time `json:"updatedAt"`
}

// ApplyPreferences drives the Quick Review deck and the autopilot worker.
type ApplyPreferences struct {
	Titles            []string `json:"titles"`
	Locations         []string `json:"locations"`
	RemotePref        string   `json:"remotePref"`
	MatchFloor        int      `json:"matchFloor"`
	DailyCap          int      `json:"dailyCap"`
	Sources           []string `json:"sources"`
	ExcludedCompanies []string `json:"excludedCompanies"`
	AutopilotEnabled  bool     `json:"autopilotEnabled"`
	// Migration 405. Each filter passes a job that does not state the fact.
	ExperienceLevels []string       `json:"experienceLevels"`
	JobTypes         []string       `json:"jobTypes"`
	ContractTypes    []string       `json:"contractTypes"`
	Industries       []string       `json:"industries"`
	LocationPrefs    []LocationPref `json:"locationPrefs"`
	RadiusKm         *int           `json:"radiusKm"`
	MinSalary        *int           `json:"minSalary"`
	MinHourlyRate    *int           `json:"minHourlyRate"`
	SalaryCurrency   string         `json:"salaryCurrency"`
	WeeklyGoal       int            `json:"weeklyGoal"`
	UpdatedAt        time.Time      `json:"updatedAt"`
}

// LocationPref is one place the candidate wants to work and the work modes
// wanted there (remote, hybrid, on_site; none means any). Lat/Lng come from
// the geo search when the place was picked from it; RadiusKm reaches out from
// them.
type LocationPref struct {
	Name  string   `json:"name"`
	Modes []string `json:"modes"`
	Lat   *float64 `json:"lat,omitempty"`
	Lng   *float64 `json:"lng,omitempty"`
}

// ReviewCard is one job-hunt review-deck entry: the job, its match, and an
// LLM (or deterministic) "why this might be a good fit" narrative.
type ReviewCard struct {
	Job   JobSummary  `json:"job"`
	Match MatchResult `json:"match"`
	// Rank exposes the blended ordering signal so the UI can explain why a card
	// sits where it does ("ranked up: posted 2 hours ago").
	Rank ReviewRank `json:"rank"`
}

// ReviewRank is the freshness-weighted review ordering, decomposed. Score stays
// dominant; freshness breaks ties within a band and ghost risk demotes stale
// postings.
type ReviewRank struct {
	Score        float64 `json:"score"`        // fit + freshness - ghost
	Fit          int     `json:"fit"`          // 0..100 match score (dominant)
	Freshness    float64 `json:"freshness"`    // 0..15, decays to 0 over 14 days
	GhostPenalty float64 `json:"ghostPenalty"` // 0..20
}

// Notification is one inbox entry.
type Notification struct {
	ID            int64      `json:"id"`
	Kind          string     `json:"kind"`
	Title         string     `json:"title"`
	Body          string     `json:"body"`
	JobID         *string    `json:"jobId,omitempty"`
	ApplicationID *string    `json:"applicationId,omitempty"`
	ReadAt        *time.Time `json:"readAt,omitempty"`
	CreatedAt     time.Time  `json:"createdAt"`
}

type NotificationsPage struct {
	Notifications []Notification `json:"notifications"`
	Unread        int            `json:"unread"`
	UnreadUpdates int            `json:"unreadUpdates"`
	HasMore       bool           `json:"hasMore"`
	Limit         int            `json:"limit"`
	Offset        int            `json:"offset"`
}

type NotificationFilter struct {
	Limit       int
	Offset      int
	Search      string
	UpdatesOnly bool
}

// CreditLedgerEntry is one append-only credit balance adjustment.
type CreditLedgerEntry struct {
	ID        int64     `json:"id"`
	Delta     int       `json:"delta"`
	Reason    string    `json:"reason"`
	RefID     string    `json:"refId,omitempty"`
	CreatedAt time.Time `json:"createdAt"`
}
