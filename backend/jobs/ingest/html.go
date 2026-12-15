// Package ingest — HTML-to-plain-text conversion for feed descriptions.
package ingest

import "github.com/LinearBits/linear-job/internal/postingtext"

const maxDescriptionChars = postingtext.MaxDescriptionChars

func htmlToText(s string) string {
	return postingtext.HTMLToText(s)
}

func escapedHTMLToText(s string) string {
	return postingtext.EscapedHTMLToText(s)
}

// NormalizeDescription flattens HTML (or entity-escaped HTML) job descriptions
// to plain text and truncates. Plain text with incidental angle brackets
// (e.g. "Vec<T>") is left alone — only real markup markers trigger conversion.
// Safe to call on every write and every API read.
func NormalizeDescription(s string) string {
	return postingtext.NormalizeDescription(s)
}
