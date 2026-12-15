package ingest

import (
	"strings"
	"testing"

	"github.com/LinearBits/linear-job/internal/postingtext"
)

func TestHTMLToText(t *testing.T) {
	tests := []struct {
		name string
		in   string
		want string
	}{
		{name: "empty", in: "", want: ""},
		{name: "whitespace only", in: "  \n ", want: ""},
		{name: "plain text untouched", in: "Just a plain sentence.", want: "Just a plain sentence."},
		{
			name: "paragraphs and lists",
			in:   "<p>About us</p><ul><li>Go</li><li>Postgres</li></ul>",
			want: "About us\n\n- Go\n- Postgres",
		},
		{
			name: "br and attributes",
			in:   `First line<br/>Second <a href="https://x.test">link</a> line`,
			want: "First line\nSecond link line",
		},
		{
			name: "escaped entities in body copy survive tag stripping",
			in:   "<p>Experience with Vec&lt;T&gt; generics</p>",
			want: "Experience with Vec<T> generics",
		},
		{
			name: "script and style bodies are dropped",
			in:   "<style>.role{color:red}</style><p>Build APIs</p><script type=\"text/javascript\">track('view')</script>",
			want: "Build APIs",
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := htmlToText(tc.in); got != tc.want {
				t.Errorf("htmlToText(%q) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

func TestEscapedHTMLToText(t *testing.T) {
	// Greenhouse ?content=true serves the whole document entity-escaped.
	in := "&lt;p&gt;We ship &amp;amp; iterate&lt;/p&gt;"
	want := "We ship & iterate"
	if got := escapedHTMLToText(in); got != want {
		t.Errorf("escapedHTMLToText(%q) = %q, want %q", in, got, want)
	}
}

func TestTruncateDescription(t *testing.T) {
	if got := truncateDescription("short"); got != "short" {
		t.Errorf("short string changed: %q", got)
	}
	long := strings.Repeat("é", maxDescriptionChars+5)
	got := truncateDescription(long)
	if runeLen := len([]rune(got)); runeLen != maxDescriptionChars {
		t.Errorf("truncated rune length = %d, want %d", runeLen, maxDescriptionChars)
	}
	if !strings.HasSuffix(got, "é") {
		t.Error("truncation split a multi-byte rune")
	}
}

func TestNormalizeDescription(t *testing.T) {
	tests := []struct {
		name string
		in   string
		want string
	}{
		{name: "empty", in: "  ", want: ""},
		{name: "plain text", in: "Build APIs with Go.", want: "Build APIs with Go."},
		{
			name: "preserves generics angle brackets",
			in:   "Experience with Vec<T> and map<string, int>.",
			want: "Experience with Vec<T> and map<string, int>.",
		},
		{
			name: "word-style html",
			in:   `<p><span style="font-size: 12pt;"><strong>About the role:</strong></span></p><p><span style="font-size: 12pt;"><em>Senior Software Engineer</em></span></p><ul><li>Build agents</li><li>Own MCP</li></ul>`,
			want: "About the role:\nSenior Software Engineer\n\n- Build agents\n- Own MCP",
		},
		{
			name: "escaped greenhouse html",
			in:   "&lt;p&gt;We ship &amp;amp; iterate&lt;/p&gt;",
			want: "We ship & iterate",
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := NormalizeDescription(tc.in); got != tc.want {
				t.Errorf("NormalizeDescription(%q) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

func truncateDescription(s string) string {
	return postingtext.TruncateDescription(s)
}
