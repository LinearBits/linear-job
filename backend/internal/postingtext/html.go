// Package postingtext normalizes job descriptions and tracks catalog focus policy.
package postingtext

import (
	"sync/atomic"

	"github.com/LinearBits/linear-bits/shared/textutil"
)

const MaxDescriptionChars = 20000

var itOnly atomic.Bool

// SetITOnly turns the IT-only focus on or off (JOBS_IT_ONLY).
func SetITOnly(on bool) { itOnly.Store(on) }

// ITOnly reports whether the IT-only focus is on.
func ITOnly() bool { return itOnly.Load() }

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
