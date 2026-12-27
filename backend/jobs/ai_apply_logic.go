package jobs

import (
	"crypto/rand"
	"errors"
	"html"
	"math/big"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// Pure helpers for AI Apply: site identity, default credentials, verification
// mail parsing, and answering screening questions without an LLM.

const (
	sitePasswordLength = 20
	sitePasswordLower  = "abcdefghijkmnopqrstuvwxyz"
	sitePasswordUpper  = "ABCDEFGHJKLMNPQRSTUVWXYZ"
	sitePasswordDigits = "23456789"
	// Symbols every major ATS password policy accepts (Workday, iCIMS, Taleo,
	// SuccessFactors, Oracle). Quotes, spaces, and angle brackets are avoided.
	sitePasswordSymbols = "!@#$%*-_"
)

// generateSitePassword returns a strong random password that satisfies common
// ATS policies: 20 characters with upper, lower, digit, and symbol.
func generateSitePassword() (string, error) {
	classes := []string{sitePasswordLower, sitePasswordUpper, sitePasswordDigits, sitePasswordSymbols}
	all := strings.Join(classes, "")
	out := make([]byte, 0, sitePasswordLength)
	for _, class := range classes {
		c, err := randomChar(class)
		if err != nil {
			return "", err
		}
		out = append(out, c)
	}
	for len(out) < sitePasswordLength {
		c, err := randomChar(all)
		if err != nil {
			return "", err
		}
		out = append(out, c)
	}
	// Fisher–Yates so the guaranteed classes are not always first; the first
	// character is kept a letter because some ATS forms reject a leading symbol.
	for i := len(out) - 1; i > 0; i-- {
		n, err := rand.Int(rand.Reader, big.NewInt(int64(i+1)))
		if err != nil {
			return "", err
		}
		j := int(n.Int64())
		out[i], out[j] = out[j], out[i]
	}
	for i := range out {
		if unicode.IsLetter(rune(out[i])) {
			out[0], out[i] = out[i], out[0]
			break
		}
	}
	return string(out), nil
}

const (
	siteUsernameStemMax  = 12
	siteUsernameFallback = "applicant"
)

// generateSiteUsername returns the candidate's sign-up username for sites
// that ask for one besides the email: the ASCII letters of their name (or
// "applicant") plus random digits, which every major ATS username policy
// accepts. attempt > 0 adds digits so a retry after a collision is unlikely to
// collide again. Matches the check constraint in migration 393.
func generateSiteUsername(fullName string, attempt int) (string, error) {
	var stem strings.Builder
	for _, r := range strings.ToLower(fullName) {
		if r >= 'a' && r <= 'z' && stem.Len() < siteUsernameStemMax {
			stem.WriteRune(r)
		}
	}
	base := stem.String()
	if len(base) < 3 {
		base = siteUsernameFallback
	}
	digits := 4
	if attempt > 0 {
		digits = 6
	}
	out := []byte(base)
	for i := 0; i < digits; i++ {
		c, err := randomChar("0123456789")
		if err != nil {
			return "", err
		}
		out = append(out, c)
	}
	return string(out), nil
}

func randomChar(set string) (byte, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(int64(len(set))))
	if err != nil {
		return 0, err
	}
	return set[n.Int64()], nil
}

// applyATSHosts maps an apply-page host suffix to its ATS provider.
var applyATSHosts = []struct{ suffix, provider string }{
	{"greenhouse.io", "greenhouse"},
	{"lever.co", "lever"},
	{"ashbyhq.com", "ashby"},
	{"myworkdayjobs.com", "workday"},
	{"myworkdaysite.com", "workday"},
	{"workday.com", "workday"},
	{"smartrecruiters.com", "smartrecruiters"},
	{"workable.com", "workable"},
	{"bamboohr.com", "bamboohr"},
	{"breezy.hr", "breezy"},
	{"icims.com", "icims"},
	{"taleo.net", "taleo"},
	{"successfactors.com", "successfactors"},
	{"successfactors.eu", "successfactors"},
	{"oraclecloud.com", "oraclehcm"},
	{"rippling.com", "rippling"},
	{"recruitee.com", "recruitee"},
	{"personio.de", "personio"},
	{"personio.com", "personio"},
	{"eightfold.ai", "eightfold"},
	{"jobvite.com", "jobvite"},
	{"gem.com", "gem"},
	{"amazon.jobs", "amazon"},
	{"pinpointhq.com", "pinpoint"},
	{"teamtailor.com", "teamtailor"},
	{"dover.com", "dover"},
	{"applytojob.com", "jazzhr"},
	{"comeet.com", "comeet"},
}

// detectApplyATS names the ATS behind an apply URL, falling back to the job's
// ingest source when the employer serves its ATS from a custom host.
func detectApplyATS(applyURL, source string) string {
	if parsed, err := url.Parse(strings.TrimSpace(applyURL)); err == nil {
		host := strings.ToLower(parsed.Hostname())
		for _, h := range applyATSHosts {
			if host == h.suffix || strings.HasSuffix(host, "."+h.suffix) {
				return h.provider
			}
		}
	}
	for _, h := range applyATSHosts {
		if source == h.provider {
			return source
		}
	}
	return "generic"
}

