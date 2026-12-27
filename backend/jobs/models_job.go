// Package jobs models DTOs for the job freshness tracker.
package jobs

import (
	"encoding/json"
	"strings"
	"time"
	"unicode"

	"github.com/LinearBits/linear-job/eligibility"
)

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
	// MatchScore/MatchVerdict carry the stored score against the selected résumé.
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
