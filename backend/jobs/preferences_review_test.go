package jobs

import "testing"

func TestMatchesPreferencesLocationWordBoundary(t *testing.T) {
	cases := []struct {
		pref string
		loc  string
		want bool
	}{
		// Short state codes must not bleed into unrelated place names.
		{"NY", "New York, NY", true},
		{"NY", "Nairobi, Kenya", false},
		{"IN", "Indianapolis, IN", true},
		{"IN", "Bangalore, India", false},
		{"IN", "Berlin, Germany", false},
		{"OR", "Portland, OR", true},
		{"OR", "Bangalore, India", false},
		{"OR", "Toronto, Canada", false},
		{"US", "Austin, TX", false},
		{"CA", "San Francisco, CA", true},
		{"CA", "Calgary, Canada", false},
		// Multi-word and alias forms still match.
		{"New York", "New York, NY", true},
		{"san francisco", "San Francisco Bay Area, CA", true},
		{"u.s.", "Seattle, U.S.", true},
		{"Berlin", "Berlin, Germany", true},
		{"Berlin", "Munich, Germany", false},
	}
	for _, c := range cases {
		job := JobSummary{Title: "Engineer", Location: c.loc}
		prefs := ApplyPreferences{Locations: []string{c.pref}}
		if got := matchesPreferences(job, prefs); got != c.want {
			t.Errorf("matchesPreferences(loc=%q, pref=%q) = %v, want %v", c.loc, c.pref, got, c.want)
		}
	}
}

func TestMatchesPreferencesRemoteBypassesLocation(t *testing.T) {
	job := JobSummary{Title: "Engineer", Location: "Nairobi, Kenya", Remote: true}
	if !matchesPreferences(job, ApplyPreferences{Locations: []string{"NY"}}) {
		t.Error("remote job should bypass the location filter")
	}
}
