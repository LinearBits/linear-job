package jobs_test

import (
	"testing"

	"github.com/LinearBits/linear-job/jobs"
)

func TestExtractMailtoExtended(t *testing.T) {
	tests := []struct {
		name string
		in   string
		want string
	}{
		{name: "subject and cc params stripped", in: "mailto:jobs@acme.com?subject=Hello%20World&cc=hr@acme.com", want: "jobs@acme.com"},
		{name: "cc only param stripped", in: "mailto:jobs@acme.com?cc=x@y.com", want: "jobs@acme.com"},
		{name: "uppercase MAILTO scheme", in: "MAILTO:Jobs@Acme.COM", want: "jobs@acme.com"},
		{name: "url-encoded at sign", in: "mailto:jobs%40acme.com", want: "jobs@acme.com"},
		{name: "display-name form", in: "mailto:Recruiting <jobs@acme.com>", want: "jobs@acme.com"},
		{name: "quoted display-name form", in: `mailto:"Recruiting Team" <jobs@acme.com>`, want: "jobs@acme.com"},
		{name: "url-encoded display-name form", in: "mailto:%22Jobs%22%20%3Cjobs@acme.com%3E", want: "jobs@acme.com"},
		{name: "surrounding whitespace trimmed", in: "  mailto:jobs@acme.com  ", want: "jobs@acme.com"},
		{name: "invalid address rejected", in: "mailto:notanemail", want: ""},
		{name: "missing local part rejected", in: "mailto:@acme.com", want: ""},
		{name: "empty mailto rejected", in: "mailto:", want: ""},
		{name: "non-mailto https url", in: "https://boards.greenhouse.io/acme/jobs/1", want: ""},
		{name: "non-mailto tel url", in: "tel:+15551234567", want: ""},
		{name: "empty string", in: "", want: ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := jobs.ExtractMailto(tc.in); got != tc.want {
				t.Errorf("ExtractMailto(%q) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

func TestResolveApplyEmailMailto(t *testing.T) {
	tests := []struct {
		name     string
		stored   string
		applyURL string
		want     string
	}{
		{
			name:     "valid stored preferred over apply url",
			stored:   "hr@acme.com",
			applyURL: "mailto:other@acme.com",
			want:     "hr@acme.com",
		},
		{
			name:     "stored is lowercased",
			stored:   "HR@Acme.COM",
			applyURL: "mailto:other@acme.com",
			want:     "hr@acme.com",
		},
		{
			name:     "empty stored falls back to apply url mailto",
			stored:   "",
			applyURL: "mailto:jobs@acme.com",
			want:     "jobs@acme.com",
		},
		{
			name:     "whitespace stored falls back to apply url mailto",
			stored:   "   ",
			applyURL: "mailto:jobs@acme.com?subject=Hi",
			want:     "jobs@acme.com",
		},
		{
			name:     "invalid stored falls back to apply url mailto",
			stored:   "not-an-email",
			applyURL: "mailto:jobs@acme.com",
			want:     "jobs@acme.com",
		},
		{
			name:     "invalid stored and non-mailto apply url yields empty",
			stored:   "not-an-email",
			applyURL: "https://acme.com/apply",
			want:     "",
		},
		{
			name:     "both empty yields empty",
			stored:   "",
			applyURL: "",
			want:     "",
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := jobs.ResolveApplyEmail(tc.stored, tc.applyURL); got != tc.want {
				t.Errorf("ResolveApplyEmail(%q, %q) = %q, want %q", tc.stored, tc.applyURL, got, tc.want)
			}
		})
	}
}

func TestIsTrustedAutoEmailSource(t *testing.T) {
	trusted := []string{
		"greenhouse",
		"lever",
		"ashby",
		"Greenhouse",
		"LEVER",
		"  ashby  ",
		"\tGreenHouse\n",
	}
	for _, s := range trusted {
		if !jobs.IsTrustedAutoEmailSource(s) {
			t.Errorf("IsTrustedAutoEmailSource(%q) = false, want true", s)
		}
	}

	untrusted := []string{
		"arbeitnow",
		"jobicy",
		"remoteok",
		"manual",
		"",
		"   ",
		"unknown",
		"greenhouse-io", // only the exact source key is trusted
	}
	for _, s := range untrusted {
		if jobs.IsTrustedAutoEmailSource(s) {
			t.Errorf("IsTrustedAutoEmailSource(%q) = true, want false", s)
		}
	}
}
