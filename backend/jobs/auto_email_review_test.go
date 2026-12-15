package jobs

import "testing"

// An aggregator's free-text mailto can be planted, so only the candidate's own
// act, or a first-party ATS posting, may send a résumé by email unattended.
func TestAutomaticRunsLeaveFeedHarvestedEmailsToTheCandidate(t *testing.T) {
	cases := []struct {
		origin, source string
		review         bool
	}{
		{"manual", "arbeitnow", false},
		{"manual", "", false},
		{"auto", "greenhouse", false},
		{"hybrid", " Lever ", false},
		{"auto", "arbeitnow", true},
		{"hybrid", "remoteok", true},
		{"auto", "", true},
	}
	for _, c := range cases {
		if got := autoEmailNeedsReview(c.origin, c.source); got != c.review {
			t.Errorf("autoEmailNeedsReview(%q, %q) = %v, want %v", c.origin, c.source, got, c.review)
		}
	}
}
