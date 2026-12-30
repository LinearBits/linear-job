// Package jobparse holds pure, stateless text, URL, location, and policy
// parsers for user-captured and employer-direct job postings. It performs no
// network I/O, no crawling, and no database access.
package jobparse

import (
	"html"
	"regexp"
	"strings"
	"unicode"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/LinearBits/linear-job/internal/postingtext"
	"github.com/LinearBits/linear-job/jobs/policyrules"
)

// NormalizeDescription flattens HTML (or entity-escaped HTML) job descriptions
// to plain text and truncates safely.
func NormalizeDescription(s string) string {
	return postingtext.NormalizeDescription(s)
}

// CanonicalizeApplyURL normalizes an apply URL for deduplication.
func CanonicalizeApplyURL(raw string) string {
	return postingtext.CanonicalizeApplyURL(raw)
}

// SanitizeText removes NUL bytes (which Postgres rejects with SQLSTATE 22021)
// and repairs invalid UTF-8 sequences before persistence.
func SanitizeText(s string) string {
	if s == "" {
		return ""
	}
	if strings.IndexByte(s, 0) >= 0 {
		s = strings.ReplaceAll(s, "\x00", "")
	}
	return strings.ToValidUTF8(s, "")
}

const (
	excerptMaxRunes = 500
	excerptMinRunes = 300
)

// Excerpt shortens text to at most 500 characters at a sentence or word boundary.
func Excerpt(text string) string {
	text = strings.TrimSpace(text)
	runes := []rune(text)
	if len(runes) <= excerptMaxRunes {
		return text
	}
	window := runes[:excerptMaxRunes]
	for i := len(window) - 1; i >= excerptMinRunes-1; i-- {
		if !strings.ContainsRune(".!?", window[i]) {
			continue
		}
		if i+1 == len(runes) || unicode.IsSpace(runes[i+1]) {
			return string(window[:i+1])
		}
	}
	cut := len(window)
	for cut > 0 && !unicode.IsSpace(window[cut-1]) {
		cut--
	}
	if cut == 0 {
		cut = len(window)
	}
	return strings.TrimRightFunc(string(window[:cut]), unicode.IsSpace) + "…"
}

// SourcePriority ranks how authoritative a job source label is.
func SourcePriority(provider string) int32 {
	switch strings.ToLower(strings.TrimSpace(provider)) {
	case "greenhouse", "lever", "ashby", "workable", "recruitee",
		"smartrecruiters", "workday", "rippling", "gem", "breezy",
		"personio", "bamboohr", "eightfold", "oraclehcm", "amazon",
		"atlassian", "successfactors", "pinpoint", "teamtailor",
		"dover", "jazzhr", "jobvite", "comeet", "icims", "phenom", "taleo", "oorwin", "bullhorn",
		"employer":
		return 100
	case "career_jsonld":
		return 90
	case "manual":
		return 85
	case "extension":
		return 60
	default:
		return 30
	}
}

var (
	legalSuffixRe    = regexp.MustCompile(`(?i)[,.]?\s*\b(inc|incorporated|llc|ltd|limited|gmbh|corp|corporation|co|plc)\b\.?\s*$`)
	fpParenOrBracket = regexp.MustCompile(`\(([^)]*)\)|\[([^\]]*)\]`)
	fpNoiseContentRe = regexp.MustCompile(`(?i)^\s*(?:fully\s+)?(?:remote|hybrid|onsite|on-?site|in[- ]?office|in[- ]?person|wfh|anywhere|m/f/d|f/m/d|f/m/x|d/f/m|all\s+genders?|any\s+gender|full[- ]?time|part[- ]?time|us|usa|u\.s\.a?\.|uk|gb|eu|emea|apac|latam|americas|north america|canada|germany|relocation(?:\s+available)?|remote\s*[-–/:]\s*[a-z0-9\s,./-]+)\s*$`)
	fpNonAlnumRe     = regexp.MustCompile(`[^a-z0-9]+`)
	titleSpaceRe     = regexp.MustCompile(`\s+`)
	titleReqIDRe     = regexp.MustCompile(`(?i)\s*(?:[-–—|,]\s*|\(\s*|\[\s*)(?:req(?:uisition)?\.?\s*(?:id)?\s*[#:]?\s*|job\s*(?:id)?\s*[#:]\s*|r-?|jr-?|req-?)\d{4,}\s*[)\]]?\s*$`)
)

