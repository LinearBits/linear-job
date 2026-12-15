// Package policyrules is the one table of posting policy and credibility
// rules: visa sponsorship, security clearance and citizenship requirements
// (US, UK, Australia and Canada), the posting-health heuristics and the
// recruitment-scam signals. Ingest and the API apply it in Go; `go generate`
// writes the same table to rules.json for Job Companion's extract.js.
//
// Every pattern is matched case-insensitively and must compile unchanged as
// RE2 and as an ECMAScript RegExp with the "i" flag: no lookbehind, no named
// groups, no \p classes and no inline flags.
package policyrules

//go:generate go run ./gen rules.json

// Version changes whenever a rule, weight or the JSON shape changes.
const Version = 2

// Rule is one pattern in a policy category.
type Rule struct {
	ID string `json:"id"`
	// Region is the market whose postings use the wording: us, uk, au, ca, or
	// any for wording common to all of them.
	Region  string `json:"region"`
	Pattern string `json:"pattern"`
}

// Negation cancels a match when the words just before it ("no", "does not
// require an active") or just after it ("not required", ": optional") say it
// does not hold. Before is tested against at most NegationWindow characters
// ending at the match, After against as many starting right after it; each
// window stops at the nearest NegationStops character, so a negation in
// another sentence or line never reaches the match. An empty pattern never
// negates.
type Negation struct {
	Before string `json:"before"`
	After  string `json:"after"`
}

// NegationWindow bounds the text a Negation pattern reads.
const NegationWindow = 80

// NegationStops end a negation window: a line break or sentence punctuation.
const NegationStops = "\n.;!?"

// HealthRule is one posting-health heuristic, ported from Job Companion's
// postingHealth. Scope names the text it reads: "description", "company"
// (company name and description) or "head" (the first 600 characters of the
// description). Full marks rules that only apply when the description is the
// whole posting, not a feed's summary.
type HealthRule struct {
	Code     string `json:"code"`
	Severity string `json:"severity"`
	Weight   int    `json:"weight"`
	Label    string `json:"label"`
	Scope    string `json:"scope"`
	Pattern  string `json:"pattern,omitempty"`
	Full     bool   `json:"fullTextOnly,omitempty"`
	// ThinBelowWords also raises the flag when a full description has fewer
	// words than this.
	ThinBelowWords int `json:"thinBelowWords,omitempty"`
}

// ScamRule is one recruitment-scam signal, following the FTC and FBI
// guidance Job Companion cites. It is tested sentence by sentence, skipping
// sentences that warn about scams, and ignoring a sentence Unless matches.
type ScamRule struct {
	Code    string `json:"code"`
	Weight  int    `json:"weight"`
	Label   string `json:"label"`
	Advice  string `json:"advice"`
	Pattern string `json:"pattern"`
	Unless  string `json:"unless,omitempty"`
}

