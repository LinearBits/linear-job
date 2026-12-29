package jobs

import "testing"

func TestCountryKey(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name string
		raw  string
		want string
	}{
		{name: "blank", raw: "   ", want: ""},
		{name: "united states full", raw: "United States", want: "US"},
		{name: "usa alias", raw: "USA", want: "US"},
		{name: "lowercase code", raw: "gb", want: "GB"},
		{name: "unknown folded", raw: "  Atlantis  ", want: "atlantis"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			if got := countryKey(tc.raw); got != tc.want {
				t.Fatalf("countryKey(%q) = %q, want %q", tc.raw, got, tc.want)
			}
		})
	}
}

func TestAuthorizedCountryKeys(t *testing.T) {
	t.Parallel()
	eu := authorizedCountryKeys([]string{"EU"})
	if !eu["DE"] || !eu["FR"] || eu["GB"] || eu["NO"] {
		t.Fatalf("EU expansion unexpected: DE=%v FR=%v GB=%v NO=%v", eu["DE"], eu["FR"], eu["GB"], eu["NO"])
	}
	eea := authorizedCountryKeys([]string{"EEA"})
	if !eea["DE"] || !eea["IS"] || !eea["NO"] || !eea["LI"] || eea["US"] {
		t.Fatalf("EEA expansion unexpected: DE=%v IS=%v NO=%v LI=%v US=%v", eea["DE"], eea["IS"], eea["NO"], eea["LI"], eea["US"])
	}
	// Ensure expanding EEA never mutates euCountryCodes.
	if len(euCountryCodes) != 27 {
		t.Fatalf("euCountryCodes mutated: len=%d", len(euCountryCodes))
	}
}