// CompanyNormalizedKey returns a lowercased, legal-suffix-stripped company key.
func CompanyNormalizedKey(name string) string {
	n := strings.ToLower(strings.Join(strings.Fields(name), " "))
	n = legalSuffixRe.ReplaceAllString(n, "")
	n = strings.Join(strings.Fields(n), " ")
	return strings.TrimSpace(n)
}

// CleanJobTitle decodes HTML entities, collapses whitespace, and strips trailing requisition IDs.
func CleanJobTitle(title string) string {
	t := html.UnescapeString(title)
	t = strings.TrimSpace(titleSpaceRe.ReplaceAllString(t, " "))
	if cleaned := strings.TrimSpace(titleReqIDRe.ReplaceAllString(t, "")); cleaned != "" {
		t = cleaned
	}
	return t
}

// InferRemote reports whether a free-text location explicitly marks a remote role.
func InferRemote(location string) bool {
	if locNotRemoteRe.MatchString(location) {
		return false
	}
	loc := strings.ToLower(location)
	return strings.Contains(loc, "remote") || strings.Contains(loc, "anywhere")
}

func primaryLocCity(loc string) string {
	lower := strings.ToLower(strings.TrimSpace(loc))
	lower = strings.TrimPrefix(lower, "hybrid -")
	lower = strings.TrimPrefix(lower, "hybrid")
	lower = strings.TrimPrefix(lower, "remote -")
	lower = strings.TrimSpace(lower)
	if lower == "" || lower == "remote" || lower == "anywhere" {
		return ""
	}
	if comma := strings.IndexByte(lower, ','); comma > 0 {
		lower = lower[:comma]
	}
	if paren := strings.IndexByte(lower, '('); paren > 0 {
		lower = lower[:paren]
	}
	return strings.TrimSpace(lower)
}

func cleanTitleForFingerprint(title string) string {
	stripped := fpParenOrBracket.ReplaceAllStringFunc(title, func(match string) string {
		if len(match) < 2 {
			return match
		}
		inner := match[1 : len(match)-1]
		if fpNoiseContentRe.MatchString(inner) {
			return " "
		}
		return " " + inner + " "
	})
	return strings.TrimSpace(fpNonAlnumRe.ReplaceAllString(strings.ToLower(stripped), ""))
}

// BuildDedupeFingerprint builds a deterministic matching key for a captured job.
func BuildDedupeFingerprint(companyKey, title, location string, remote bool) string {
	cKey := strings.TrimSpace(fpNonAlnumRe.ReplaceAllString(strings.ToLower(companyKey), ""))
	if cKey == "" {
		return ""
	}
	tClean := cleanTitleForFingerprint(title)
	if tClean == "" {
		return ""
	}
	country := fpNonAlnumRe.ReplaceAllString(strings.ToLower(ResolveCountry(location)), "")
	city := fpNonAlnumRe.ReplaceAllString(strings.ToLower(primaryLocCity(location)), "")

	bucket := "onsite"
	if remote || InferRemote(location) {
		if country != "" {
			bucket = "remote:" + country
		} else {
			bucket = "remote"
		}
	} else if city != "" && country != "" {
		bucket = city + ":" + country
	} else if city != "" {
		bucket = city
	} else if country != "" {
		bucket = country
	} else if loc := strings.TrimSpace(fpNonAlnumRe.ReplaceAllString(strings.ToLower(location), "")); loc != "" {
		bucket = loc
		if len(bucket) > 24 {
			bucket = bucket[:24]
		}
	}
	return cKey + "|" + tClean + "|" + bucket
}