// accountATS lists providers that make candidates create an account to apply.
var accountATS = map[string]bool{
	"workday": true, "icims": true, "taleo": true, "successfactors": true,
	"oraclehcm": true, "eightfold": true, "jobvite": true, "amazon": true,
}

var atsLabels = map[string]string{
	"greenhouse": "Greenhouse", "lever": "Lever", "ashby": "Ashby", "workday": "Workday",
	"smartrecruiters": "SmartRecruiters", "workable": "Workable", "bamboohr": "BambooHR",
	"breezy": "Breezy HR", "icims": "iCIMS", "taleo": "Taleo", "successfactors": "SuccessFactors",
	"oraclehcm": "Oracle Cloud HCM", "rippling": "Rippling", "recruitee": "Recruitee",
	"personio": "Personio", "eightfold": "Eightfold", "jobvite": "Jobvite", "gem": "Gem",
	"amazon": "Amazon Jobs", "pinpoint": "Pinpoint", "teamtailor": "Teamtailor",
	"dover": "Dover", "jazzhr": "JazzHR", "comeet": "Comeet",
}

// aiApplySiteKey identifies the account scope on an employer site: the ATS
// provider plus its tenant (Workday host, board path) or the bare host.
func aiApplySiteKey(applyURL, provider string) string {
	tenant := extensionATSTenant(applyURL, provider)
	if tenant == "" {
		parsed, err := url.Parse(strings.TrimSpace(applyURL))
		if err != nil || parsed.Hostname() == "" {
			return ""
		}
		tenant = strings.TrimPrefix(strings.ToLower(parsed.Hostname()), "www.")
	}
	if provider == "" {
		provider = "generic"
	}
	return clampLen(provider+":"+tenant, 300)
}

func aiApplySiteLabel(company, provider string) string {
	label := atsLabels[provider]
	company = strings.TrimSpace(company)
	switch {
	case company != "" && label != "":
		return company + " (" + label + ")"
	case company != "":
		return company
	case label != "":
		return label
	}
	return "Employer site"
}

