package jobs

import (
	"crypto/rand"
	"errors"
	"html"
	"math/big"
	"net/url"
	"regexp"
	"strings"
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
	alnumCodeRe       = regexp.MustCompile(`(?i)(?:code|passcode)\W{0,20}\b([A-Z0-9]{6,8})\b`)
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
	if match := codeNearKeywordRe.FindStringSubmatch(text); match != nil {
		code = match[1]
	} else if match := codeBeforeWordRe.FindStringSubmatch(text); match != nil {
		code = match[1]
	} else if match := alnumCodeRe.FindStringSubmatch(text); match != nil && strings.ContainsAny(match[1], "0123456789") {
		code = strings.ToUpper(match[1])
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

// aiQuestion is one still-empty form field the runner asks the server about.
type aiQuestion struct {
	Key      string   `json:"key"`
	Label    string   `json:"label"`
	Type     string   `json:"type"`
	Options  []string `json:"options"`
	Required bool     `json:"required"`
}

// aiAnswer is the server's answer; Source "none" means the candidate must answer.
type aiAnswer struct {
	Key      string `json:"key"`
	Answer   string `json:"answer"`
	Source   string `json:"source"`
	Provider string `json:"provider,omitempty"`
}

var nonWordRe = regexp.MustCompile(`[^a-z0-9]+`)

func normalizeQuestion(s string) string {
	return strings.TrimSpace(nonWordRe.ReplaceAllString(strings.ToLower(s), " "))
}

// attestationRe marks questions only the candidate can truthfully answer; the
// server never drafts them. Exact saved factual answers may still apply.
var attestationRe = regexp.MustCompile(`(?i)18 years|age of 18|over 18|criminal|convict|felony|background check|drug (test|screen)|non[- ]?compete|previously (been )?employed|former employee|worked (for|at) .{0,40} before|relative|related to anyone|security clearance|export control|citizen(ship)?|certify|attest|signature|sign your name|acknowledge|pronoun|race|ethnic|hispanic|sexual orientation|transgender`)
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
var eeoRe = regexp.MustCompile(`(?i)gender|sex\b|veteran|disab|race|ethnic|hispanic|latino|pronoun|sexual orientation|transgender|lgbt|religion\b|religious (?:affiliation|belief|background|practice|identity)|national origin|nationality|country of (?:birth|origin)|place of birth|birthplace|where (?:were|are) you born|marital status|\bmarried\b|domestic partner(?:ship)?|pregnancy (?:status|history)|your pregnancy|\bpregnant\b|accommodation (?:needs?|requests?)|reasonable accommodation|workplace accommodation|genetic (?:information|history|tests?)|family medical history|medical (?:condition|history)|military (?:service|status)|how many children|number of children|parental status|family status`)

var personalFactRe = regexp.MustCompile(`(?i)sponsor(ship)?|\bvisa\b|immigration|work permit|work authori[sz]|authorized to work|authorised to work|eligible to work|right to work|legally permitted to work|relocat|\bsalary\b|\bcompensation\b|\bpay\b|notice period|availability|available to (work|start)|start date|earliest start|when can you (start|begin)|how soon can you (start|begin)|preferred (first )?name|how did you (hear|find|learn|discover)|where did you (hear|find|see)|referr|\bsource\b|years? of experience|how many years|number of years|\bdegree\b|\beducation\b|\bcertifications?\b|\blicen[cs]e\b|\bgpa\b|grade point average|\b(?:which|what) languages? (?:do|can) you (?:speak|write|know)\b|\b(?:your|native|first) language\b|why did you leave|reason for leaving`)
var candidateIdentityRe = regexp.MustCompile(`(?i)\b(?:your|full|legal|first|last|middle|preferred) (?:full |legal )?name\b|\b(?:your|home|personal|mailing|current) (?:home )?(?:address|city|state|province|country|location|phone|email)\b|\b(?:phone number|email address|city of residence|where do you (?:live|reside)|linkedin (?:profile|url)|github (?:profile|url)|portfolio (?:url|link))\b|^(?:name|email|phone|address|city|location)$`)
var eligibilityAndScheduleRe = regexp.MustCompile(`(?i)\b(?:can|may) you legally work\b|\blegally (?:able|allowed) to work\b|\bwork eligibility\b|\b(?:willing|able|available) to travel\b|\b(?:can|could) you travel\b|\b(?:how much|how often|how frequently|what percentage of) travel\b|\btravel (?:for work|up to|requirements?|availability|percentage|frequency)\b|\bcommut(?:e|ing)\b|\b(?:your|which|what) time zones?\b|\btime zones? (?:can|are|do) you\b|\bwork hours\b|\bshifts? can you work\b|\bshifts? per week\b|\bshift (?:availability|schedule|hours)\b|\b(?:remote|hybrid|on[- ]site) (?:schedule|arrangement|availability|preference)\b|\bwork (?:schedule|arrangement|preference)\b`)
var reversedFactRe = regexp.MustCompile(`(?i)\b(no|not|never|without|unwilling|unable|cannot|can't|won't|don't|doesn't)\b`)
var currentPayRe = regexp.MustCompile(`(?i)\b(current|previous|prior|past|last|historical|present)\b.{0,30}\b(salary|compensation|pay)\b|\b(salary|compensation|pay) history\b`)
var profileFieldPrefixRe = regexp.MustCompile(`^(?:(?:what is|what s|what are) your |please (?:enter|provide) (?:your )?|(?:enter|provide) (?:your )?|your |applicant |candidate )`)
var salaryExpectationFieldRe = regexp.MustCompile(`^(?:(?:desired|expected|target|requested|minimum) (?:base )?(?:salary|compensation|pay)|(?:salary|compensation|pay) (?:expectations?|requirements?|range))$`)
var sponsorshipQuestionRe = regexp.MustCompile(`^(?:will|do|would|are) you.{0,50}\b(?:require|need) (?:visa |work |employment )?sponsor(?:ship)?\b|^(?:will|do|would) you need (?:your |an? )?employer to sponsor you\b`)
var workAuthorizationQuestionRe = regexp.MustCompile(`^(?:are|were) you (?:currently |legally )?(?:authorized|authorised|eligible) to work\b|^can you legally work\b|^do you have (?:the )?right to work\b`)
var relocationQuestionRe = regexp.MustCompile(`^(?:are|would|will|can|could|do) you (?:(?:willing|able|open|prepared) to |agree to |plan to |intend to )?relocate\b|^(?:are|would) you open to relocation\b`)
var personalYesNoQuestionRe = regexp.MustCompile(`^(?:have|has|do|does|did|are|is|were|was|will|would|can|could) you(?: |$)`)
var openExperiencePromptRe = regexp.MustCompile(`^(?:can|could|would) you (?:describe|explain|share|outline|summarize)(?: |$)|^(?:can|could|would) you tell us about(?: |$)`)
var embeddedYesNoQuestionRe = regexp.MustCompile(`(?:if|whether) you (?:have|can|are|will|would|do|did)(?: |$)`)

func personalYesNoQuestion(label string) bool {
	normalized := normalizeQuestion(label)
	return embeddedYesNoQuestionRe.MatchString(normalized) ||
		(personalYesNoQuestionRe.MatchString(normalized) && !openExperiencePromptRe.MatchString(normalized))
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
		personalFactRe.MatchString(label) || candidateIdentityRe.MatchString(label) || eligibilityAndScheduleRe.MatchString(label)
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

func validExactAnswerKey(answer Answer) (string, bool) {
	key := normalizeQuestion(answer.Question)
	return key, key != "" && strings.TrimSpace(answer.Answer) != "" && !hasUnresolvedTemplateFields(answer.Answer)
}

func indexExactAnswers(answers []Answer) map[string]string {
	index := make(map[string]string, len(answers))
	for _, answer := range answers {
		key, valid := validExactAnswerKey(answer)
		if !valid {
			continue
		}
		if _, found := index[key]; !found {
			index[key] = answer.Answer
		}
	}
	return index
}

func exactAnswerFromIndex(q aiQuestion, index map[string]string) (string, bool) {
	if signatureRe.MatchString(q.Label) || certificationRe.MatchString(q.Label) {
		return "", false
	}
	answer, found := index[normalizeQuestion(q.Label)]
	return answer, found
}

// answerFromLibrary matches a question against the candidate's saved answers.
func answerFromLibrary(q aiQuestion, answers []Answer) (string, bool) {
	if signatureRe.MatchString(q.Label) || certificationRe.MatchString(q.Label) {
		return "", false
	}
	target := normalizeQuestion(q.Label)
	if target == "" {
		return "", false
	}
	targetWords := wordSet(target)
	best, bestScore := "", 0.0
	strict := neverDraft(q.Label) || personalYesNoQuestion(q.Label) || jobSpecificQuestion(q.Label)
	for _, a := range answers {
		candidate := normalizeQuestion(a.Question)
		if candidate == "" || strings.TrimSpace(a.Answer) == "" || hasUnresolvedTemplateFields(a.Answer) {
			continue
		}
		if candidate == target {
			return a.Answer, true
		}
		if strict {
			continue
		}
		score := jaccard(targetWords, wordSet(candidate))
		if len(candidate) >= 12 && (strings.Contains(target, candidate) || strings.Contains(candidate, target)) {
			score = max(score, 0.8)
		}
		if score > bestScore {
			best, bestScore = a.Answer, score
		}
	}
	if bestScore >= 0.6 {
		return best, true
	}
	return "", false
}

func wordSet(s string) map[string]bool {
	out := map[string]bool{}
	for _, w := range strings.Fields(s) {
		if len(w) > 2 {
			out[w] = true
		}
	}
	return out
}

func jaccard(a, b map[string]bool) float64 {
	if len(a) == 0 || len(b) == 0 {
		return 0
	}
	inter := 0
	for w := range a {
		if b[w] {
			inter++
		}
	}
	return float64(inter) / float64(len(a)+len(b)-inter)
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
	case profileFieldLabel(label, "first name", "given name"):
		return nonEmpty(first)
	case profileFieldLabel(label, "last name", "family name", "surname"):
		return nonEmpty(last)
	case profileFieldLabel(label, "full name", "legal name", "name"):
		return nonEmpty(vault.FullName)
	case profileFieldLabel(label, "email", "email address", "contact email", "best email"):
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
	case profileFieldLabel(label, "sponsorship", "needs sponsorship", "visa sponsorship") || sponsorshipQuestionRe.MatchString(label):
		if reversedFactRe.MatchString(q.Label) {
			return "", false
		}
		return yesNo(vault.NeedsSponsorship)
	case profileFieldLabel(label, "work authorization", "work eligibility") || workAuthorizationQuestionRe.MatchString(label):
		if reversedFactRe.MatchString(q.Label) {
			return "", false
		}
		// A question naming a place answers from the candidate's countries.
		if answer, ok, handled := workAuthorizationForCountries(label, vault.AuthorizedCountries); handled {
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
	if answer, ok := answerFromEnrichmentMetadata(label, vault); ok {
		return answer, true
	}
	return "", false
}

func splitName(full string) (first, last string) {
	parts := strings.Fields(full)
	if len(parts) == 0 {
		return "", ""
	}
	if len(parts) == 1 {
		return parts[0], ""
	}
	return parts[0], strings.Join(parts[1:], " ")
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
	a := normalizeQuestion(answer)
	if a == "" {
		return ""
	}
	for _, o := range options {
		if normalizeQuestion(o) == a {
			return o
		}
	}
	return pickOptionMatch(a, options)
}

var errSecretsUnavailable = errors.New("secure credential storage is not configured on this server")
