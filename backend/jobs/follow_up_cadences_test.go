package jobs

import (
	"strings"
	"testing"
	"time"
)

// The greeting must name whoever the follow-up goes to: a linked contact
// without an email does not greet mail sent to the thread's counterpart.
func TestFollowUpGreetingNamesTheRecipient(t *testing.T) {
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	row := followUpCandidateRow{
		AppID: "app-1", Title: "Backend Engineer", Company: "Acme", Status: "applied",
		ActivityAt: now.Add(-10 * 24 * time.Hour),
	}
	for _, tc := range []struct {
		name                      string
		contactEmail, contactName string
		counterpart               string
		wantTo, wantName          string
		wantGreeting              string
	}{
		{"contact with email", "dana@acme.test", "Dana Lee", "recruiter@acme.test", "dana@acme.test", "Dana Lee", "Hi Dana,"},
		{"counterpart, not the email-less contact", "", "Dana Lee", "recruiter@acme.test", "recruiter@acme.test", "", "Hi team,"},
		{"no address at all keeps the contact", "", "Dana Lee", "", "", "Dana Lee", "Hi Dana,"},
		{"nobody named", "", "", "recruiter@acme.test", "recruiter@acme.test", "", "Hi team,"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := row
			r.ContactEmail, r.ContactName, r.CounterpartMail = tc.contactEmail, tc.contactName, tc.counterpart
			items := buildFollowUpQueue([]followUpCandidateRow{r}, "Sam", now)
			if len(items) != 1 {
				t.Fatalf("items = %+v", items)
			}
			got := items[0]
			if got.RecipientEmail != tc.wantTo || got.RecipientName != tc.wantName || !strings.HasPrefix(got.SuggestedBody, tc.wantGreeting+"\n") {
				t.Fatalf("to=%q name=%q body=%q", got.RecipientEmail, got.RecipientName, got.SuggestedBody)
			}
		})
	}
}
