// Package roles classifies a job title into a coarse IT discipline.
//
// It mirrors the board's role taxonomy (web/apps/jobs/shell/jobs/data/roleTaxonomy.ts,
// the "eng" facets) and widens it to the rest of IT: QA, IT support and operations,
// networking, database administration and technology leadership. The
// classifier is title-driven and conservative: a title only counts as IT when
// it says so, the physical engineering disciplines never do, and the
// department may refine an engineering title but never promote a
// non-engineering one.
package roles

import (
	"regexp"
	"strings"
)

// Category is a coarse role discipline. Every category but Other is IT.
type Category string

const (
	Other      Category = "other"
	Architect  Category = "architect"
	AI         Category = "ai"
	Security   Category = "security"
	Data       Category = "data"
	DevOps     Category = "devops"
	Mobile     Category = "mobile"
	Fullstack  Category = "fullstack"
	Frontend   Category = "frontend"
	Backend    Category = "backend"
	QA         Category = "qa"
	ITOps      Category = "it_ops"
	Leadership Category = "leadership"
	Software   Category = "software"
)

// ITCategories lists every IT category in the order the board shows them.
var ITCategories = []Category{
	Software, Frontend, Backend, Fullstack, Mobile, Data, AI,
	DevOps, Security, QA, ITOps, Architect, Leadership,
}

// Parse reads a category name. Only IT categories parse; "other" and unknown
// names do not.
func Parse(value string) (Category, bool) {
	value = strings.ToLower(strings.TrimSpace(value))
	for _, category := range ITCategories {
		if string(category) == value {
			return category, true
		}
	}
	return "", false
}