// WorkAuthorizationRestrictions reports clearance and citizenship requirements from posting text.
func WorkAuthorizationRestrictions(text string) (clearance, citizenship bool) {
	return policyrules.Restrictions(text)
}

// ExtractSponsorshipDetails derives explicit visa/work-auth signals from posting text.
func ExtractSponsorshipDetails(title, description string, explicit *bool) (pgtype.Bool, string) {
	policy := policyrules.Classify(title + "\n" + description)
	restricted := policy.Clearance || policy.Citizenship
	switch {
	case policy.SponsorshipNo:
		if restricted {
			return pgtype.Bool{Bool: false, Valid: true}, "no_sponsorship_clearance"
		}
		return pgtype.Bool{Bool: false, Valid: true}, "no_sponsorship"
	case restricted:
		return pgtype.Bool{Bool: false, Valid: true}, "clearance_or_citizenship"
	case policy.SponsorshipYes:
		return pgtype.Bool{Bool: true, Valid: true}, "visa_sponsorship_available"
	case explicit != nil:
		if *explicit {
			if policy.RelocationOffered {
				return pgtype.Bool{Bool: true, Valid: true}, "visa_sponsorship_and_relocation"
			}
			return pgtype.Bool{Bool: true, Valid: true}, "visa_sponsorship_available"
		}
		return pgtype.Bool{Bool: false, Valid: true}, "no_sponsorship"
	case policy.RelocationOffered:
		return pgtype.Bool{}, "relocation_offered"
	default:
		return pgtype.Bool{}, ""
	}
}

const (
	workModeRemote       = "remote"
	workModeHybrid       = "hybrid"
	workModeOnSite       = "on_site"
	employmentFullTime   = "full_time"
	employmentPartTime   = "part_time"
	employmentContract   = "contract"
	employmentTemporary  = "temporary"
	employmentInternship = "internship"

	contractW2             = "w2"
	contractC2C            = "c2c"
	contract1099           = "1099"
	contractContractToHire = "contract_to_hire"
	contractFreelance      = "freelance"
	contractFractional     = "fractional"
)

