package ingest

import "testing"

func TestUSAEligible(t *testing.T) {
	cases := []struct {
		name     string
		location string
		remote   bool
		tags     []string
		want     bool
	}{
		{name: "austin tx", location: "Austin, TX", want: true},
		{name: "sf ca united states", location: "San Francisco, CA, United States", want: true},
		{name: "us iso", location: "US", want: true},
		{name: "london uk", location: "London, UK", want: false},
		{name: "berlin", location: "Berlin, Germany", want: false},
		{name: "toronto ca", location: "Toronto, CA", want: false},
		{name: "remote worldwide", location: "Remote", remote: true, want: false},
		{name: "remote us", location: "Remote, United States", remote: true, want: true},
		{name: "remote usa tag", location: "Remote", remote: true, tags: []string{"USA"}, want: true},
		{name: "himalayas us canada", location: "United States, Canada", remote: true, want: true},
		{name: "himalayas eu only", location: "Germany, France", remote: true, want: false},
		{name: "empty onsite", location: "", want: false},
		{name: "singapore", location: "Singapore", want: false},
		{name: "new york ny", location: "New York, NY", want: true},
		{name: "chicago il is illinois", location: "Chicago, IL", want: true},
		{name: "tel aviv il is israel", location: "Tel Aviv, IL", want: false},
		{name: "il alone is israel", location: "IL", want: false},
		{name: "sf short name", location: "SF", want: true},
		{name: "nyc hybrid", location: "NYC (HYBRID)", want: true},
		{name: "san francisco onsite", location: "San Francisco; ONSITE", want: true},
		{name: "the u.s.", location: "Europe, LATAM, APAC, the U.S., Canada", remote: true, want: true},
		{name: "london onsite", location: "London; ONSITE", want: false},
		{name: "toronto canada", location: "Toronto, ON, Canada", want: false},
		{name: "remote uk", location: "Remote in UK", remote: true, want: false},
		{name: "lowercase or connector", location: "London, or Amsterdam", want: false},
		{name: "lowercase in connector", location: "Paris, in France", want: false},
		{name: "hamburg de", location: "Hamburg, DE", want: false},
		{name: "pune in", location: "Pune, IN", want: false},
		{name: "bogota co", location: "Bogota, CO", want: false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := usaEligible(tc.location, tc.remote, tc.tags)
			if got != tc.want {
				t.Fatalf("usaEligible(%q, %v, %v) = %v, want %v", tc.location, tc.remote, tc.tags, got, tc.want)
			}
		})
	}
}

func TestEnsureUSALocation(t *testing.T) {
	for in, want := range map[string]string{"SF": "SF, United States", "Chicago, IL": "Chicago, IL", "NYC (Hybrid)": "NYC (Hybrid), United States"} {
		if got := ensureUSALocation(in, false); got != want {
			t.Errorf("ensureUSALocation(%q) = %q, want %q", in, got, want)
		}
	}
	got := ensureUSALocation("Remote", true)
	if got != "Remote, United States" {
		t.Fatalf("got %q", got)
	}
	got = ensureUSALocation("Austin, TX", false)
	if got != "Austin, TX" && got != "Austin, TX, United States" {
		// City, ST already resolves as US; leave unchanged when already clear.
		if resolveSimpleCountry(got) != unitedStatesCountry {
			t.Fatalf("got %q", got)
		}
	}
}

func TestFilterUSAJobs(t *testing.T) {
	in := []RawJob{
		{ExternalID: "1", Title: "A", Location: "Austin, TX"},
		{ExternalID: "2", Title: "B", Location: "London, UK"},
		{ExternalID: "3", Title: "C", Location: "Remote", Remote: true, Tags: []string{"United States"}},
	}
	out := filterUSAJobs(in)
	if len(out) != 2 {
		t.Fatalf("len = %d, want 2", len(out))
	}
	if out[1].Location != "Remote, United States" && !mentionsUSA(out[1].Location) {
		t.Fatalf("remote location not normalized: %q", out[1].Location)
	}
}

func TestAggregatorSourceAllowed(t *testing.T) {
	for _, source := range []string{"arbeitnow", "usajobs", "himalayas", "remotive", "simplify_newgrad"} {
		if !AggregatorSourceAllowed(source) {
			t.Fatalf("%s must be pollable: the market setting, not the source, decides geography", source)
		}
	}
	if AggregatorSourceAllowed("nonexistent") {
		t.Fatal("an unknown source must not be pollable")
	}
}
