package jobs

import (
	"testing"

	"github.com/LinearBits/linear-job/internal/applymail"
)

func TestParseForwardedApplication(t *testing.T) {
	tests := []struct {
		name, subject, body, title, company, url string
		want                                     bool
	}{
		{"gmail", "Fwd: Interview", "---------- Forwarded message ---------\nFrom: Jane <jane@example.com>\nDate: Tue, 17 Nov 2026 09:30:00 -0600\nSubject: Interview for Platform Engineer at Example\n\nhttps://boards.greenhouse.io/example/jobs/123", "Platform Engineer", "Example", "https://boards.greenhouse.io/example/jobs/123", true},
		{"outlook", "FW: Role", "From: recruiter@example.com\nSent: Tuesday, November 17, 2026 9:30 AM\nSubject: Next steps\n\nJob title: Engineer\nCompany: Example\n", "Engineer", "Example", "", true},
		{"unknown fields", "Fwd: Recruiter", "From: recruiter@example.com\nSubject: Let us talk\nDate: Today\nPlease reply.", "", "", "", true},
		{"direct email", "Interview", "Please meet with the team.", "", "", "", false},
		{"missing headers", "Fwd: Interview", "Please meet with the team.", "", "", "", false},
		{"no credential URL", "Fwd: Job", "From: recruiter@example.com\nSubject: Role at Company\nhttps://user:password@example.com/jobs/123", "Role", "Company", "", true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, ok := applymail.ParseForwardedApplication(tt.subject, tt.body)
			if ok != tt.want || got.Title != tt.title || got.Company != tt.company || got.URL != tt.url {
				t.Fatalf("got %+v/%v", got, ok)
			}
		})
	}
	original := "From: recruiter@example.com\nDate: 2026-11-17\nSubject: Engineer at Example\nHello"
	a, _ := applymail.ParseForwardedApplication("Fwd: Reply", original)
	b, _ := applymail.ParseForwardedApplication("FW: Reply", original+"\nMy new signature")
	if a.Fingerprint != b.Fingerprint {
		t.Fatal("outer forward signature changed original identity")
	}
}