var (
	locRemoteRe     = regexp.MustCompile(`(?i)\bremote\b|\bwork from home\b|\bwfh\b`)
	locNotRemoteRe  = regexp.MustCompile(`(?i)\b(?:no|not|non)[- ]remote\b`)
	locHybridRe     = regexp.MustCompile(`(?i)\bhybrid\b`)
	locOnSiteRe     = regexp.MustCompile(`(?i)\bon-?\s?site\b|\bin[- ](?:office|person)\b`)
	partWeekRe      = regexp.MustCompile(`(?i)\b[1-4](?:\s*-\s*[1-4])?\s*(?:x|days?)\b`)
	tempRemoteRe    = regexp.MustCompile(`(?i)\bremote\b[^;]*\buntil\b[^;]*\bthen\b[^;]*?\b(hybrid|on-?\s?site|in[- ]office)\b`)
	titleRemoteRe   = regexp.MustCompile(`(?i)\(\s*(?:fully\s+)?remote\b|[-–—|,]\s*(?:fully\s+)?remote\b|\bremote\s*(?:[-–—|)]|$)`)
	titleHybridRe   = regexp.MustCompile(`(?i)\(\s*hybrid\b|[-–—|,]\s*hybrid\b|\bhybrid\s*(?:[-–—|)]|$)`)
	titleOnSiteRe   = regexp.MustCompile(`(?i)\(\s*(?:on-?\s?site|in[- ]office)\b|[-–—|,]\s*(?:on-?\s?site|in[- ]office)\b|\b(?:on-?\s?site|in[- ]office)\s*(?:[-–—|)]|$)`)
	remoteSensingRe = regexp.MustCompile(`(?i)\bremote[ -]sensing\b`)
	descHybridRe    = regexp.MustCompile(`(?i)\bhybrid[ -](?:role|position|schedule|work|working|model|arrangement)\b|\b[1-4] days (?:a|per) week in (?:the|our) office\b`)
	descNotRemoteRe = regexp.MustCompile(`(?i)\bnot (?:a |an )?(?:fully |100% )?remote\b|\bnon[- ]remote\b`)
	descRemoteRe    = regexp.MustCompile(`(?i)\bfully[ -]remote\b|\b100% remote\b|\bremote[ -](?:role|position|job|opportunity)\b|\bthis (?:role|position|job) is (?:fully )?remote\b`)
	descOnSiteRe    = regexp.MustCompile(`(?i)\b(?:on-?site|in-office|in-person)[ -](?:role|position|job)\b|\bthis (?:role|position|job) is (?:fully )?(?:on-?site|in[- ]office|in[- ]person)\b|\b5 days (?:a|per) week in (?:the|our) office\b`)

	senInternRe    = regexp.MustCompile(`(?i)\b(?:intern|interns|internship|co-?op)\b`)
	senEntryRe     = regexp.MustCompile(`(?i)\b(?:entry[- ]level|new[- ]grad(?:uate)?s?|early[- ]career|university grad(?:uate)?|recent grad(?:uate)?|graduate (?:program|engineer|developer|scheme))\b`)
	senExecRe      = regexp.MustCompile(`(?i)\b(?:vp|svp|evp|vice[- ]president|chief|cto|cio|ciso|cpo)\b`)
	senDirectorRe  = regexp.MustCompile(`(?i)\b(?:director|head of)\b`)
	senPrincipalRe = regexp.MustCompile(`(?i)\bprincipal\b`)
	senStaffRe     = regexp.MustCompile(`(?i)\bstaff\b`)
	senNotStaffRe  = regexp.MustCompile(`(?i)\bmember of (?:the )?technical staff\b|\bstaff (?:accountant|nurse|auditor|writer|assistant)\b`)
	senLeadRe      = regexp.MustCompile(`(?i)\b(?:lead|tech lead|team lead)\b`)
	senSeniorRe    = regexp.MustCompile(`(?i)\b(?:senior|sr)\b`)
	senManagerRe   = regexp.MustCompile(`(?i)\b(?:manager|mgr)\b`)
	senICManagerRe = regexp.MustCompile(`(?i)\b(?:product|program|project|account|marketing|community|sales|office|case|partner|relationship|customer success|success)\s+manager\b`)
	senMidRe       = regexp.MustCompile(`(?i)\b(?:mid[- ]level|mid[- ]senior|intermediate)\b`)
	senJuniorRe    = regexp.MustCompile(`(?i)\b(?:junior|jr)\b`)
	senAssociateRe = regexp.MustCompile(`(?i)\bassociate\b`)
	senLadderRe    = regexp.MustCompile(`(?i)\b(?:engineer|developer|analyst|scientist|programmer|administrator|designer|architect|specialist)\s+(i{1,3}|iv|[1-4])\b`)

	empNotContractTitleRe  = regexp.MustCompile(`(?i)\bcontracts?\s+(?:manager|management|analyst|administrator|specialist|negotiator|attorney|lawyer|officer|coordinator)\b|\bgovernment contract`)
	empDescNotContractRe   = regexp.MustCompile(`(?i)\bnot (?:a |an )?contract(?:or)? (?:role|position)\b|\bthis is not a contract\b`)
	empTitleContractRe     = regexp.MustCompile(`(?i)\b(?:contract|contractor|freelance|freelancer|fractional|c2c|1099)\b`)
	empPartTimeRe          = regexp.MustCompile(`(?i)\bpart[- ]time\b`)
	empTitleTempRe         = regexp.MustCompile(`(?i)\b(?:temporary|temp|seasonal|fixed[- ]term|short[- ]term)\b`)
	empFullTimeRe          = regexp.MustCompile(`(?i)\bfull[- ]time\b`)
	empDescContractRe      = regexp.MustCompile(`(?i)\bindependent contractor\b|\bcontract[- ]to[- ]hire\b|\bcontract (?:role|position|engagement|basis)\b|\bfreelance (?:role|position|contract|basis)\b|\bfractional (?:role|position|cto|vp|engineer|architect|leader|engagement)\b|\b(?:w2|1099|c2c|corp[- ]to[- ]corp) (?:contract|role|position)\b`)
	empDescPartTimeRe      = regexp.MustCompile(`(?i)\bpart[- ]time (?:role|position|job|contract|opportunity|basis)\b|\bthis is a part[- ]time\b`)
	empDescContractLabelRe = regexp.MustCompile(`(?im)(?:^|[|•·\n;])[ \t]*(?:(?:employment|job|position|engagement|work)[ \t]+type|type|engagement|employment)[ \t]*:[ \t]*(?:contract(?:or|ual)?|freelance|fractional|1099|c2c)\b|\b\d+\+?[ \t-]*months?[ \t-]+(?:w-?2[ \t-]+)?contract\b|\bcontract (?:role|position|assignment) (?:through|until|ending)\b`)
	empDescPartTimeLabelRe = regexp.MustCompile(`(?im)(?:^|[|•·\n;])[ \t]*(?:(?:employment|job|position)[ \t]+type|schedule)[ \t]*:[ \t]*part[- ]time\b`)
	empDescTempLabelRe     = regexp.MustCompile(`(?im)(?:^|[|•·\n;])[ \t]*(?:(?:employment|job|position)[ \t]+type|type)[ \t]*:[ \t]*(?:temporary|fixed[- ]term|short[- ]term)\b|\b(?:fixed[- ]term|temporary|short[- ]term) (?:role|position|contract|assignment)\b`)
	contractToHireRe       = regexp.MustCompile(`(?i)\b(?:contract[- ]to[- ]hire|contract[- ]to[- ]perm|c2h|temp[- ]to[- ]hire|right[- ]to[- ]hire|conversion to full[- ]time)\b`)
	contractC2CRe          = regexp.MustCompile(`(?i)\b(?:c2c|corp[- ]to[- ]corp|corp[- ]2[- ]corp)\b`)
	contract1099Re         = regexp.MustCompile(`(?i)\b(?:1099|independent contractor)\b`)
	contractW2Re           = regexp.MustCompile(`(?i)\b(?:w-?2\s+(?:contract|contractor|only|role|position|basis|hourly|consultant)|contract\s*\(\s*w-?2\s*\)|on\s+w-?2)\b`)
	contractFreeRe         = regexp.MustCompile(`(?i)\b(?:freelance|freelancer|gig\s+(?:role|work|project))\b`)
	contractFracRe         = regexp.MustCompile(`(?i)\bfractional\b`)
	contractCorpToCorpRe   = regexp.MustCompile(`(?i)\bcorp[- ](?:to|2)[- ]corp\b`)
	contractIndependentRe  = regexp.MustCompile(`(?i)\bindependent contractor\b`)
	empDescFullTimeRe      = regexp.MustCompile(`(?i)\bfull[- ]time (?:role|position|job|employment|opportunity|basis|w-?2|salaried|permanent)\b|\bthis is a full[- ]time\b|(?:^|[|•·\n:])[ \t]*full[- ]time[ \t]*(?:$|[|•·\n,;(])|\b(?:employment|job|position) type:?\s*full[- ]time\b`)
)

