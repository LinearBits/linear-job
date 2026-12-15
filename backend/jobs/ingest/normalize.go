package ingest

import (
	"html"
	"regexp"
	"strings"
)

// Posting normalization: the product filters (work_mode, employment_type,
// seniority) are derived here from what the source actually said. Each
// derivation prefers a structured ATS value, then explicit wording, and
// returns "" when nothing is explicit — a filter must never claim a fact the
// posting did not state. Migration 390 backfills existing rows with SQL that
// mirrors these rules; keep the two in step.

const (
	workModeRemote = "remote"
	workModeHybrid = "hybrid"
	workModeOnSite = "on_site"
)

var (
	// A location that offers remote work at all ("REMOTE (US)", "HYBRID NYC or
	// REMOTE", "remote considered") is remote for a remote-seeker.
	locRemoteRe    = regexp.MustCompile(`(?i)\bremote\b|\bwork from home\b|\bwfh\b`)
	locNotRemoteRe = regexp.MustCompile(`(?i)\b(?:no|not|non)[- ]remote\b`)
	locHybridRe    = regexp.MustCompile(`(?i)\bhybrid\b`)
	locOnSiteRe    = regexp.MustCompile(`(?i)\bon-?\s?site\b|\bin[- ](?:office|person)\b`)
	// "On-site 2-3x per week", "3 days/week in office": part of the week in
	// the office is hybrid; five days is on-site.
	partWeekRe = regexp.MustCompile(`(?i)\b[1-4](?:\s*-\s*[1-4])?\s*(?:x|days?)\b`)
	// "REMOTE (US) until Jan 2027, then ONSITE": temporary remote is not a
	// remote role.
	tempRemoteRe = regexp.MustCompile(`(?i)\bremote\b[^;]*\buntil\b[^;]*\bthen\b[^;]*?\b(hybrid|on-?\s?site|in[- ]office)\b`)
	// Titles only count a mode written as a qualifier ("(Remote - US)",
	// "Engineer - Hybrid"), so "Remote Sensing" or "Hybrid Cloud" never match.
	titleRemoteRe   = regexp.MustCompile(`(?i)\(\s*(?:fully\s+)?remote\b|[-–—|,]\s*(?:fully\s+)?remote\b|\bremote\s*(?:[-–—|)]|$)`)
	titleHybridRe   = regexp.MustCompile(`(?i)\(\s*hybrid\b|[-–—|,]\s*hybrid\b|\bhybrid\s*(?:[-–—|)]|$)`)
	titleOnSiteRe   = regexp.MustCompile(`(?i)\(\s*(?:on-?\s?site|in[- ]office)\b|[-–—|,]\s*(?:on-?\s?site|in[- ]office)\b|\b(?:on-?\s?site|in[- ]office)\s*(?:[-–—|)]|$)`)
	remoteSensingRe = regexp.MustCompile(`(?i)\bremote[ -]sensing\b`)
	// Description wording must name the arrangement of THIS role.
	descHybridRe = regexp.MustCompile(`(?i)\bhybrid[ -](?:role|position|schedule|work|working|model|arrangement)\b|\b[1-4] days (?:a|per) week in (?:the|our) office\b`)
	// "This position is not a remote role" / "We are not a fully remote company".
	descNotRemoteRe = regexp.MustCompile(`(?i)\bnot (?:a |an )?(?:fully |100% )?remote\b|\bnon[- ]remote\b`)
	descRemoteRe    = regexp.MustCompile(`(?i)\bfully[ -]remote\b|\b100% remote\b|\bremote[ -](?:role|position|job|opportunity)\b|\bthis (?:role|position|job) is (?:fully )?remote\b`)
	descOnSiteRe    = regexp.MustCompile(`(?i)\b(?:on-?site|in-office|in-person)[ -](?:role|position|job)\b|\bthis (?:role|position|job) is (?:fully )?(?:on-?site|in[- ]office|in[- ]person)\b|\b5 days (?:a|per) week in (?:the|our) office\b`)
)

