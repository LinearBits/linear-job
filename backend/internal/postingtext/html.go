// Package postingtext normalizes job descriptions to plain text.
package postingtext

import "github.com/LinearBits/linear-bits/shared/textutil"

const MaxDescriptionChars = 20000

// HTMLToText converts a real HTML fragment to readable plain text.
func HTMLToText(s string) string { return textutil.HTMLToText(s) }

// EscapedHTMLToText handles doubly-escaped HTML payloads before calling HTMLToText.
func EscapedHTMLToText(s string) string { return textutil.EscapedHTMLToText(s) }

// TruncateDescription caps a description at MaxDescriptionChars characters
// without splitting a multi-byte rune.
func TruncateDescription(s string) string { return textutil.TruncateRunes(s, MaxDescriptionChars) }

// NormalizeDescription flattens HTML (or entity-escaped HTML) job descriptions
// to plain text and truncates.
func NormalizeDescription(s string) string {
	return textutil.NormalizePlainText(s, MaxDescriptionChars)
}