func normalizeWorkModeHint(hint string) string {
	h := strings.ToLower(strings.NewReplacer("-", "", "_", "", " ", "").Replace(strings.TrimSpace(hint)))
	switch strings.TrimPrefix(h, "ora") {
	case "remote", "fullyremote", "telecommute":
		return workModeRemote
	case "hybrid":
		return workModeHybrid
	case "onsite", "inoffice", "office", "inperson":
		return workModeOnSite
	}
	return ""
}

// DeriveWorkMode returns remote | hybrid | on_site, or "" when unstated.
func DeriveWorkMode(hint string, remote bool, location, title, description string) string {
	if mode := normalizeWorkModeHint(hint); mode != "" {
		return mode
	}
	if m := tempRemoteRe.FindStringSubmatch(location); m != nil {
		if strings.EqualFold(m[1], "hybrid") {
			return workModeHybrid
		}
		return workModeOnSite
	}
	negated := locNotRemoteRe.MatchString(location)
	modeTitle := remoteSensingRe.ReplaceAllString(title, "")
	if !negated && (remote || locRemoteRe.MatchString(location) || titleRemoteRe.MatchString(modeTitle)) {
		return workModeRemote
	}
	if locHybridRe.MatchString(location) || titleHybridRe.MatchString(title) {
		return workModeHybrid
	}
	if locOnSiteRe.MatchString(location) {
		if partWeekRe.MatchString(location) {
			return workModeHybrid
		}
		return workModeOnSite
	}
	if titleOnSiteRe.MatchString(title) {
		return workModeOnSite
	}
	switch {
	case descHybridRe.MatchString(description):
		return workModeHybrid
	case descRemoteRe.MatchString(description) && !descNotRemoteRe.MatchString(description):
		return workModeRemote
	case descOnSiteRe.MatchString(description):
		return workModeOnSite
	}
	return ""
}

