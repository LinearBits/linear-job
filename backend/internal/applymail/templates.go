package applymail

import (
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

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

// HasUnresolvedTemplateFields reports whether value contains unfilled template
// syntax (`[[...]]`, `{{...}}`, or single-bracket slots like `[Company Name]`).
func HasUnresolvedTemplateFields(value string) bool {
	return strings.Contains(value, "[[") || strings.Contains(value, "]]") ||
		strings.Contains(value, "{{") || strings.Contains(value, "}}") ||
		FirstBracketPlaceholder(value) != ""
}

// FirstBracketPlaceholder returns the first single-bracket template slot such
// as "[Company Name]" or "[specific field or industry]" that a draft or
// starter left unfilled, or "". It skips bracket use that is finished text:
// markdown links, HTML comments/tags/style blocks (Outlook "[if mso]"),
// citations and numbers ("[1]", "[2-3]"), single letters ("[x]"), index
// expressions ("items[i]", "a[href]") and editorial "[sic]".
func FirstBracketPlaceholder(value string) string {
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

// UnfinishedTemplateMessage describes the first unresolved placeholder in value
// using user-facing copy suitable for 400 validation responses.
func UnfinishedTemplateMessage(value string) string {
	if !strings.Contains(value, "[[") && !strings.Contains(value, "{{") {
		if slot := FirstBracketPlaceholder(value); slot != "" {
			return "Replace " + slot + " with your own words before sending."
		}
	}
	return "Fill in every [[detail]] with your own words before sending."
}