// Sponsorship requirement categories, in precedence order: a "no" signal
// beats a clearance or citizenship requirement, which beats a "yes".
var (
	SponsorshipNo = []Rule{
		{"no_sponsorship", "any", `\bno\s+(?:visa\s+|h-?1b\s+|work\s+permit\s+|employer\s+)?sponsorship\b`},
		{"cannot_sponsor", "any", `\b(?:cannot|can\s*not|can['’]t|unable\s+to|will\s+not|won['’]t|do\s+not|does\s+not|(?:are|is)\s+not\s+able\s+to)\s+(?:currently\s+)?(?:provide\s+|offer\s+|support\s+)?(?:visa\s+|h-?1b\s+|opt\s+|work\s+permit\s+|skilled\s+worker\s+|tier\s*2\s+|employer\s+)?sponsor(?:ship|ing)?\b`},
		{"without_sponsorship", "any", `\bwithout\s+(?:the\s+need\s+for\s+|requiring\s+|current\s+or\s+future\s+|any\s+)?(?:visa\s+|employer\s+|company\s+)?sponsorship\b`},
		{"not_require_sponsorship", "any", `\bnot\s+(?:[a-z,]+\s+){0,6}?(?:require|need)\s+(?:visa\s+|employer\s+|immigration\s+|work\s+)?sponsorship\b`},
		{"not_eligible_for_sponsorship", "any", `\bnot\s+eligible\s+for\s+(?:visa\s+)?sponsorship\b`},
		{"sponsorship_unavailable", "any", `\b(?:visa\s+)?sponsorship\s+(?:is\s+)?(?:not\s+(?:available|offered|provided|possible)|unavailable)\b`},
		{"existing_right_to_work_uk", "uk", `\b(?:already\s+(?:have|hold)|existing|current|full)\s+(?:the\s+|an?\s+)?(?:full\s+|unrestricted\s+)?right\s+to\s+work\s+in\s+the\s+(?:uk|united\s+kingdom)\b`},
		{"full_working_rights_au", "au", `\b(?:full|unrestricted|permanent)\s+(?:australian\s+|nz\s+|new\s+zealand\s+)?(?:working|work)\s+rights\b`},
		{"not_able_to_sponsor", "any", `(?:\bnot|n['’]t|\bnever)\s+(?:\w+\s+){0,3}?(?:able|willing|happy|in\s+a\s+position)\s+to\s+(?:\w+\s+){0,2}?sponsor`},
		{"no_lmia_ca", "ca", `\b(?:no|cannot\s+(?:provide|support)|unable\s+to\s+(?:provide|support)|not\s+able\s+to\s+(?:provide|support))\s+(?:an?\s+)?lmia\b`},
	}
	SponsorshipYes = []Rule{
		{"visa_sponsorship_available", "any", `\bvisa\s+sponsorship\s+(?:is\s+)?(?:available|offered|provided|possible)\b`},
		{"sponsorship_available", "any", `\bsponsorship\s+(?:is\s+)?(?:available|offered|provided)\b`},
		{"will_sponsor", "any", `\b(?:will|can|able\s+to|happy\s+to|willing\s+to)\s+sponsor\b`},
		{"offer_sponsorship", "any", `\b(?:offer|offers|provide|provides)\s+(?:visa\s+|h-?1b\s+|o-?1\s+)?sponsorship\b`},
		{"h1b_sponsorship", "us", `\b(?:h-?1b|o-?1)\s+(?:visa\s+)?(?:sponsorship|transfers?)\s+(?:is\s+|are\s+)?(?:available|offered|provided|welcome|supported)\b`},
		{"skilled_worker_visa_uk", "uk", `\b(?:offer|provide|sponsor)\s+(?:a\s+)?(?:skilled\s+worker|tier\s*2)\s+(?:visas?|sponsorship)\b`},
		{"subclass_482_au", "au", `\b(?:482|tss|subclass\s+482|186|employer\s+nomination)\s+(?:visa\s+)?sponsorship\s+(?:is\s+)?(?:available|offered|provided)\b`},
		{"lmia_support_ca", "ca", `\blmia\s+(?:support\s+)?(?:is\s+)?(?:available|provided|offered|supported)\b|\b(?:will|can)\s+(?:provide|support)\s+(?:an?\s+)?lmia\b`},
	}
	Clearance = []Rule{
		{"ts_sci", "us", `\bts\s*/\s*sci\b`},
		{"top_secret", "any", `\btop\s+secret(?:\s*/\s*sci)?(?:\s+(?:security\s+)?clearance)?\b`},
		{"security_clearance", "any", `\b(?:security|secret|active)\s+clearance\b`},
		{"dod_clearance", "us", `\bdod\s+(?:secret\s+)?clearance\b`},
		{"polygraph", "us", `\b(?:full[\s-]+scope|ci|counterintelligence)\s+poly(?:graph)?\b|\bpolygraph\s+(?:is\s+)?required\b`},
		{"public_trust", "us", `\bpublic\s+trust\s+(?:clearance|position|eligib\w*)\b`},
		{"sc_dv_clearance_uk", "uk", `\b(?:sc|dv|ctc|npp?v\s*[1-3]?)\s+(?:level\s+)?(?:security\s+)?(?:cleared|clearance|vetting|vetted)\b`},
		{"developed_vetting_uk", "uk", `\b(?:developed\s+vetting|counter[\s-]+terrorist\s+check|security\s+check(?:ed)?\s+(?:\(sc\)\s+)?(?:clearance|cleared|level))\b`},
		{"nv_vetting_au", "au", `\b(?:nv[12]|negative\s+vetting|positive\s+vetting|agsva)\b`},
		{"baseline_clearance_au", "au", `\bbaseline\s+(?:security\s+)?clearance\b`},
		{"reliability_status_ca", "ca", `\b(?:enhanced\s+)?reliability\s+(?:status|clearance|security\s+clearance)\b`},
		{"controlled_goods_ca", "ca", `\bcontrolled\s+goods\s+(?:program|programme|registration)\b`},
		{"level_clearance_ca", "ca", `\blevel\s+(?:ii|iii|2|3)\s+(?:security\s+)?clearance\b`},
	}
	Citizenship = []Rule{
		{"us_citizen", "us", `\bu\.?s\.?\s+citizen(?:ship|s)?\b`},
		{"us_person_itar", "us", `\bitar\b|\bu\.?s\.?\s+persons?\b`},
		{"citizenship_required", "any", `\bcitizenship\s+(?:is\s+)?required\b|\bmust\s+be\s+a\s+citizen\b`},
		{"british_citizen_uk", "uk", `\b(?:british|uk)\s+(?:citizen(?:ship|s)?|nationals?)\b|\bsole\s+(?:uk|british)\s+nationals?\b`},
		{"australian_citizen_au", "au", `\baustralian\s+citizen(?:ship|s)?\b`},
		{"canadian_citizen_ca", "ca", `\bcanadian\s+citizen(?:ship|s)?\b`},
	}
	RelocationOffered = []Rule{
		{"relocation_offered", "any", `\brelocation\s+(?:assistance|package|support|provided|available|included)\b`},
	}

	// RequirementNegation applies to Clearance, Citizenship and
	// RelocationOffered. After takes "Security clearance: not required",
	// "- not required" and "(not required)".
	RequirementNegation = Negation{
		Before: `\b(?:no|optional|without|(?:do|does|did|will)\s+not\s+(?:require|need|offer|provide))\s+(?:(?:a|an|any|current|active)\s+)*$`,
		After:  `^\s*(?:[:\-–—(]\s*)?(?:(?:is|are|will\s+be)\s+)?(?:not\s+(?:required|needed|necessary|mandatory|available|offered)|unnecessary|optional|preferred)\b`,
	}

	// SponsorshipYesNegation applies to SponsorshipYes: an offer read inside
	// a refusal ("we will not be able to sponsor") is no offer.
	SponsorshipYesNegation = Negation{
		Before: `(?:\b(?:not|never|cannot|unable)|n['’]t)(?:\s+\S+){0,4}\s*$`,
	}
)

