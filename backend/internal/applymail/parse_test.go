package applymail

import (
	"strings"
	"testing"
	"unicode/utf8"
)

// "Ⱥ" lowercases to the longer "ⱥ", so an offset found in the lowered body
// ran past the end of the body itself.
func TestParseForwardedApplicationSurvivesCaseFoldingThatGrowsText(t *testing.T) {
	body := strings.Repeat("Ⱥ", 100) + "\n---------- Forwarded message ----------\nFrom: Talent <talent@acme.example>\nSubject: Backend Engineer at Acme\n"
	got, ok := ParseForwardedApplication("Fwd: Backend Engineer at Acme", body)
	if !ok || got.Sender != "talent@acme.example" || got.Subject != "Backend Engineer at Acme" {
		t.Fatalf("ParseForwardedApplication = %+v, %v", got, ok)
	}
}

func TestParseForwardedApplicationCutsOversizedBodyOnARuneBoundary(t *testing.T) {
	prefix := "---------- Forwarded message ----------\nFrom: talent@acme.example\n"
	// "é" (2 bytes) starts one byte before the 256 KiB cut, so a byte cut splits it.
	pad := strings.Repeat("a", 256<<10-len(prefix)-len("\nSubject: X")-1)
	body := prefix + pad + "\nSubject: Xé" + strings.Repeat("b", 64)
	got, ok := ParseForwardedApplication("Fwd: hi", body)
	if !ok {
		t.Fatalf("forward not parsed: %+v", got)
	}
	if !utf8.ValidString(got.Subject) {
		t.Fatalf("subject cut mid-rune: %q", got.Subject)
	}
}