// safeApplyURL accepts only absolute https:// URLs on public hosts for the runner to open.
func safeApplyURL(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || strings.ContainsAny(trimmed, " \t\r\n") {
		return ""
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || !parsed.IsAbs() || parsed.Host == "" || strings.ToLower(parsed.Scheme) != "https" || parsed.User != nil {
		return ""
	}
	host := strings.ToLower(strings.TrimSuffix(strings.TrimSpace(parsed.Hostname()), "."))
	if !isPublicApplyHost(host) {
		return ""
	}
	return parsed.String()
}

var (
	verifyContextRe   = regexp.MustCompile(`(?i)verif|confirm|activat|one[- ]?time|passcode|security code|sign[- ]?in code|login code|access code|\bcode\b|\botp\b|\bpin\b`)
	codeNearKeywordRe = regexp.MustCompile(`(?i)(?:code|passcode|pin|otp|one[- ]?time password)\D{0,60}?\b(\d{4,8})\b`)
	codeBeforeWordRe  = regexp.MustCompile(`(?i)\b(\d{4,8})\b[^\n]{0,40}?(?:is your|verification|security|one[- ]?time|code)`)
	codeWordRe        = regexp.MustCompile(`(?i)\b(?:code|passcode)\b`)
	alnumCodeRe       = regexp.MustCompile(`^[A-Za-z0-9]{6,8}$`)
	urlRe             = regexp.MustCompile(`https?://[^\s"'<>()\[\]]+`)
	verifyLinkRe      = regexp.MustCompile(`(?i)verif|confirm|activat|validat|registration|register|token=|magic|login`)
	tagRe             = regexp.MustCompile(`(?s)<[^>]*>`)
	hrefRe            = regexp.MustCompile(`(?i)href\s*=\s*["']([^"']+)["']`)
)

// extractVerification pulls a one-time code and/or a verification link from a
// message received on the apply inbox. Both are empty when the mail does not
// look like a verification message.
func extractVerification(m inboundApplyMail) (code, link string) {
	return extractVerificationFiltered(m, nil)
}

func extractVerificationFiltered(m inboundApplyMail, linkAllowed func(string) bool) (code, link string) {
	body := m.BodyText
	if strings.TrimSpace(body) == "" {
		body = html.UnescapeString(tagRe.ReplaceAllString(m.BodyHTML, " "))
	}
	text := m.Subject + "\n" + body
	if !verifyContextRe.MatchString(text) {
		return "", ""
	}
	labeled, nearby := alnumCodes(text)
	if labeled != "" {
		code = labeled
	} else if match := codeNearKeywordRe.FindStringSubmatch(text); match != nil {
		code = match[1]
	} else if match := codeBeforeWordRe.FindStringSubmatch(text); match != nil {
		code = match[1]
	} else {
		code = nearby
	}
	candidates := []string{}
	for _, href := range hrefRe.FindAllStringSubmatch(m.BodyHTML, -1) {
		candidates = append(candidates, html.UnescapeString(href[1]))
	}
	candidates = append(candidates, urlRe.FindAllString(body, -1)...)
	for _, candidate := range candidates {
		candidate = strings.TrimRight(candidate, ".,;")
		if safeApplyURL(candidate) == "" || !verifyLinkRe.MatchString(candidate) {
			continue
		}
		lower := strings.ToLower(candidate)
		if strings.Contains(lower, "unsubscribe") || strings.Contains(lower, "privacy") {
			continue
		}
		if linkAllowed != nil && !linkAllowed(candidate) {
			continue
		}
		link = candidate
		break
	}
	return code, link
}

const (
	codeWordReach       = 80
	codeTokenPunctation = `.,;:!?*"'()[]<>` + "\u201c\u201d\u2018\u2019"
)

// alnumCodes finds a 6-8 character code with letters in it, exactly as written
// (sites compare it case-sensitively). labeled follows "code ...:"; nearby is
// on the same line as "code" or alone on a later line. Only a labeled one may
// have no digit: a footer's "LinkedIn" is a mixed-case word too.
func alnumCodes(text string) (labeled, nearby string) {
	words := codeWordRe.FindAllStringIndex(text, -1)
	if len(words) == 0 {
		return "", ""
	}
	for _, word := range words {
		line, _, _ := strings.Cut(text[word[1]:], "\n")
		if colon := strings.IndexByte(line, ':'); colon >= 0 && colon <= codeWordReach {
			if after := strings.Fields(text[word[1]+colon+1:]); len(after) > 0 && isAlnumCode(after[0], true) {
				return trimCodeToken(after[0]), nearby
			}
		}
		at := 0
		for _, token := range strings.Fields(line) {
			if at > codeWordReach || nearby != "" {
				break
			}
			if isAlnumCode(token, false) {
				nearby = trimCodeToken(token)
			}
			at += len(token) + 1
		}
	}
	if nearby != "" {
		return "", nearby
	}
	for line := range strings.Lines(text[words[0][1]:]) {
		if isAlnumCode(line, false) {
			return "", trimCodeToken(line)
		}
	}
	return "", ""
}

func trimCodeToken(token string) string {
	return strings.Trim(strings.TrimSpace(token), codeTokenPunctation)
}

func isAlnumCode(token string, lettersOnly bool) bool {
	token = trimCodeToken(token)
	if !alnumCodeRe.MatchString(token) || !strings.ContainsFunc(token, unicode.IsLetter) {
		return false
	}
	return strings.ContainsFunc(token, unicode.IsDigit) || lettersOnly &&
		strings.ContainsFunc(token[1:], unicode.IsUpper) && strings.ContainsFunc(token, unicode.IsLower)
}

// aiQuestion is one still-empty form field the runner asks the server about.
type aiQuestion struct {
	Key      string   `json:"key"`
	Label    string   `json:"label"`
	Type     string   `json:"type"`
	Options  []string `json:"options"`
	Required bool     `json:"required"`
	// Multiple: any number of the options may be chosen.
	Multiple bool `json:"multiple"`

	// thisJobOnly: the true answer depends on the country of the run's job, so
	// neither the library nor the profile's general answer settles it.
	thisJobOnly bool
}

// aiAnswer is the server's answer; Source "none" means the candidate must answer.
type aiAnswer struct {
	Key      string `json:"key"`
	Answer   string `json:"answer"`
	Source   string `json:"source"`
	Provider string `json:"provider,omitempty"`
}

var (
	nonWordRe          = regexp.MustCompile(`[^a-z0-9]+`)
	nonWordAnyScriptRe = regexp.MustCompile(`[^\p{L}\p{N}]+`)
	sharpNameRe        = regexp.MustCompile(`\b([a-z])#`)
	plusPlusNameRe     = regexp.MustCompile(`\b([a-z])\+\+`)
)

// normalizeQuestion is the key a question is matched and stored under. A label
// in Latin script keeps the a-z key already stored for it; other scripts keep
// their letters, or a Japanese question would have no key at all. "C", "C#"
// and "C++" stay three different words.
func normalizeQuestion(s string) string {
	s = strings.ToLower(s)
	if strings.ContainsAny(s, "#+") {
		s = sharpNameRe.ReplaceAllString(s, "${1}sharp")
		s = plusPlusNameRe.ReplaceAllString(s, "${1}plusplus")
	}
	separator := nonWordRe
	if strings.ContainsFunc(s, func(r rune) bool { return unicode.IsLetter(r) && !unicode.Is(unicode.Latin, r) }) {
		separator = nonWordAnyScriptRe
	}
	return strings.TrimSpace(separator.ReplaceAllString(s, " "))
}

// attestationRe marks questions only the candidate can truthfully answer; the
// server never drafts them. Exact saved factual answers may still apply.
var attestationRe = regexp.MustCompile(`(?i)18 years|age of 18|over 18|criminal|convict|felony|background check|drug (test|screen)|non[- ]?compete|previously (been )?employed|former employee|worked (for|at) .{0,40} before|\brelatives?\b|related to anyone|security clearance|export control|citizen(ship)?|certify|attest|signature|sign your name|acknowledge|pronoun|\brac(?:e|ial)\b|ethnic|hispanic|sexual orientation|transgender`)
var ageRequirementRe = regexp.MustCompile(`(?i)\b(?:at least|over|older than)\s+\d{1,2}\b|\b\d{1,2}\s*(?:years?\s*(?:old|of age)|or\s+(?:older|above))\b|\b(?:how old|your age|years? old|date of birth|birth date|dob|minor)\b`)
var signatureRe = regexp.MustCompile(`(?i)\bsignature\b|\bsign (your|my|full|legal) name\b|\btype (your|my) (full |legal )?name to (sign|certify)\b`)
var certificationRe = regexp.MustCompile(`(?i)\b(certify|attest|acknowledge|affirm|declare)\b|\bi\s+(agree|consent|accept)\b|\bconsent to\b|\bagreement\b`)
var thirdPartyFactRe = regexp.MustCompile(`(?i)\b(reference|referee|referrer|referral|recruiter|manager|supervisor|interviewer|emergency contact|spouse|dependent|parent|guardian)\b`)
var organizationRe = regexp.MustCompile(`(?i)\b(employer|company|organi[sz]ation|school|university|college|institution)\b`)
var contactFactRe = regexp.MustCompile(`(?i)\b(name|email|phone|mobile|website|address|street|city|location)\b`)

func isAttestation(label string) bool {
	return attestationRe.MatchString(label) || ageRequirementRe.MatchString(label)
}

// eeoRe marks personal demographic and health questions: only the candidate's
// own saved answers fill them.
var eeoRe = regexp.MustCompile(`(?i)gender|\bsex\b|veteran|disab|\brac(?:e|ial)\b|ethnic|hispanic|latino|pronoun|sexual orientation|transgender|lgbt|religion\b|religious (?:affiliation|belief|background|practice|identity)|national origin|nationality|country of (?:birth|origin)|place of birth|birthplace|where (?:were|are) you born|marital status|\bmarried\b|domestic partner(?:ship)?|pregnancy (?:status|history)|your pregnancy|\bpregnant\b|accommodation (?:needs?|requests?)|reasonable accommodation|workplace accommodation|genetic (?:information|history|tests?)|family medical history|medical (?:condition|history)|military (?:service|status)|how many children|number of children|parental status|family status`)

// demographicQuestion also covers the forms' own headings for these questions.
func demographicQuestion(label string) bool {
	return eeoRe.MatchString(label) || demographicHeadingRe.MatchString(label)
}

var demographicHeadingRe = regexp.MustCompile(`(?i)\beeo\b|equal employment|self[- ]?identif|demographic|military|armed forces`)

var personalFactRe = regexp.MustCompile(`(?i)sponsor(ship)?|\bvisa\b|immigration|work permit|work authori[sz]|authorized to work|authorised to work|eligible to work|right to work|legally permitted to work|relocat|\bsalary\b|\bcompensation\b|\bpay\b|notice period|availability|available to (work|start)|start date|earliest start|when can you (start|begin)|how soon can you (start|begin)|preferred (first )?name|how did you (hear|find|learn|discover)|where did you (hear|find|see)|referr|\bsource\b|years? of experience|how many years|number of years|\bdegree\b|\beducation\b|\bcertifications?\b|\blicen[cs]e\b|\bgpa\b|grade point average|\b(?:which|what) languages? (?:do|can) you (?:speak|write|know)\b|\b(?:your|native|first) language\b|why did you leave|reason for leaving`)
var candidateIdentityRe = regexp.MustCompile(`(?i)\b(?:your|full|legal|first|last|middle|preferred) (?:full |legal )?name\b|\b(?:your|home|personal|mailing|current) (?:home )?(?:address|city|state|province|country|location|phone|email)\b|\b(?:phone number|email address|city of residence|where do you (?:live|reside)|linkedin (?:profile|url)|github (?:profile|url)|portfolio (?:url|link))\b|^(?:name|email|phone|address|city|location)$`)
var eligibilityAndScheduleRe = regexp.MustCompile(`(?i)\b(?:can|may) you legally work\b|\blegally (?:able|allowed) to work\b|\bwork eligibility\b|\b(?:willing|able|available) to travel\b|\b(?:can|could) you travel\b|\b(?:how much|how often|how frequently|what percentage of) travel\b|\btravel (?:for work|up to|requirements?|availability|percentage|frequency)\b|\bcommut(?:e|ing)\b|\b(?:your|which|what) time zones?\b|\btime zones? (?:can|are|do) you\b|\bwork hours\b|\bshifts? can you work\b|\bshifts? per week\b|\bshift (?:availability|schedule|hours)\b|\b(?:remote|hybrid|on[- ]site) (?:schedule|arrangement|availability|preference)\b|\bwork (?:schedule|arrangement|preference)\b`)
var reversedFactRe = regexp.MustCompile(`(?i)\b(no|not|never|without|unwilling|unable|cannot|can't|won't|don't|doesn't)\b`)
var currentPayRe = regexp.MustCompile(`(?i)\b(current|previous|prior|past|last|historical|present)\b.{0,30}\b(salary|compensation|pay)\b|\b(salary|compensation|pay) history\b`)
var profileFieldPrefixRe = regexp.MustCompile(`^(?:(?:what is|what s|what are) your |please (?:enter|provide) (?:your )?|(?:enter|provide) (?:your )?|your |applicant |candidate )`)
var salaryExpectationFieldRe = regexp.MustCompile(`^(?:(?:desired|expected|target|requested|minimum) (?:base )?(?:salary|compensation|pay)|(?:salary|compensation|pay) (?:expectations?|requirements?|range))$`)
var relocationQuestionRe = regexp.MustCompile(`^(?:are|would|will|can|could|do) you (?:(?:willing|able|open|prepared) to |agree to |plan to |intend to )?relocate\b|^(?:are|would) you open to relocation\b`)
var personalYesNoQuestionRe = regexp.MustCompile(`^(?:have|has|do|does|did|are|is|were|was|will|would|can|could) you(?: |$)`)
var openExperiencePromptRe = regexp.MustCompile(`^(?:can|could|would) you (?:describe|explain|share|outline|summarize)(?: |$)|^(?:can|could|would) you tell us about(?: |$)`)
var embeddedYesNoQuestionRe = regexp.MustCompile(`(?:if|whether) you (?:have|can|are|will|would|do|did)(?: |$)`)

func personalYesNoQuestion(label string) bool {
	normalized := normalizeQuestion(label)
	return embeddedYesNoQuestionRe.MatchString(normalized) ||
		(personalYesNoQuestionRe.MatchString(normalized) && !openExperiencePromptRe.MatchString(normalized))
}

var confirmFieldRe = regexp.MustCompile(`^(?:please )?(?:confirm|verify|re ?enter|re ?type|repeat) | (?:again|confirm|confirmation)$`)

// emailFieldLabel is the email field or its "Confirm your email" twin, which
// takes the same address.
func emailFieldLabel(label string) bool {
	return profileFieldLabel(confirmFieldRe.ReplaceAllString(label, ""), "email", "email address", "contact email", "best email")
}

func profileFieldLabel(label string, fields ...string) bool {
	label = profileFieldPrefixRe.ReplaceAllString(label, "")
	for _, field := range fields {
		if label == field {
			return true
		}
	}
	return false
}

func hasUnresolvedTemplateFields(value string) bool {
	return strings.Contains(value, "[[") || strings.Contains(value, "]]") ||
		strings.Contains(value, "{{") || strings.Contains(value, "}}") ||
		firstBracketPlaceholder(value) != ""
}

var (
	placeholderHTMLCommentRe = regexp.MustCompile(`(?s)<!--.*?-->`)
	placeholderHTMLBlockRe   = regexp.MustCompile(`(?is)<(?:style|script)\b.*?</(?:style|script)\s*>`)
	placeholderHTMLTagRe     = regexp.MustCompile(`</?[A-Za-z][^<>]*>`)
	placeholderMarkdownRe    = regexp.MustCompile(`!?\[[^\[\]\n]+\]\([^()\n]*\)`)
	bracketPlaceholderRe     = regexp.MustCompile(`\[([^\[\]\n]{1,120})\]`)
)

// bracketPlaceholderExceptions are editorial brackets that are finished text.
var bracketPlaceholderExceptions = map[string]bool{
	"sic": true, "sic!": true, "emphasis added": true, "emphasis mine": true,
}

// firstBracketPlaceholder returns the first single-bracket template slot such
// as "[Company Name]" or "[specific field or industry]" that an AI draft or a
// starter left unfilled, or "". It is the rule the cover-letter editor shows
// (linear-learn letterPlaceholders.ts) and skips bracket use that is finished
// text: markdown links, HTML comments/tags/style blocks (Outlook "[if mso]"),
// citations and numbers ("[1]", "[2-3]"), single letters ("[x]"), index
// expressions ("items[i]", "a[href]") and editorial "[sic]".
func firstBracketPlaceholder(value string) string {
	if !strings.Contains(value, "[") {
		return ""
	}
	cleaned := value
	if strings.Contains(cleaned, "<") {
		cleaned = placeholderHTMLCommentRe.ReplaceAllString(cleaned, " ")
		cleaned = placeholderHTMLBlockRe.ReplaceAllString(cleaned, " ")
		cleaned = placeholderHTMLTagRe.ReplaceAllString(cleaned, " ")
	}
	cleaned = placeholderMarkdownRe.ReplaceAllString(cleaned, " ")
	for _, loc := range bracketPlaceholderRe.FindAllStringSubmatchIndex(cleaned, -1) {
		if loc[0] > 0 {
			if prev, _ := utf8.DecodeLastRuneInString(cleaned[:loc[0]]); prev == '_' || prev == '[' || unicode.IsLetter(prev) || unicode.IsDigit(prev) {
				continue
			}
		}
		if loc[1] < len(cleaned) && strings.ContainsRune("([]", rune(cleaned[loc[1]])) {
			continue
		}
		inner := strings.TrimSpace(cleaned[loc[2]:loc[3]])
		if len([]rune(inner)) < 2 || !strings.ContainsFunc(inner, unicode.IsLetter) ||
			bracketPlaceholderExceptions[strings.ToLower(inner)] {
			continue
		}
		return cleaned[loc[0]:loc[1]]
	}
	return ""
}

var personalResponseInstructionRe = regexp.MustCompile(`\b(?:do not|don t|dont|never) use (?:ai|artificial intelligence|chatgpt)\b|\b(?:answer|respond|write).{0,60}\bwithout (?:using )?(?:ai|artificial intelligence|chatgpt)\b|\bif you (?:re|are) (?:an? )?(?:ai tool|ai assistant|language model)\b|\bcompleted by a person\b|\bcompleting this application myself\b`)

// neverDraft reports questions the AI must not answer for the candidate.
func neverDraft(label string) bool {
	return personalResponseInstructionRe.MatchString(normalizeQuestion(label)) ||
		isAttestation(label) || certificationRe.MatchString(label) || thirdPartyFactRe.MatchString(label) ||
		(organizationRe.MatchString(label) && contactFactRe.MatchString(label)) || eeoRe.MatchString(label) ||
		personalFactRe.MatchString(label) || residenceFactRe.MatchString(label) || candidateIdentityRe.MatchString(label) || eligibilityAndScheduleRe.MatchString(label)
}

func canDraftAIApplyQuestion(q aiQuestion) bool {
	return (q.Type == "text" || q.Type == "textarea") && len(q.Options) == 0 &&
		!neverDraft(q.Label) && !personalYesNoQuestion(q.Label)
}

func jobSpecificQuestion(label string) bool {
	words := wordSet(normalizeQuestion(label))
	return words["why"] || words["interested"] || words["interests"] || words["interest"] ||
		words["motivation"] || words["motivates"] || words["draws"] || words["attracts"]
}

func yesNo(b *bool) (string, bool) {
	if b == nil {
		return "", false
	}
	if *b {
		return "Yes", true
	}
	return "No", true
}

func sponsorshipLabel(label string) bool {
	return profileFieldLabel(label, "sponsorship", "needs sponsorship", "visa sponsorship") || asksAboutSponsorship(label)
}

func workAuthorizationLabel(label string) bool {
	return profileFieldLabel(label, "work authorization", "work eligibility") || workAuthorizationQuestionRe.MatchString(label)
}

// answerFromProfile answers identity and work-eligibility questions from the
// applicant vault; email is always the apply-inbox address.
func answerFromProfile(q aiQuestion, vault *ApplicantProfile, coverLetter string) (string, bool) {
	if vault == nil {
		return "", false
	}
	// Facts the candidate saved in the vault for exactly these fields. They sit
	// ahead of the attestation guard, which keeps the AI and fuzzy matches off
	// the same topics; a signature or certification never reaches them.
	isSigOrCert := signatureRe.MatchString(q.Label) || certificationRe.MatchString(q.Label)
	if !isSigOrCert {
		if answer, ok, handled := answerSavedFact(q, normalizeQuestion(q.Label), vault); handled {
			return answer, ok
		}
	}
	if isSigOrCert || thirdPartyFactRe.MatchString(q.Label) || (organizationRe.MatchString(q.Label) && contactFactRe.MatchString(q.Label)) || (isAttestation(q.Label) && !eeoRe.MatchString(q.Label)) {
		return "", false
	}
	label := normalizeQuestion(q.Label)
	first, last := splitName(vault.FullName)
	nonEmpty := func(s string) (string, bool) { return s, strings.TrimSpace(s) != "" }
	// Self-identification questions take only the candidate's own saved answer.
	if eeoRe.MatchString(label) {
		switch {
		case profileFieldLabel(label, "gender", "gender identity"):
			return nonEmpty(vault.Gender)
		case profileFieldLabel(label, "veteran status", "protected veteran status", "are you a veteran"):
			return nonEmpty(vault.VeteranStatus)
		case profileFieldLabel(label, "disability status", "do you have a disability"):
			return nonEmpty(vault.DisabilityStatus)
		case profileFieldLabel(label, "race", "ethnicity", "race ethnicity", "race and ethnicity", "race or ethnicity",
			"ethnic background", "ethnic origin", "racial ethnic background", "race ethnic background"):
			return nonEmpty(vault.RaceEthnicity)
		case profileFieldLabel(label, "sexual orientation"):
			return nonEmpty(vault.SexualOrientation)
		case profileFieldLabel(label, "transgender", "are you transgender", "do you identify as transgender",
			"transgender identity", "transgender status"):
			return nonEmpty(vault.Transgender)
		case profileFieldLabel(label, "nationality"):
			return nonEmpty(vault.Nationality)
		}
		return "", false
	}
	switch {
	case profileFieldLabel(label, "cover letter", "cover letter text"):
		if hasUnresolvedTemplateFields(coverLetter) {
			return "", false
		}
		return nonEmpty(coverLetter)
	case profileFieldLabel(label, "preferred name", "preferred first name"):
		return "", false
	case profileFieldLabel(label, "first name", "given name", "legal first name"):
		return nonEmpty(first)
	case profileFieldLabel(label, "last name", "family name", "surname", "legal last name"):
		return nonEmpty(last)
	case profileFieldLabel(label, "full name", "legal name", "name"):
		return nonEmpty(vault.FullName)
	case emailFieldLabel(label):
		return nonEmpty(vault.ApplyInboxAddress)
	case profileFieldLabel(label, "phone", "mobile", "phone number", "telephone number", "contact phone", "contact number", "best phone"):
		return nonEmpty(vault.Phone)
	case profileFieldLabel(label, "linkedin", "linkedin profile", "linkedin profile url", "linkedin url"):
		return nonEmpty(vault.LinkedInURL)
	case profileFieldLabel(label, "github", "github profile", "github profile url", "github url"):
		return nonEmpty(vault.GitHubURL)
	case profileFieldLabel(label, "portfolio", "portfolio url", "portfolio link"):
		return nonEmpty(vault.PortfolioURL)
	case profileFieldLabel(label, "website", "personal website", "website url", "personal site", "personal url"):
		return nonEmpty(firstNonBlank(vault.PortfolioURL, vault.GitHubURL))
	case sponsorshipLabel(label):
		if reversedFactRe.MatchString(q.Label) {
			return "", false
		}
		// Needing none at home says nothing about a country they cannot work in.
		if countries := workCountries(vault); len(countries) > 0 && vault.NeedsSponsorship != nil && !*vault.NeedsSponsorship {
			if _, ok, handled := workAuthorizationForCountries(label, countries); handled && !ok {
				return "", false
			}
		}
		return yesNo(vault.NeedsSponsorship)
	case workAuthorizationLabel(label):
		if reversedFactRe.MatchString(q.Label) {
			return "", false
		}
		// A question naming a place answers from the candidate's countries.
		if answer, ok, handled := workAuthorizationForCountries(label, workCountries(vault)); handled {
			return answer, ok
		}
		return yesNo(vault.WorkAuthorized)
	case profileFieldLabel(label, "relocation", "willing to relocate") || relocationQuestionRe.MatchString(label):
		if reversedFactRe.MatchString(q.Label) {
			return "", false
		}
		return yesNo(vault.WillingToRelocate)
	case salaryExpectationFieldRe.MatchString(profileFieldPrefixRe.ReplaceAllString(label, "")):
		if currentPayRe.MatchString(q.Label) {
			return "", false
		}
		return nonEmpty(vault.SalaryExpectation)
	case profileFieldLabel(label, "address", "street address", "address line", "address line 1", "mailing address", "home address"):
		return nonEmpty(vault.Address)
	case profileFieldLabel(label, "address line 2", "apartment", "apt", "apartment suite", "apt suite", "suite", "unit", "apartment suite unit"):
		return nonEmpty(vault.AddressLine2)
	case profileFieldLabel(label, "city", "current city", "city of residence", "town", "city town"):
		location := normalizeQuestion(vault.Location)
		if vault.City == "" && (location == "remote" || strings.HasPrefix(location, "remote ") ||
			location == "anywhere" || location == "worldwide" || location == "global") {
			return "", false
		}
		return nonEmpty(firstNonBlank(vault.City, vault.Location))
	case profileFieldLabel(label, "location", "current location", "place of residence") || label == "where are you based":
		return nonEmpty(vault.Location)
	case profileFieldLabel(label, "state", "province", "state province", "state or province", "region", "state region", "county"):
		return nonEmpty(vault.Region)
	case profileFieldLabel(label, "zip", "zip code", "zipcode", "postal code", "postcode", "post code", "zip postal code", "postal zip code"):
		return nonEmpty(vault.PostalCode)
	case profileFieldLabel(label, "country", "country of residence", "current country", "country region", "country territory"):
		return nonEmpty(vault.Country)
	}
	if answer, handled := answerResidence(label, vault); handled {
		return nonEmpty(answer)
	}
	if answer, ok := answerFromEnrichmentMetadata(label, vault); ok {
		return answer, true
	}
	return "", false
}

func firstNonBlank(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}

// pickOption maps a free answer onto one of a select/radio's options; "" when
// nothing matches with confidence.
func pickOption(answer string, options []string) string {
	if len(options) == 0 {
		return answer
	}
	if picked, tied := equalOption(answer, options); picked != "" || tied {
		return picked
	}
	a := normalizeQuestion(answer)
	if a == "" {
		return ""
	}
	if picked := pickPlaceOption(answer, options); picked != "" {
		return picked
	}
	return pickOptionMatch(a, options)
}

// equalOption is the option written like the answer, else the only one with the
// same words. tied reports several of those ("<5" and "5+" for "5"), where any
// pick would be a guess.
func equalOption(answer string, options []string) (picked string, tied bool) {
	written := strings.TrimSpace(answer)
	for _, o := range options {
		if written != "" && strings.EqualFold(strings.TrimSpace(o), written) {
			return o, false
		}
	}
	key := normalizeQuestion(answer)
	for _, o := range options {
		if key == "" || normalizeQuestion(o) != key {
			continue
		}
		if picked == "" {
			picked = o
		} else if !strings.EqualFold(strings.TrimSpace(o), strings.TrimSpace(picked)) {
			return "", true
		}
	}
	return picked, false
}

var choiceSeparators = []*regexp.Regexp{
	regexp.MustCompile(`[\n;]`), regexp.MustCompile(`,`), regexp.MustCompile(`(?i)\band\b`),
}

// choiceParts splits an answer that names several options, keeping one that
// has a separator in its own name ("Research and Development") whole.
func choiceParts(answer string, options []string, separators []*regexp.Regexp) []string {
	answer = strings.TrimSpace(answer)
	if answer == "" {
		return nil
	}
	if picked, _ := equalOption(answer, options); picked != "" || len(separators) == 0 {
		return []string{answer}
	}
	var parts []string
	for _, part := range separators[0].Split(answer, -1) {
		parts = append(parts, choiceParts(part, options, separators[1:])...)
	}
	return parts
}

// pickOptions maps an answer onto a "select all that apply" question: every
// option it names, one per line. A part that names none makes the whole answer
// incomplete, so "" leaves the question to the candidate.
func pickOptions(answer string, options []string) string {
	parts := choiceParts(answer, options, choiceSeparators)
	if len(parts) < 2 {
		return pickOption(answer, options)
	}
	picked := make([]string, 0, len(parts))
	for _, part := range parts {
		option := pickOption(part, options)
		if option == "" {
			return ""
		}
		if !slices.Contains(picked, option) {
			picked = append(picked, option)
		}
	}
	return strings.Join(picked, "\n")
}

// takesSeveral: a group of checkboxes, unless it is a yes/no question. Older
// extensions mark one only by its type.
func takesSeveral(q aiQuestion) bool {
	yesNo := len(q.Options) <= 2 && slices.ContainsFunc(q.Options, func(o string) bool { return normalizeQuestion(o) == "yes" })
	return (q.Multiple || q.Type == "checkbox") && len(q.Options) > 1 && !yesNo
}

var (
	dateFieldLayouts = []string{
		time.DateOnly, "2006/1/2", "January 2, 2006", "January 2 2006", "Jan 2, 2006", "Jan 2 2006", "2 January 2006", "2 Jan 2006",
	}
	numericDateRe = regexp.MustCompile(`^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$`)
	numberRe      = regexp.MustCompile(`\d[\d,.]*`)
	plainNumberRe = regexp.MustCompile(`^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$`)
	// ambiguousNumberRe is 120.000: a decimal or a thousands separator.
	ambiguousNumberRe = regexp.MustCompile(`^\d{2,3}\.\d{3}$`)
	numberUnitRe      = regexp.MustCompile(`(?i)^\s*[km]\b`)
)

// dateFieldAnswer writes a date as yyyy-mm-dd, the only text a browser date
// field keeps, or "" when the answer is not one certain date (03/04/2027).
func dateFieldAnswer(answer string) string {
	answer = strings.TrimSpace(answer)
	for _, layout := range dateFieldLayouts {
		if d, err := time.Parse(layout, answer); err == nil {
			return d.Format(time.DateOnly)
		}
	}
	match := numericDateRe.FindStringSubmatch(answer)
	if match == nil {
		return ""
	}
	monthFirst, monthErr := time.Parse("1/2/2006", match[1]+"/"+match[2]+"/"+match[3])
	dayFirst, dayErr := time.Parse("2/1/2006", match[1]+"/"+match[2]+"/"+match[3])
	switch {
	case monthErr == nil && (dayErr != nil || dayFirst.Equal(monthFirst)):
		return monthFirst.Format(time.DateOnly)
	case dayErr == nil && monthErr != nil:
		return dayFirst.Format(time.DateOnly)
	}
	return ""
}

// numberFieldAnswer keeps the digits of an answer that states one number
// ("120,000 USD", "8 years"), or "" for a range, "120k" or no number.
func numberFieldAnswer(answer string) string {
	found := numberRe.FindAllStringIndex(answer, -1)
	if len(found) != 1 {
		return ""
	}
	before, number, after := answer[:found[0][0]], strings.TrimRight(answer[found[0][0]:found[0][1]], ".,"), answer[found[0][1]:]
	if strings.HasSuffix(before, "-") || numberUnitRe.MatchString(after) ||
		!plainNumberRe.MatchString(number) || ambiguousNumberRe.MatchString(number) {
		return ""
	}
	return strings.ReplaceAll(number, ",", "")
}

// fieldAnswer is the answer as the form field takes it, or "" when the field
// would drop it.
func fieldAnswer(q aiQuestion, answer string) string {
	switch {
	case len(q.Options) > 0 && takesSeveral(q):
		return pickOptions(answer, q.Options)
	case len(q.Options) > 0:
		return pickOption(answer, q.Options)
	case q.Type == "date":
		return dateFieldAnswer(answer)
	case q.Type == "number":
		return numberFieldAnswer(answer)
	}
	return answer
}

var errSecretsUnavailable = errors.New("secure credential storage is not configured on this server")
