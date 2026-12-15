package jobs

import "time"

const (
	maxIntelSkills      = 40
	maxIntelTitles      = 10
	maxIntelSkillLength = 64
	maxIntelTitleLength = 120
	intelSampleJobs     = 5
	intelTopCompanies   = 3
	intelCoSkills       = 8
	intelTitleTopSkills = 10
)

// EntityIntelFilter scopes an intel lookup to a country (” = worldwide) and a
// disclosure currency. Currencies are never mixed or converted.
type EntityIntelFilter struct {
	Country  string
	Currency string
}

// IntelCompany is one hiring company for an entity, ranked by open-role count.
type IntelCompany struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Slug     string `json:"slug"`
	LogoURL  string `json:"logoUrl,omitempty"`
	JobCount int    `json:"jobCount"`
}

// IntelCoSkill is a skill that co-occurs with the queried entity, with the
// number of active postings it appears in.
type IntelCoSkill struct {
	Skill string `json:"skill"`
	Count int    `json:"count"`
}

// IntelCompRange is the disclosed-compensation band for an entity. It is only
// present when the same minimum-sample and minimum-company gates as salary
// insights are met.
type IntelCompRange struct {
	Currency     string `json:"currency"`
	P25          *int   `json:"p25"`
	Median       *int   `json:"median"`
	P75          *int   `json:"p75"`
	SampleSize   int    `json:"sampleSize"`
	CompanyCount int    `json:"companyCount"`
	Confidence   string `json:"confidence"`
}

// IntelSampleJob is one recent active posting matching the entity.
type IntelSampleJob struct {
	ID             string     `json:"id"`
	Title          string     `json:"title"`
	CompanyName    string     `json:"companyName"`
	CompanySlug    string     `json:"companySlug"`
	CompanyLogoURL string     `json:"companyLogoUrl,omitempty"`
	Location       string     `json:"location"`
	Remote         bool       `json:"remote"`
	SalaryMin      *int       `json:"salaryMin,omitempty"`
	SalaryMax      *int       `json:"salaryMax,omitempty"`
	SalaryCurrency string     `json:"salaryCurrency,omitempty"`
	PostedAt       *time.Time `json:"postedAt,omitempty"`
}

// SkillIntel is the market picture for one canonical skill token.
type SkillIntel struct {
	Skill        string           `json:"skill"`
	InLexicon    bool             `json:"inLexicon"`
	ActiveJobs   int              `json:"activeJobs"`
	NewJobs30d   int              `json:"newJobs30d"`
	CompanyCount int              `json:"companyCount"`
	TopCompanies []IntelCompany   `json:"topCompanies"`
	CoSkills     []IntelCoSkill   `json:"coSkills"`
	Comp         *IntelCompRange  `json:"comp"`
	SampleJobs   []IntelSampleJob `json:"sampleJobs"`
}

// TitleIntel is the market picture for one normalized title query.
type TitleIntel struct {
	Title        string           `json:"title"`
	Role         string           `json:"role"`
	RoleSource   string           `json:"roleSource"`
	ActiveJobs   int              `json:"activeJobs"`
	NewJobs30d   int              `json:"newJobs30d"`
	CompanyCount int              `json:"companyCount"`
	Comp         *IntelCompRange  `json:"comp"`
	TopSkills    []IntelCoSkill   `json:"topSkills"`
	SampleJobs   []IntelSampleJob `json:"sampleJobs"`
}

// SkillIntelResponse is the GET /api/jobs/skill-intel envelope.
type SkillIntelResponse struct {
	GeneratedAt time.Time  `json:"generatedAt"`
	Country     string     `json:"country"`
	Currency    string     `json:"currency"`
	Intel       SkillIntel `json:"intel"`
}

// TitleIntelResponse is the GET /api/jobs/title-intel envelope.
type TitleIntelResponse struct {
	GeneratedAt time.Time  `json:"generatedAt"`
	Country     string     `json:"country"`
	Currency    string     `json:"currency"`
	Intel       TitleIntel `json:"intel"`
}

// ResumeIntelRequest is the POST /api/jobs/resume-intel body.
type ResumeIntelRequest struct {
	Skills   []string `json:"skills"`
	Titles   []string `json:"titles"`
	Country  string   `json:"country"`
	Currency string   `json:"currency"`
}

// ResumeIntelResponse maps the raw (trimmed) request strings to their intel.
type ResumeIntelResponse struct {
	GeneratedAt time.Time             `json:"generatedAt"`
	Country     string                `json:"country"`
	Currency    string                `json:"currency"`
	Skills      map[string]SkillIntel `json:"skills"`
	Titles      map[string]TitleIntel `json:"titles"`
}

// newSkillIntel builds a zero-valued entry with non-nil slices, so a skill with
// no catalog presence still serializes as counts of 0 and [] rather than null.
func newSkillIntel(token string) SkillIntel {
	return SkillIntel{
		Skill:        token,
		TopCompanies: []IntelCompany{},
		CoSkills:     []IntelCoSkill{},
		SampleJobs:   []IntelSampleJob{},
	}
}

// newTitleIntel mirrors newSkillIntel for title queries.
func newTitleIntel(title string) TitleIntel {
	return TitleIntel{
		Title:      title,
		TopSkills:  []IntelCoSkill{},
		SampleJobs: []IntelSampleJob{},
	}
}
