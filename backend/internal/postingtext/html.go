// Package postingtext normalizes job descriptions and tracks catalog focus policy.
package postingtext

import (
	"html"
	"regexp"
	"strings"
	"sync/atomic"
)

const MaxDescriptionChars = 20000

var (
	// Block-level closers and <br> become newlines so the plain text keeps
	// paragraph/list structure instead of collapsing into one long line.
	htmlBreakRe  = regexp.MustCompile(`(?i)<(?:br\s*/?|/p|/ul|/ol|/div|/h[1-6]|/tr|/blockquote)[^>]*>`)
	htmlBulletRe = regexp.MustCompile(`(?i)<li[^>]*>`)
	htmlTagRe    = regexp.MustCompile(`(?s)<[^>]*>`)
	spaceRunRe   = regexp.MustCompile(`[ \t\x{00a0}]+`)
	newlineRunRe = regexp.MustCompile(`\n{3,}`)
	trailingWSRe = regexp.MustCompile(`[ \t]+\n`)
	leadingWSRe  = regexp.MustCompile(`\n[ \t]+`)
	// Real markup openers — not bare angle brackets like Vec<T> in plain text.
	htmlMarkerRe = regexp.MustCompile(`(?i)<(?:p|div|span|br|ul|ol|li|h[1-6]|strong|em|b|i|a|table|tr|td|th|blockquote|font|section|article|header|footer|main|nav|img|hr)\b`)
	// Entity-escaped markup from Greenhouse ?content=true and similar feeds.
	escapedHTMLMarkerRe = regexp.MustCompile(`(?i)&lt;(?:p|div|span|br|ul|ol|li|h[1-6]|strong|em|b|i|a|table)\b`)
	// Script and style bodies are code, not posting copy: drop them whole
	// before tags are stripped, or their text lands in the description.
	htmlHiddenBlockRe = regexp.MustCompile(`(?is)<(?:script|style)\b[^>]*>.*?</(?:script|style)\s*>`)
)

var itOnly atomic.Bool

// SetITOnly turns the IT-only focus on or off (JOBS_IT_ONLY).
func SetITOnly(on bool) { itOnly.Store(on) }

// ITOnly reports whether the IT-only focus is on.
func ITOnly() bool { return itOnly.Load() }

// HTMLToText converts a real HTML fragment (tags intact, entities in the text
// content still escaped) to readable plain text. Entities are decoded only
// after tags are stripped, so an escaped "&lt;T&gt;" inside body copy survives
// instead of being mistaken for a tag and deleted.
func HTMLToText(s string) string {
	if strings.TrimSpace(s) == "" {
		return ""
	}
	s = strings.ReplaceAll(s, "\r\n", "\n")
	s = htmlHiddenBlockRe.ReplaceAllString(s, " ")
	s = htmlBreakRe.ReplaceAllString(s, "\n")
	s = htmlBulletRe.ReplaceAllString(s, "\n- ")
	s = htmlTagRe.ReplaceAllString(s, " ")
	s = html.UnescapeString(s)
	s = spaceRunRe.ReplaceAllString(s, " ")
	s = trailingWSRe.ReplaceAllString(s, "\n")
	// Drop indentation left after stripping open tags at the start of a line
	// ("\n About" → "\nAbout") so heading detection sees clean text.
	s = leadingWSRe.ReplaceAllString(s, "\n")
	s = newlineRunRe.ReplaceAllString(s, "\n\n")
	return strings.TrimSpace(s)
}

// EscapedHTMLToText handles doubly-escaped payloads like Greenhouse's
// ?content=true, where the entire HTML document arrives entity-escaped
// ("&lt;p&gt;…"). One unescape turns it back into real HTML for HTMLToText.
func EscapedHTMLToText(s string) string {
	return HTMLToText(html.UnescapeString(s))
}

// TruncateDescription caps a description at MaxDescriptionChars characters
// without splitting a multi-byte rune.
func TruncateDescription(s string) string {
	if len(s) <= MaxDescriptionChars {
		return s
	}
	runes := []rune(s)
	if len(runes) <= MaxDescriptionChars {
		return s
	}
	return string(runes[:MaxDescriptionChars])
}

// NormalizeDescription flattens HTML (or entity-escaped HTML) job descriptions
// to plain text and truncates. Plain text with incidental angle brackets
// (e.g. "Vec<T>") is left alone — only real markup markers trigger conversion.
// Safe to call on every write and every API read.
func NormalizeDescription(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return ""
	}
	switch {
	case escapedHTMLMarkerRe.MatchString(s):
		s = EscapedHTMLToText(s)
	case htmlMarkerRe.MatchString(s):
		s = HTMLToText(s)
	}
	return TruncateDescription(s)
}