// Health is the posting-health table. Scope "pay" has no pattern: the flag
// stands when a full posting states no pay. Stale-age flags are not listed:
// the ghost score measures age from the catalog's own dates.
var Health = []HealthRule{
	{Code: "reposted", Severity: "medium", Weight: 20, Label: "Reposted listing — often indicates recycled pipeline", Scope: "head", Pattern: `\breposted\b`},
	{Code: "evergreen_pool", Severity: "high", Weight: 34, Label: "Evergreen / talent-pool wording — may not have active headcount", Scope: "description", Pattern: `\b(?:talent\s+pool|evergreen\s+(?:role|requisition|opening)|future\s+(?:openings|opportunities)|pipeline\s+requisition|general\s+interest\s+application)\b`},
	{Code: "third_party_recruiter", Severity: "medium", Weight: 20, Label: "Third-party staffing or confidential-client listing", Scope: "company", Pattern: `\b(?:on\s+behalf\s+of\s+our\s+client|confidential\s+client|premier\s+client|staffing\s+(?:agency|firm|partners?)|c2c\s+only|w2\s+only\s+no\s+c2c)\b`},
	{Code: "pay_undisclosed", Severity: "low", Weight: 12, Label: "Compensation range not disclosed on posting", Scope: "pay", Full: true},
	{Code: "vague_scope", Severity: "low", Weight: 16, Label: "Thin or boilerplate role scope — clarify expectations early", Scope: "description", Pattern: `\b(?:rockstar|code\s+ninja|10x\s+engineer|wear\s+many\s+hats\s+in\s+a\s+fast[\s-]+paced)\b`, ThinBelowWords: 55},
}

// HeadChars is how much of the description a "head" rule reads.
const HeadChars = 600