// The rules run against the lower-cased title, most specific first.
var (
	architect = regexp.MustCompile(`\barchitect(?:ure|s)?\b`)
	// techArchitect is the qualifier that makes an architect title a technology
	// one: a bare "Architect" or a "Landscape Architect" designs buildings.
	techArchitect = regexp.MustCompile(`(?:\b(?:software|solutions?|cloud|enterprise|data|security|systems?|technical|technolog\w*|` +
		`application|applications|platform|network|infrastructure|integrations?|salesforce|aws|azure|gcp|it|devops|ml|ai|` +
		`frontend|front[- ]end|backend|back[- ]end|java|api|database|mobile|web|digital|microservices|kubernetes|` +
		`identity|servicenow|sap|erp|crm|machine learning|big data|analytics|iot|blockchain|storage)\b|(?:^|[\s/,(-])\.net\b)`)
	// techDepartment lets the department vouch for an otherwise unqualified
	// architect title ("Sr Architect" in Engineering).
	techDepartment = regexp.MustCompile(`\b(?:engineering|software|technology|it|information technology|data|security|` +
		`platform|infrastructure|r&d|research (?:and|&) development|product development)\b`)
	// hardwareArchitect names the chip, building and vehicle architects; a
	// software qualifier ("Cloud Architect") keeps a title in IT regardless.
	hardwareArchitect = regexp.MustCompile(`\b(?:hardware|mechanical|electrical|civil|structural|building|landscape|naval|` +
		`marine|aerospace|avionics|rf|asic|chip|silicon)\b`)
	softwareArchitect = regexp.MustCompile(`\b(?:software|cloud|data|security|application|applications|salesforce|aws|azure|` +
		`gcp|devops|ml|ai|machine learning|web|mobile|frontend|backend|api|database|kubernetes|enterprise|solutions?)\b`)

	leadership = regexp.MustCompile(`\b(?:cto|chief (?:technology|information|information security|technical) officer|ciso|` +
		`(?:vp|svp|evp|vice president),? (?:of )?(?:engineering|technology|software|infrastructure|it)|` +
		`head of (?:engineering|technology|software|infrastructure|platform|data engineering|security|it)|` +
		`director,? (?:of )?(?:engineering|software|technology|infrastructure|platform|it)|` +
		`(?:engineering|software development|it) (?:manager|director|lead)|technical director)\b`)

	itOps = regexp.MustCompile(`\b(?:it (?:support|specialist|technician|administrator|analyst|operations|engineer)|` +
		`help ?desk|service desk|desktop support|technical support|tech support|` +
		`systems? administrator|sysadmin|network (?:engineer|administrator|admin|architect|technician|analyst|operations)|` +
		`noc (?:engineer|technician|analyst)|database (?:administrator|engineer|reliability engineer)|dba)\b`)

	// nonSoftwareRole names roles outside software engineering whose title should
	// never be claimed by AI/data/engineer rules (e.g. "AI Product Manager",
	// "Sales Engineer", "Technical Recruiter").
	nonSoftwareRole = regexp.MustCompile(`\b(?:sales|solutions?|pre-?sales|support|customer|field|partner|implementation|deployment|onboarding)\s+engineer(?:s|ing)?\b|` +
		`\bdeveloper\s+(?:advocat|relations|marketing)|\bdev\s?rel\b|` +
		`\brecruiter\w*\b|\btalent\s+(?:acquisition|partner|specialist|coordinator|manager|director|lead|sourcer)\b|\bsourcer\b|` +
		`\boffice manager\b|\bexecutive assistant\b|\baccount\s+(?:executive|manager|director)\b|` +
		`\b[bs]dr\b|\b(?:product|program|project)\s+manager\b|\bproduct owner\b|\bscrum master\b|` +
		`\bgrowth marketer\b|\bmarketer\b|\bcopywriter\b|\bcontent\s+(?:strategist|writer|marketer|designer)\b|` +
		`\b(?:product|ux|ui/ux|graphic|brand|visual|motion|content)\s+design\w*\b|` +
		`\b(?:marketing|human resources|hr|people\s+(?:ops|operations)|seo|social media|business development)\s+(?:manager|director|lead|coordinator|specialist|associate|partner|analyst|generalist|representative|strategist)\b|` +
		`\bpeople\s+partner\b`)

	// nonSoftwareDomain names business/people domains that disqualify vague words
	// ("Software", "Engineering") unless an explicit software/tech engineering
	// title ("Software Engineer", "Backend Engineer", "AI Engineer") is present.
	nonSoftwareDomain = regexp.MustCompile(`\brecruit|\btalent\b|\bhuman resources\b|` +
		`\bpeople\s+(?:ops|operations|partner)\b|\bbusiness development\b|` +
		`\bmarketing\b|\bseo\b|\bsocial media\b`)

	explicitSoftwareRole = regexp.MustCompile(`\b(?:software|systems?|product|platform|web|cloud|application|research|distributed systems?)\s+(?:engineer\w*|developer\w*)\b|` +
		`\b(?:engineer|developer|swe|sdet?|programmer|coder|tech lead|technical lead)\b`)

	// licensedProfession names clinical, legal and finance professions. Listings
	// such as "Physician: Paid AI Evaluation Task" or "Dietitian, AI Evaluation"
	// hire those experts to grade AI output; they are not tech roles, even though
	// "AI" appears in the title. Only a title that also reads as such a grading
	// gig (expertGradingGig) is dropped, so health- and legal-tech roles like
	// "Data Scientist, Therapist Matching" stay; an engineer title always wins.
	licensedProfession = regexp.MustCompile(`\b(?:physicians?|doctors?|nurses?|nurse practitioners?|dietitians?|nutritionists?|` +
		`nutrition experts?|pharmacists?|dentists?|veterinarians?|therapists?|psychologists?|psychiatrists?|` +
		`accountants?|accounting experts?|bookkeepers?|lawyers?|attorneys?|paralegals?)\b`)

	expertGradingGig = regexp.MustCompile(`\b(?:evaluation|evaluator|evaluating|training|trainer|annotat\w*|raters?|rating|grading|graders?|label(?:l)?ing|labell?ers?|tasks?)\b`)

	ai = regexp.MustCompile(`\b(?:a\.?i\.?|artificial intelligence|machine learning|ml|mlops|deep learning|nlp|computer vision|` +
		`llms?|generative|gen\s?ai|data scientist|research scientist|applied scientist|research engineer)\b`)

	security = regexp.MustCompile(`\b(?:security|appsec|infosec|application security|product security|cryptograph|penetration|` +
		`pen[- ]test|red team|offensive security|iam)\b`)
	// physicalSecurity names guarding and loss-prevention work; cyberQualifier
	// is what keeps an "Information Security Officer" in IT.
	physicalSecurity = regexp.MustCompile(`\b(?:guard|officer|patrol|supervisor|screener|dispatcher|armed|unarmed|` +
		`loss prevention|physical security|campus|event|concierge|gatehouse|site security|transit|aviation security|` +
		`security (?:associate|agent|specialist|coordinator|manager|director|lead|team member|staff))\b`)
	cyberQualifier = regexp.MustCompile(`\b(?:information|cyber\w*|it|application|cloud|data|network|product|appsec|infosec|` +
		`devsecops|soc|software|platform|identity|iam|threat|vulnerability|detection|incident response|penetration|` +
		`offensive|cryptograph\w*|engineer\w*|analyst|architect|developer|grc|compliance analyst)\b`)

	data = regexp.MustCompile(`\b(?:data engineer|data engineering|data platform|data infrastructure|analytics engineer|etl|` +
		`data pipeline|big data|data warehouse|bi engineer)\b`)

	devOps = regexp.MustCompile(`\b(?:devops|dev[- ]?ops|sre|site reliability|reliability engineer|platform engineer|` +
		`platform engineering|infrastructure|infra engineer|cloud engineer|cloud infrastructure|systems engineer|kubernetes|` +
		`observability|build (?:and release|&|engineer)|release engineer)\b`)
	// devOpsUnambiguous are the DevOps terms no physical discipline uses;
	// "systems engineer", "infrastructure" and "reliability engineer" are also
	// aerospace, civil and plant titles, so a physical domain overrides them.
	devOpsUnambiguous = regexp.MustCompile(`\b(?:devops|dev[- ]?ops|sre|site reliability|platform engineer|platform engineering|` +
		`cloud engineer|cloud infrastructure|kubernetes|observability|it infrastructure|software infrastructure)\b`)
	physicalDomain = regexp.MustCompile(`\b(?:aerospace|aircraft|avionics|spacecraft|satellite|space|propulsion|missile|weapons?|` +
		`defen[cs]e|radar|launch|flight|vehicle|automotive|rail|railway|transit|civil|structural|water|wastewater|stormwater|` +
		`transportation|highway|bridge|road|utility|utilities|energy|power|electrical|mechanical|hvac|mep|building|` +
		`construction|nuclear|marine|naval|ship|submarine|manufacturing|plant|process|chemical|biomedical|medical device|` +
		`hardware|rf|optical|optics|thermal|hydraulic|pipeline|oil|gas|substation|grid|telecom tower|facility|facilities)\b`)

	mobile         = regexp.MustCompile(`\b(?:mobile|ios|android|react native|flutter)\b`)
	mobilePlatform = regexp.MustCompile(`\b(?:ios|android|react native|flutter)\b`)
	// softwareNoun is what a bare "mobile" title needs to be a mobile-software
	// role: a "Mobile Crane Operator" or "Mobile Phlebotomist" has none.
	softwareNoun   = regexp.MustCompile(`\b(?:engineer\w*|developer|programmer|software|apps?|application|sdet|tester|qa|architect)\b`)
	mobileLanguage = regexp.MustCompile(`\b(?:swift|kotlin)\b`)
	fullstack      = regexp.MustCompile(`\bfull[\s-]?stack\b`)
	frontend       = regexp.MustCompile(`\b(?:front[\s-]?end|frontend|ui engineer|web engineer|web developer|javascript engineer|` +
		`typescript engineer|react engineer|angular|vue)\b`)
	backend = regexp.MustCompile(`\b(?:back[\s-]?end|backend|server[\s-]?side|server engineer|api engineer|distributed systems|` +
		`golang engineer)\b`)

	qa = regexp.MustCompile(`\b(?:qa|quality assurance|sdet|software tester|test (?:engineer|automation|analyst|lead|architect)|` +
		`automation (?:engineer|tester)|quality engineer)\b`)
	// qaNonSoftware names the food, plant and lab quality disciplines; a
	// softwareQualifier keeps a title such as "QA Automation Engineer" in IT.
	qaNonSoftware = regexp.MustCompile(`\b(?:food|safety|haccp|sqf|usda|fda|kitchen|restaurant|bakery|meat|poultry|dairy|` +
		`beverage|plant|production|manufacturing|warehouse|inspector|inspection|lab|laboratory|clinical|pharma\w*|gmp|` +
		`medical device|construction|welding|technician|line|packaging|supplier|mechanical|chemical|automotive|aerospace|` +
		`textile|apparel|cannabis|cosmetics?|hardware|rf|electrical|battery|semiconductor|pcb|nurse|nursing|healthcare|` +
		`hospital|call center|claims|mortgage|loan)\b`)
	softwareQualifier = regexp.MustCompile(`\b(?:software|sdet|automation|web|mobile|apps?|api|game|games|digital|it|data|` +
		`cloud|saas|platform|selenium|cypress|playwright|ui)\b`)

	// physicalEngineering names the engineering disciplines that are not IT, so
	// the generic "engineer" fallback cannot sweep them in.
	physicalEngineering = regexp.MustCompile(`\b(?:mechanical|civil|electrical|electronics?|chemical|structural|manufacturing|process|` +
		`industrial|environmental|biomedical|aerospace|petroleum|mining|hvac|maintenance|field service|geotechnical|nuclear|` +
		`construction|plumbing|automotive|materials|packaging|facilities|traffic|transportation|water|wastewater|power|controls|` +
		`instrumentation|validation|piping|marine|agricultural|hardware|rf|analog|mep|project|site)\s+(?:design\s+)?engineer`)

	softwareGeneric = regexp.MustCompile(`\b(?:software|engineer|engineering|developer|swe|sdet?|programmer|coder|technical lead|` +
		`tech lead|staff engineer|principal engineer)\b`)
)