func normalizeSeniorityHint(hint string) string {
	switch strings.ToLower(strings.TrimSpace(hint)) {
	case "intern", "internship":
		return "intern"
	case "entry", "entry level", "entry-level", "new grad", "graduate":
		return "entry"
	case "junior", "jr":
		return "junior"
	case "mid", "mid level", "mid-level", "intermediate":
		return "mid"
	case "senior", "sr":
		return "senior"
	case "lead":
		return "lead"
	case "manager":
		return "manager"
	case "staff":
		return "staff"
	case "principal":
		return "principal"
	case "director", "head":
		return "director"
	case "executive", "vp", "c-level":
		return "executive"
	}
	return ""
}

// DeriveSeniority extracts seniority level from title or hint.
func DeriveSeniority(title, hint string) string {
	switch {
	case senInternRe.MatchString(title):
		return "intern"
	case senEntryRe.MatchString(title):
		return "entry"
	case senExecRe.MatchString(title):
		return "executive"
	case senDirectorRe.MatchString(title):
		return "director"
	case senPrincipalRe.MatchString(title):
		return "principal"
	case senStaffRe.MatchString(title) && !senNotStaffRe.MatchString(title):
		return "staff"
	case senLeadRe.MatchString(title):
		return "lead"
	case senSeniorRe.MatchString(title):
		return "senior"
	case senManagerRe.MatchString(title) && !senICManagerRe.MatchString(title):
		return "manager"
	case senMidRe.MatchString(title):
		return "mid"
	case senJuniorRe.MatchString(title):
		return "junior"
	}
	if m := senLadderRe.FindStringSubmatch(title); m != nil {
		switch strings.ToLower(m[1]) {
		case "i", "1":
			return "junior"
		case "ii", "2":
			return "mid"
		case "iii", "3":
			return "senior"
		case "iv", "4":
			return "staff"
		}
	}
	if senAssociateRe.MatchString(title) {
		return "entry"
	}
	return normalizeSeniorityHint(hint)
}

