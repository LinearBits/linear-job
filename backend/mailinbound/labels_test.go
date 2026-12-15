package mailinbound

import "testing"

func TestDeterministicClassificationLabels(t *testing.T) {
	cases := []struct{ subject, body, want string }{
		{"Your application", "Unfortunately we are not moving forward with your application.", "rejection"},
		{"Next step", "Please complete the HackerRank coding challenge within 5 days.", "assessment_invite"},
		{"Action needed", "Please complete your application by uploading your transcript.", "incomplete_application"},
		{"Interview", "Please choose a time for a phone screen.", "interview"},
		{"Voluntary Self-Identification", "Please self-identify using the form below.", "eeo_form"},
		{"Thank you for applying to Acme", "We received your application and will review it.", "application_confirmation"},
		{"Automatic reply", "I am out of office until Monday.", "auto_reply"},
		{"New jobs for you", "Jobs you may like this week. Unsubscribe at any time.", "newsletter"},
		{"Hello", "I am a recruiter at Acme and saw your profile.", "recruiter"},
		{"Hi", "Just checking in.", "other"},
		{"Interview reschedule", "Unfortunately we need to reschedule your interview.", "interview"},
		{"Interview preparation", "You will meet other candidates during your interview.", "interview"},
		{"An offer from Acme", "We are pleased to offer you the role.", "offer"},
		{"Your application", "We decided not to proceed with your application.", "rejection"},
		{"Automatic reply: Interview", "I am out of office; I will reply about the interview next week.", "auto_reply"},
		{"Job alert", "Ace your next interview with these tips. Recommended jobs inside. Unsubscribe.", "newsletter"},
	}
	for _, c := range cases {
		if got := deterministicClassification(c.subject, c.body).Label; got != c.want {
			t.Errorf("%q / %q = %q, want %q", c.subject, c.body, got, c.want)
		}
		if !knownEmailLabel(c.want) {
			t.Errorf("%q is not in the label vocabulary", c.want)
		}
	}
}

func TestMailLabelsAdvanceOnlyRecognizedApplicationOutcomes(t *testing.T) {
	for _, tc := range []struct{ label, status string }{
		{"application_confirmation", "applied"},
		{"interview", "interviewing"},
		{"offer", "offer"},
		{"rejection", "rejected"},
		{"assessment_invite", ""},
		{"newsletter", ""},
		{"other", ""},
	} {
		if got := applicationStatusForMailLabel(tc.label); got != tc.status {
			t.Errorf("%s: got %q, want %q", tc.label, got, tc.status)
		}
	}
}

func TestLabelTitlePrefix(t *testing.T) {
	for label, want := range map[string]string{
		"rejection":                "Not this time",
		"assessment_invite":        "Assessment invite",
		"incomplete_application":   "Finish your application",
		"application_confirmation": "Application received",
		"newsletter":               "",
	} {
		if got := labelTitlePrefix(label); got != want {
			t.Errorf("labelTitlePrefix(%q) = %q, want %q", label, got, want)
		}
	}
}

// Acting on mail (a stage move, an interview on the calendar) takes 60; the
// bare word "interview" only labels it.
func TestDeterministicInterviewActsOnlyWithASchedulingCue(t *testing.T) {
	if got := deterministicClassification("Interview preparation", "You will meet other candidates during your interview."); got.Confidence >= 60 {
		t.Fatalf("bare mention = %+v, want below 60", got)
	}
	for _, body := range []string{
		"Please choose a time for your interview.",
		"Your interview is at 2026-12-20T15:00:00Z.",
	} {
		if got := deterministicClassification("Interview", body); got.Label != "interview" || got.Confidence < 60 {
			t.Fatalf("%q = %+v, want an actionable interview", body, got)
		}
	}
}
