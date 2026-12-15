package ingest

import (
	"net/url"
	"strings"
	"unicode"
)

// Posting text from these sources may not be republished: BuiltIn's API is
// undocumented and unlicensed, and JSearch and SerpAPI resell text copied
// from other job boards. Linear Jobs stores and serves only an excerpt of
// such a posting and links out to the original (link_out, link_out_url).
// Structured fields (skills, pay, work mode, sponsorship, risk flags) are
// derived from the full text at ingest and kept; the text itself is not.
var linkOutProviders = map[string]bool{"builtin": true, "jsearch": true, "serpapi": true}

// IsLinkOutProvider reports whether a source's posting text is excerpt-only.
func IsLinkOutProvider(provider string) bool {
	return linkOutProviders[strings.ToLower(strings.TrimSpace(provider))]
}

const (
	excerptMaxRunes = 500
	excerptMinRunes = 300
)

// Excerpt shortens text to at most 500 characters: up to the last sentence
// end past 300 characters, else at the last whole word, with an ellipsis.
// BackfillPostingContent cuts rows stored before this rule the same way.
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

// linkOutURL is where a link-out posting sends the reader: the source's
// own posting page when the feed gives one, else its apply link.
func linkOutURL(rj RawJob) string {
	for _, candidate := range []string{rj.PostingURL, rj.ApplyURL} {
		candidate = strings.TrimSpace(candidate)
		if u, err := url.Parse(candidate); err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Host != "" {
			return truncateRunes(candidate, 2048)
		}
	}
	return ""
}
