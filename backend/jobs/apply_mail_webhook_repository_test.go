package jobs

import (
	"strings"
	"testing"
	"unicode/utf8"
)

func TestSanitizeOutboundDeliveryReasonPreservesValidUTF8AndStripsNUL(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string
		in   string
	}{
		{
			name: "em-dash straddling byte 500",
			// 499 ASCII bytes + 3-byte '—' (bytes 499..501) + tail: raw [:500] splits '—' mid-rune!
			in: strings.Repeat("a", 499) + "— smtp 550 recipient rejected",
		},
		{
			name: "smart quotes straddling byte 500",
			in:   strings.Repeat("b", 498) + "“Mailbox unavailable” — hard bounce",
		},
		{
			name: "CJK characters straddling byte 500",
			in:   strings.Repeat("c", 499) + "宛先不明のエラーが発生しました" + strings.Repeat("語", 40),
		},
		{
			name: "4-byte emoji straddling byte 500",
			in:   strings.Repeat("d", 497) + "🚫🚀" + strings.Repeat("x", 50),
		},
		{
			name: "embedded NUL bytes and invalid UTF-8 bytes",
			in:   "  550\x00 5.1.1 \xff\xfe User unknown — " + strings.Repeat("é", 520) + "\x00  ",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := sanitizeOutboundDeliveryReason(tc.in)
			if !utf8.ValidString(got) {
				t.Fatalf("expected valid UTF-8, got invalid bytes: %q", got)
			}
			if strings.ContainsRune(got, '\x00') {
				t.Fatalf("expected NUL bytes stripped, got %q", got)
			}
			if n := utf8.RuneCountInString(got); n > 500 {
				t.Fatalf("rune count = %d, want <= 500", n)
			}
			if got == "" {
				t.Fatal("expected non-empty truncated reason")
			}
		})
	}

	// Verify exact 500-rune boundary when multi-byte runes straddle byte 500.
	boundary := strings.Repeat("a", 499) + "—tail"
	if rawSliced := boundary[:500]; utf8.ValidString(rawSliced) {
		t.Fatalf("fixture should have broken raw [:500] byte slicing")
	}
	safe := sanitizeOutboundDeliveryReason(boundary)
	if !utf8.ValidString(safe) || utf8.RuneCountInString(safe) != 500 || !strings.HasSuffix(safe, "—") {
		t.Fatalf("unexpected 500-rune truncation: len=%d runes=%d suffix=%q", len(safe), utf8.RuneCountInString(safe), safe[len(safe)-4:])
	}
}
