package postingtext

import (
	"strings"
	"testing"
)

func TestNormalizeAndTruncateDescription(t *testing.T) {
	t.Parallel()
	got := NormalizeDescription("&lt;p&gt;Build &lt;b&gt;Go&lt;/b&gt; systems.&lt;/p&gt;")
	if !strings.Contains(got, "Build") || !strings.Contains(got, "Go") || strings.Contains(got, "<p>") {
		t.Fatalf("unexpected normalized description: %q", got)
	}
	long := strings.Repeat("é", MaxDescriptionChars+25)
	trunc := TruncateDescription(long)
	if len([]rune(trunc)) != MaxDescriptionChars {
		t.Fatalf("truncated rune count = %d, want %d", len([]rune(trunc)), MaxDescriptionChars)
	}
}

func TestCanonicalizeApplyURL(t *testing.T) {
	t.Parallel()
	got := CanonicalizeApplyURL("https://jobs.lever.co/acme/123?utm_source=x&gh_src=y#top")
	if strings.Contains(got, "utm_source") || strings.Contains(got, "#top") {
		t.Fatalf("expected tracking params and fragment stripped, got %q", got)
	}
}