func normalizeEmploymentTypeHint(hint string) string {
	h := strings.ToLower(strings.NewReplacer("-", "", "_", "", " ", "").Replace(strings.TrimSpace(hint)))
	switch {
	case h == "":
		return ""
	case strings.HasPrefix(h, "intern"), h == "coop", h == "apprenticeship", h == "trainee", strings.Contains(h, "praktikum"), strings.Contains(h, "werkstudent"):
		return employmentInternship
	case (strings.HasPrefix(h, "fulltime") || strings.HasPrefix(h, "parttime")) && strings.Contains(h, "contract"):
		return employmentContract
	case strings.HasPrefix(h, "parttime"), strings.HasPrefix(h, "teilzeit"):
		return employmentPartTime
	case strings.HasPrefix(h, "fulltime"), h == "permanent", h == "regular", strings.HasPrefix(h, "vollzeit"), strings.HasPrefix(h, "unbefristet"):
		return employmentFullTime
	case strings.HasPrefix(h, "contract"), h == "freelance", h == "freelancer", h == "fractional", h == "consultant", h == "1099", h == "c2c", h == "corp2corp":
		return employmentContract
	case strings.HasPrefix(h, "temp"), h == "seasonal", h == "fixedterm", strings.HasPrefix(h, "befristet"):
		return employmentTemporary
	}
	return ""
}

// DeriveEmploymentType returns full_time | part_time | contract | temporary | internship, or "".
func DeriveEmploymentType(hint, title, description string) string {
	if t := normalizeEmploymentTypeHint(hint); t != "" {
		if t == employmentFullTime && !empDescNotContractRe.MatchString(description) &&
			((empTitleContractRe.MatchString(title) && !empNotContractTitleRe.MatchString(title)) || empDescContractLabelRe.MatchString(description)) {
			return employmentContract
		}
		if t == employmentFullTime && empPartTimeRe.MatchString(title) {
			return employmentPartTime
		}
		return t
	}
	switch {
	case senInternRe.MatchString(title):
		return employmentInternship
	case empTitleContractRe.MatchString(title) && !empNotContractTitleRe.MatchString(title):
		return employmentContract
	case empPartTimeRe.MatchString(title):
		return employmentPartTime
	case empTitleTempRe.MatchString(title):
		return employmentTemporary
	case empFullTimeRe.MatchString(title):
		return employmentFullTime
	case (empDescContractRe.MatchString(description) || empDescContractLabelRe.MatchString(description)) && !empDescNotContractRe.MatchString(description):
		return employmentContract
	case empDescPartTimeRe.MatchString(description) || empDescPartTimeLabelRe.MatchString(description):
		return employmentPartTime
	case empDescTempLabelRe.MatchString(description):
		return employmentTemporary
	case empDescFullTimeRe.MatchString(description):
		return employmentFullTime
	}
	return ""
}

// DeriveContractType returns w2 | c2c | 1099 | contract_to_hire | freelance | fractional, or "".
func DeriveContractType(hint, title, description string) string {
	if empDescNotContractRe.MatchString(description) || empNotContractTitleRe.MatchString(title) {
		return ""
	}
	headline := strings.TrimSpace(hint + " " + title)
	combined := strings.TrimSpace(headline + " " + description)
	if combined == "" {
		return ""
	}
	loose := headline
	if empDescContractRe.MatchString(description) || contractCorpToCorpRe.MatchString(description) ||
		contractIndependentRe.MatchString(description) {
		loose = combined
	}
	switch {
	case contractToHireRe.MatchString(combined):
		return contractContractToHire
	case contractCorpToCorpRe.MatchString(combined) || contractC2CRe.MatchString(loose):
		return contractC2C
	case contractIndependentRe.MatchString(combined) || contract1099Re.MatchString(loose):
		return contract1099
	case contractW2Re.MatchString(combined):
		return contractW2
	case contractFracRe.MatchString(headline):
		return contractFractional
	case contractFreeRe.MatchString(loose):
		return contractFreelance
	case contractFracRe.MatchString(description) && empDescContractRe.MatchString(description):
		return contractFractional
	default:
		return ""
	}
}
