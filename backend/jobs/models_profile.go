package jobs

import (
	"encoding/json"
	"time"

	"github.com/LinearBits/linear-job/internal/applymail"
)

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