// departmentDisciplines refine a generic engineering title from its department.
var departmentDisciplines = []struct {
	re       *regexp.Regexp
	category Category
}{
	{ai, AI}, {security, Security}, {data, Data}, {devOps, DevOps},
	{mobile, Mobile}, {frontend, Frontend}, {backend, Backend},
}

func normalize(value string) string {
	return strings.Join(strings.Fields(strings.ToLower(value)), " ")
}

// Classify reads a job title (with an optional department hint) as a role
// category. The title is authoritative.
func Classify(title, department string) Category {
	t := normalize(title)
	if t == "" {
		return Other
	}
	switch {
	case architect.MatchString(t) && isTechArchitect(t, normalize(department)):
		return Architect
	case leadership.MatchString(t):
		return Leadership
	case itOps.MatchString(t):
		return ITOps
	case nonSoftwareRole.MatchString(t):
		return Other
	case (strings.Contains(t, "recruiting") || strings.Contains(t, "recruitment")) && !explicitSoftwareRole.MatchString(t):
		return Other
	case licensedProfession.MatchString(t) && expertGradingGig.MatchString(t) && !explicitSoftwareRole.MatchString(t):
		return Other
	case ai.MatchString(t):
		return AI
	case security.MatchString(t):
		if physicalSecurity.MatchString(t) && !cyberQualifier.MatchString(t) {
			return Other
		}
		return Security
	case data.MatchString(t):
		return Data
	case devOps.MatchString(t):
		if !devOpsUnambiguous.MatchString(t) && physicalDomain.MatchString(t) {
			return Other
		}
		return DevOps
	case mobile.MatchString(t):
		if !mobilePlatform.MatchString(t) && !softwareNoun.MatchString(t) {
			return Other
		}
		return Mobile
	case fullstack.MatchString(t):
		return Fullstack
	case frontend.MatchString(t):
		return Frontend
	case backend.MatchString(t):
		return Backend
	case qa.MatchString(t):
		if qaNonSoftware.MatchString(t) && !softwareQualifier.MatchString(t) {
			return Other
		}
		return QA
	case mobileLanguage.MatchString(t):
		return Mobile
	case physicalEngineering.MatchString(t):
		return Other
	case nonSoftwareDomain.MatchString(t) && !explicitSoftwareRole.MatchString(t):
		return Other
	case softwareGeneric.MatchString(t):
		if d := normalize(department); d != "" {
			for _, rule := range departmentDisciplines {
				if rule.re.MatchString(d) {
					return rule.category
				}
			}
		}
		return Software
	}
	return Other
}

// isTechArchitect reports whether an architect title is a technology one: a
// tech qualifier in the title or a tech department, and not a hardware or
// building discipline unless the title also names software.
func isTechArchitect(title, department string) bool {
	if !techArchitect.MatchString(title) && !techDepartment.MatchString(department) {
		return false
	}
	return !hardwareArchitect.MatchString(title) || softwareArchitect.MatchString(title)
}

// IsIT reports whether the title is an IT or software role.
func IsIT(title, department string) bool {
	return Classify(title, department) != Other
}