// normalizeWorkModeHint maps an ATS workplace value ("Remote", "OnSite",
// "on_site", "hybrid", Lever's "unspecified") to the stored vocabulary.
func normalizeWorkModeHint(hint string) string {
	// Oracle HCM codes carry an ORA_ prefix ("ORA_ON_SITE").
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

// DeriveWorkMode returns remote | hybrid | on_site, or "" when the posting
// does not say. A structured ATS value wins; then the location (where boards
// write the arrangement), the title qualifier, and finally explicit wording in
// the description. A remote option anywhere in the location makes the role
// remote, which keeps work_mode consistent with the remote flag.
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

var (
	senInternRe    = regexp.MustCompile(`(?i)\b(?:intern|interns|internship|co-?op)\b`)
	senEntryRe     = regexp.MustCompile(`(?i)\b(?:entry[- ]level|new[- ]grad(?:uate)?s?|early[- ]career|university grad(?:uate)?|recent grad(?:uate)?|graduate (?:program|engineer|developer|scheme))\b`)
	senExecRe      = regexp.MustCompile(`(?i)\b(?:vp|svp|evp|vice[- ]president|chief|cto|cio|ciso|cpo)\b`)
	senDirectorRe  = regexp.MustCompile(`(?i)\b(?:director|head of)\b`)
	senPrincipalRe = regexp.MustCompile(`(?i)\bprincipal\b`)
	senStaffRe     = regexp.MustCompile(`(?i)\bstaff\b`)
	senNotStaffRe  = regexp.MustCompile(`(?i)\bmember of (?:the )?technical staff\b|\bstaff (?:accountant|nurse|auditor|writer|assistant)\b`)
	senLeadRe      = regexp.MustCompile(`(?i)\b(?:lead|tech lead|team lead)\b`)
	senSeniorRe    = regexp.MustCompile(`(?i)\b(?:senior|sr)\b`)
	// "Product/Program/Project Manager" names an IC discipline, not a level.
	senManagerRe   = regexp.MustCompile(`(?i)\b(?:manager|mgr)\b`)
	senICManagerRe = regexp.MustCompile(`(?i)\b(?:product|program|project|account|marketing|community|sales|office|case|partner|relationship|customer success|success)\s+manager\b`)
	senMidRe       = regexp.MustCompile(`(?i)\b(?:mid[- ]level|mid[- ]senior|intermediate)\b`)
	senJuniorRe    = regexp.MustCompile(`(?i)\b(?:junior|jr)\b`)
	senAssociateRe = regexp.MustCompile(`(?i)\bassociate\b`)
	// "Software Engineer II" style ladders.
	senLadderRe = regexp.MustCompile(`(?i)\b(?:engineer|developer|analyst|scientist|programmer|administrator|designer|architect|specialist)\s+(i{1,3}|iv|[1-4])\b`)
)

// normalizeSeniorityHint maps a source-supplied level to the stored vocabulary
// shared with linear_job.job_salary_seniority.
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

// DeriveSeniority reads the level a title states: intern, entry, junior, mid,
// senior, lead, manager, staff, principal, director, executive — or "" when
// the title names none, in which case the source hint (e.g. a new-grad list)
// applies. Intern and new-grad markers win over role words, so "Product
// Manager Intern" is an intern.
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

const (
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
	// "Contract Manager", "Government Contract Analyst": the job is about contracts.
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

	// Contract/gig subtype matchers (evaluated when a role is contract/temp/part_time or carries an explicit contract hint).
	contractToHireRe      = regexp.MustCompile(`(?i)\b(?:contract[- ]to[- ]hire|contract[- ]to[- ]perm|c2h|temp[- ]to[- ]hire|right[- ]to[- ]hire|conversion to full[- ]time)\b`)
	contractC2CRe         = regexp.MustCompile(`(?i)\b(?:c2c|corp[- ]to[- ]corp|corp[- ]2[- ]corp)\b`)
	contract1099Re        = regexp.MustCompile(`(?i)\b(?:1099|independent contractor)\b`)
	contractW2Re          = regexp.MustCompile(`(?i)\b(?:w-?2\s+(?:contract|contractor|only|role|position|basis|hourly|consultant)|contract\s*\(\s*w-?2\s*\)|on\s+w-?2)\b`)
	contractFreeRe        = regexp.MustCompile(`(?i)\b(?:freelance|freelancer|gig\s+(?:role|work|project))\b`)
	contractFracRe        = regexp.MustCompile(`(?i)\bfractional\b`)
	contractCorpToCorpRe  = regexp.MustCompile(`(?i)\bcorp[- ](?:to|2)[- ]corp\b`)
	contractIndependentRe = regexp.MustCompile(`(?i)\bindependent contractor\b`)

	// "Full-time" counts only as a label ("| Full-time |", "Employment type:
	// Full-time") or a statement about this role — not "some clients hire
	// full-time" or "our full-time employees enjoy".
	empDescFullTimeRe = regexp.MustCompile(`(?i)\bfull[- ]time (?:role|position|job|employment|opportunity|basis|w-?2|salaried|permanent)\b|\bthis is a full[- ]time\b|(?:^|[|•·\n:])[ \t]*full[- ]time[ \t]*(?:$|[|•·\n,;(])|\b(?:employment|job|position) type:?\s*full[- ]time\b`)
)

// normalizeEmploymentTypeHint maps ATS values (Ashby "FullTime", Lever
// commitment "Full-time", Workable "Full-time", Recruitee "fulltime_permanent")
// to the stored vocabulary.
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

// DeriveEmploymentType returns full_time | part_time | contract | temporary |
// internship, or "" with no evidence. full_time is only stored when the source
// or the text says so — never as a default.
func DeriveEmploymentType(hint, title, description string) string {
	if t := normalizeEmploymentTypeHint(hint); t != "" {
		// Full-time can describe a contractor's hours rather than a permanent job.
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

var (
	titleSpaceRe = regexp.MustCompile(`\s+`)
	// Trailing requisition ids: "Engineer (R12345)", "Engineer - REQ-2231",
	// "Engineer [JR104455]", "Engineer | Req #5521".
	titleReqIDRe = regexp.MustCompile(`(?i)\s*(?:[-–—|,]\s*|\(\s*|\[\s*)(?:req(?:uisition)?\.?\s*(?:id)?\s*[#:]?\s*|job\s*(?:id)?\s*[#:]\s*|r-?|jr-?|req-?)\d{4,}\s*[)\]]?\s*$`)
)

// CleanJobTitle decodes HTML entities, collapses whitespace, and drops a
// trailing requisition id. Location and work-mode qualifiers stay: they are
// part of what the employer posted and feed DeriveWorkMode.
func CleanJobTitle(title string) string {
	t := html.UnescapeString(title)
	t = strings.TrimSpace(titleSpaceRe.ReplaceAllString(t, " "))
	if cleaned := strings.TrimSpace(titleReqIDRe.ReplaceAllString(t, "")); cleaned != "" {
		t = cleaned
	}
	return t
}

// DeriveContractType returns w2 | c2c | 1099 | contract_to_hire | freelance |
// fractional, or "" when the posting gives no contract/gig structure signal.
// A bare "1099", "C2C" or "freelance" in the description is often about the
// product ("1099 filing", "a C2C marketplace"), so it counts only when the
// title says so or the description also reads as a contract role.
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

// postingDimensions are the derived product-filter fields for one posting.
type postingDimensions struct {
	WorkMode       string
	EmploymentType string
	ContractType   string
	Seniority      string
}

func dimensionsForRawJob(rj RawJob) postingDimensions {
	return postingDimensions{
		WorkMode:       DeriveWorkMode(rj.WorkMode, rj.Remote, rj.Location, rj.Title, rj.Description),
		EmploymentType: DeriveEmploymentType(rj.EmploymentType, rj.Title, rj.Description),
		ContractType:   DeriveContractType(rj.EmploymentType, rj.Title, rj.Description),
		Seniority:      DeriveSeniority(rj.Title, rj.Seniority),
	}
}