// ScamSentenceSplit splits a description into the sentences scam rules read.
const ScamSentenceSplit = `(?:[.!?](?:\s|$)|\n)+`

// ScamWarning marks a sentence that warns about scams rather than running one.
const ScamWarning = `\b(?:never|do not|does not|will not|won['’]t|don['’]t|no fees|not required|beware|scam|fraud|avoid)\b`

var Scam = []ScamRule{
	{
		Code: "scam_payment", Weight: 40, Label: "Possible request for payment",
		Advice: "Verify independently; do not pay to obtain a job.",
		// The candidate pays: "pay" with what a job never charges for, any
		// transfer of money terms, or a sum. Sending a CV or buying lab
		// equipment as part of the job is not payment.
		Pattern: `(?:\b(?:you (?:must|need to|will|have to)|please|applicants? must|candidates? must)\s+|^)(?:pay\b.{0,70}\b(?:upfront|up\s+front|fees?|deposits?|training|equipment|starter\s+kit|gift\s*cards?|crypto(?:currency)?|bitcoin)\b|(?:send|transfer|deposit|wire|purchase|buy)\b.{0,70}\b(?:fees?|deposits?|gift\s*cards?|crypto(?:currency)?|bitcoin|usdt|money\s+orders?|upfront\s+payment)\b|(?:pay|send|transfer|deposit|wire)\s+(?:us\s+|a\s+|an\s+|the\s+)?[$£€]\s*\d)|\b(?:application|processing|training|equipment|registration|onboarding) fees? (?:is |are )?required\b`,
	},
	{
		Code: "scam_check", Weight: 40, Label: "Possible check-payment scheme",
		Advice: "Do not deposit an employer check and send money back or buy equipment.",
		// A check as money: deposited or cashed, written for a sum, or
		// followed by sending the balance back.
		Pattern: `\b(?:deposit|cash|mobile[\s-]+deposit)\s+(?:the\s+|a\s+|this\s+|that\s+|our\s+|your\s+)?(?:\w+\s+)?(?:check|cheque)s?\b|\b(?:check|cheque)s?\s+(?:for|of|worth|in\s+the\s+amount\s+of)\s+[$£€]?\s*\d|\b(?:check|cheque)s?\b.{0,100}\b(?:send|wire|transfer|return)\s+(?:back\s+)?(?:the\s+)?(?:balance|difference|remaining|rest|excess|overpayment|money|funds)\b`,
		Unless:  `\b(?:background|reference|credit|criminal|security|health|drug|eligibility|right[\s-]to[\s-]work)\s+(?:screening\s+)?checks?\b|\bcheck(?:s|ed|ing)?[\s-]+(?:out|in|ins|code|the\s+code)\b`,
	},
	{
		Code: "scam_identity", Weight: 25, Label: "Sensitive information requested in the posting",
		Advice:  "Verify the employer and hiring stage before sharing identity or banking information.",
		Pattern: `(?:\b(?:you (?:must|need to|will|have to)|please|applicants? must|candidates? must)\s+|^)(?:send|provide|submit|share|upload)\b.{0,60}\b(?:social security|ssn|bank account|banking details|passport|driver['’]?s license)\b`,
	},
	{
		Code: "scam_chat", Weight: 15, Label: "Messaging-only hiring signal",
		Advice:  "Confirm a company-domain contact and a real interview process.",
		Pattern: `\b(?:interview|hiring|recruitment)\b.{0,50}\b(?:telegram|whatsapp|signal app|text.only|chat.only)\b|\b(?:telegram|whatsapp)\b.{0,50}\binterview\b`,
	},
}

// ReportReasons are the reasons a member may give for reporting a posting,
// with the weight one distinct reporter adds to its ghost score.
var ReportReasons = map[string]int{
	"closed":     15,
	"ghost":      15,
	"misleading": 10,
	"duplicate":  5,
	"other":      5,
	"scam":       25,
}

const (
	// ReportScoreCap bounds what reports alone add to a ghost score.
	ReportScoreCap = 60
	// ReportedFlagThreshold is how many distinct members must report a
	// posting before it carries the user_reported flag.
	ReportedFlagThreshold = 2
	// FlagUserReported is the risk flag reports set.
	FlagUserReported = "user_reported"
)
