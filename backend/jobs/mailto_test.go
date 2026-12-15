package jobs_test

import (
	"testing"

	"github.com/LinearBits/linear-job/jobs"
)

func TestExtractMailto(t *testing.T) {
	cases := []struct {
		in, want string
	}{
		{"mailto:jobs@acme.com", "jobs@acme.com"},
		{"MAILTO:Jobs@Acme.COM?subject=Hello", "jobs@acme.com"},
		{"mailto:jobs+eng@acme.com", "jobs+eng@acme.com"},
		{"mailto:jobs%2Beng@acme.com", "jobs+eng@acme.com"},
		{"https://boards.greenhouse.io/x", ""},
		{"", ""},
	}
	for _, tc := range cases {
		if got := jobs.ExtractMailto(tc.in); got != tc.want {
			t.Fatalf("ExtractMailto(%q)=%q want %q", tc.in, got, tc.want)
		}
	}
}
