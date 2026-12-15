package jobs

import (
	"net/url"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/LinearBits/linear-job/internal/applymail"
)

// Length caps for free-text/array inputs across the assisted auto-apply
// surface. These are generous enough for legitimate use (long cover
// letters, long free-text answers) while still bounding storage/LLM-prompt
// size against pathological input.
const (
	maxShortFieldLen  = 200  // names, urls, single-line profile fields
	maxLongFieldLen   = 2000 // free-text answers, questions
	maxCoverLetterLen = 20000
	maxTitleLen       = 200
	maxReasonLen      = 500
	maxPrefArrayItems = 50
	maxPrefItemLen    = 100
)

// clampLen truncates s to max runes, leaving it unchanged if already short
// enough. Used for fields we choose to trim-and-accept rather than reject.
func clampLen(s string, max int) string {
	return applymail.ClampLen(s, max)
}

// clampSlice caps both the number of items and the length of each item in a
// free-text string array (e.g. apply-preferences titles/locations).
func clampSlice(items []string, maxItems, maxItemLen int) []string {
	if len(items) > maxItems {
		items = items[:maxItems]
	}
	out := make([]string, len(items))
	for i, v := range items {
		out[i] = clampLen(v, maxItemLen)
	}
	return out
}

// tooLong reports whether s holds more than max runes. Free text a person typed
// is refused rather than clamped, so a save never quietly drops their words.
func tooLong(s string, max int) bool {
	return len(s) > max && utf8.RuneCountInString(s) > max
}

// unfinishedTemplateMessage names what still has to be replaced in a draft
// that hasUnresolvedTemplateFields refused, in words the editor can act on.
func unfinishedTemplateMessage(value string) string {
	if !strings.Contains(value, "[[") && !strings.Contains(value, "{{") {
		if slot := firstBracketPlaceholder(value); slot != "" {
			return "Replace " + slot + " with your own words before saving."
		}
	}
	return "Fill in every [[detail]] with your own words before saving."
}

var profileEmailRe = regexp.MustCompile(`^[^\s@]+@[^\s@]+\.[^\s@]+$`)

// validProfileEmail is the shape autofill can paste into an email field.
func validProfileEmail(value string) bool {
	return profileEmailRe.MatchString(value)
}

// normalizeProfileURL returns value as an http(s) address autofill can paste
// into a link field, adding https:// to a bare "linkedin.com/in/you". It
// reports false for anything else (other schemes, spaces, no dotted host).
func normalizeProfileURL(value string) (string, bool) {
	if value == "" {
		return "", true
	}
	if strings.ContainsAny(value, " \t\r\n") {
		return value, false
	}
	candidate := value
	if !profileURLSchemeRe.MatchString(candidate) {
		candidate = "https://" + candidate
	}
	u, err := url.Parse(candidate)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || !strings.Contains(u.Hostname(), ".") {
		return value, false
	}
	return candidate, true
}

var profileURLSchemeRe = regexp.MustCompile(`^[A-Za-z][A-Za-z\d+.-]*:`)
