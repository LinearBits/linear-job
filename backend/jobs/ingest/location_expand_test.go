package ingest

import "testing"

func TestExpandLocationCountryCodes(t *testing.T) {
	cases := []struct {
		in, want string
	}{
		{"Austin, TX, US", "Austin, TX, United States"},
		{"US, Canada", "United States, Canada"},
		{"San Francisco, CA", "San Francisco, CA"}, // CA stays — California vs Canada
		{"Berlin, DE", "Berlin, DE"},               // DE stays — Delaware vs Germany
		{"IL", "IL"},
		{"CA", "CA"},
		{"IN", "IN"},
		{"DE", "DE"},
		{"IL, Israel", "IL, Israel"},
		{"Tokyo, JP", "Tokyo, Japan"},
		{"London, UK", "London, United Kingdom"},
		{"", ""},
	}
	for _, tc := range cases {
		if got := expandLocationCountryCodes(tc.in); got != tc.want {
			t.Fatalf("expandLocationCountryCodes(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}
