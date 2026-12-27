package jobs

import (
	"html"
	"regexp"
	"strings"
	"unicode"
)

var (
	verifyContextRe   = regexp.MustCompile(`(?i)verif|confirm|activat|one[- ]?time|passcode|security code|sign[- ]?in code|login code|access code|\bcode\b|\botp\b|\bpin\b`)
	codeNearKeywordRe = regexp.MustCompile(`(?i)(?:code|passcode|pin|otp|one[- ]?time password)\D{0,60}?\b(\d{4,8})\b`)
	codeBeforeWordRe  = regexp.MustCompile(`(?i)\b(\d{4,8})\b[^\n]{0,40}?(?:is your|verification|security|one[- ]?time|code)`)
	codeWordRe        = regexp.MustCompile(`(?i)\b(?:code|passcode)\b`)
	digitCodeRe       = regexp.MustCompile(`^(?:\d{5,8}|[03-9]\d{3}|1[0-8]\d{2}|2[1-9]\d{2})$`)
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
			after := strings.Fields(text[word[1]+colon+1:])
			if len(after) > 0 && isAlnumCode(after[0], true) && !holdsCode(line[:colon]) {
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

// holdsCode reports a code already given before the colon, which then labels
// something else ("Your code is 482913. Request ID: 7F3A9C2B"). A number inside
// the label is not one ("code for job 12345: aB3dE5fG").
func holdsCode(text string) bool {
	previous := "is"
	for _, token := range strings.Fields(text) {
		given := previous == "is" || strings.HasSuffix(token, ".")
		if given && (isAlnumCode(token, false) || digitCodeRe.MatchString(trimCodeToken(token))) {
			return true
		}
		previous = strings.ToLower(token)
	}
	return false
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
