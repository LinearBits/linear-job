package jobs

import (
	"regexp"
	"testing"
)

func TestLocationFilterPattern(t *testing.T) {
	cases := []struct {
		in       string
		matches  []string
		rejects  []string
		wantText string
	}{
		{in: "", wantText: ""},
		{in: "Texas", matches: []string{"Austin, TX", "Irving, TX, United States", "Dallas, Texas", "US   TX Austin", "USA - Texas - Austin"}, rejects: []string{"Remote"}},
		{in: "tx", matches: []string{"Austin, TX"}, rejects: []string{"Ftx Labs"}},
		{in: "CA", matches: []string{"San Francisco, CA", "Los Angeles, California"}, rejects: []string{"Chicago, IL", "Toronto, Canada"}},
		{in: "California", matches: []string{"San Jose, CA"}, rejects: []string{"Chicago, IL"}},
		{in: "Canada", matches: []string{"Toronto, ON, Canada", "Brossard, Quebec, Canada"}, rejects: []string{"San Diego, CA", "Santa Clara, CA, United States"}},
		{in: "Italy", matches: []string{"Italy - Milan", "IT - Genova - Puccini", "Milan, IT", "Bergamo, Bergamo, Italy"}, rejects: []string{"CZE - Central Bohemian - Prague (IT River)"}},
		{in: "Germany", matches: []string{"Viersen, Nordrhein-Westfalen, Germany", "Berlin, Deutschland"}, rejects: []string{"Dover, DE"}},
		{in: "New York", matches: []string{"New York, NY", "Brooklyn, NY", "NYC", "Manhattan, New-York"}, rejects: []string{"Newark, NJ"}},
		{in: "nyc", matches: []string{"NYC", "New York, NY", "New York City", "Manhattan", "Brooklyn, NY"}, rejects: []string{"Manhattan Beach, California", "Brooklyn Park, MN"}},
		{in: "New York, NY", matches: []string{"New York City", "NYC", "New York, New York, USA", "Brooklyn, NY", "New York, NY 10001"}, rejects: []string{"York, PA", "Newark, NJ", "Manhattan Beach, CA"}},
		{in: "Irving, TX", matches: []string{"Irving, TX", "Irving, Texas", "Irving, TX, United States", "Irving"}, rejects: []string{"Austin, TX", "Irving, NJ"}},
		{in: "Austin, Texas, United States", matches: []string{"Austin, TX", "Austin, Texas", "Austin, TX, USA", "Austin", "Austin TX", "Austin (Hybrid)", "Austin | Chicago | New York City", "Austin, , United States"}, rejects: []string{"Austin, MN", "Dallas, TX", "Austin, MN; Dallas, TX"}},
		{in: "Austin TX", matches: []string{"Austin, TX", "Austin, Texas"}, rejects: []string{"Austin, MN"}},
		{in: "Portland, ME", matches: []string{"Portland ME", "Portland, Maine", "Portland, ME, US"}, rejects: []string{"Portland, OR US", "Portland, Oregon, United States", "Portland, OR, United States"}},
		{in: "Washington, DC", matches: []string{"Washington, DC", "Washington, D.C.", "Washington DC", "Washington, District of Columbia, United States"}, rejects: []string{"Bellevue Washington", "Bellevue, Washington", "Washington", "Seattle, WA"}},
		{in: "St. Louis, MO", matches: []string{"St. Louis, MO", "St Louis, Missouri", "Saint Louis, MO"}, rejects: []string{"St. Charles, MO"}},
		{in: "Fort Worth, TX", matches: []string{"Ft. Worth, TX", "Fort Worth, Texas"}, rejects: []string{"Fort Collins, CO"}},
		{in: "London, England, United Kingdom", matches: []string{"London, UK", "London, GB", "London, United Kingdom", "London", "London, England", "London (Hybrid)"}, rejects: []string{"London, ON, Canada", "London, Ontario, Canada", "Manchester, UK", "London, KY"}},
		{in: "Toronto, Ontario, Canada", matches: []string{"Toronto, ON", "Toronto, ON, Canada", "Toronto, Ontario", "Toronto Ontario Canada", "Toronto"}, rejects: []string{"Toronto, OH", "Vancouver, BC"}},
		{in: "Ontario, Canada", matches: []string{"Toronto, Ontario", "MISSISSAUGA, Ontario, Canada", "Toronto, ON"}, rejects: []string{"Austin, TX", "Vancouver, BC"}},
		{in: "Montréal, Quebec, Canada", matches: []string{"Montreal, QC", "Montréal, Québec", "Montreal"}, rejects: []string{"Toronto, ON"}},
		{in: "Bengaluru, Karnataka, India", matches: []string{"Bangalore, Karnataka, India", "Bengaluru East, Karnataka, India", "IN KA BANGALORE Home Office ‖ India", "Office - India - Bangalore Bagmane Tech ‖ India"}, rejects: []string{"Chennai, India", "Hyderabad"}},
		{in: "Bangalore", matches: []string{"Bengaluru", "Bangalore, India"}, rejects: []string{"Mumbai"}},
		{in: "Berlin, Germany", matches: []string{"Berlin, Germany", "Berlin, Deutschland", "Berlin", "Berlin / Remote", "Berlin, DE"}, rejects: []string{"Munich, Germany"}},
		{in: "Lyon, Auvergne-Rhône-Alpes, France", matches: []string{"Lyon, France", "Lyon, FR", "Lyon", "Lyon, Auvergne-Rhône-Alpes"}, rejects: []string{"Lyon, GA", "Paris, France"}},
		{in: "Munich, Bavaria, Germany", matches: []string{"München", "Munich, Germany", "Muenchen, Bavaria"}, rejects: []string{"Berlin, Germany"}},
		{in: "Zurich", matches: []string{"Zürich, Switzerland", "Zurich"}, rejects: []string{"Geneva"}},
		{in: "Remote, US", matches: []string{"Remote, USA", "Remote - United States", "US Remote"}, rejects: []string{"Remote, UK"}},
		{in: "Remote US", matches: []string{"Remote, USA"}, rejects: []string{"Remote, UK"}},
		{in: "Remote", matches: []string{"Remote", "Remote - USA", "Fully Remote"}, rejects: []string{"Austin, TX"}},
		{in: "Bay Area", matches: []string{"San Francisco, CA", "San Jose, CA", "Mountain View, CA"}, rejects: []string{"Austin, TX"}},
		{in: "United Kingdom", matches: []string{"London, UK", "Manchester, United Kingdom", "Edinburgh, Scotland"}, rejects: []string{"Berlin, Germany"}},
		{in: "  san   francisco ", matches: []string{"San Francisco, CA"}},
		{in: "San Fr", matches: []string{"San Francisco, CA"}, rejects: []string{"Ksan Fr"}},
		{in: "a.b(c)*", matches: []string{"x a.b(c)* y"}, rejects: []string{"aXb(c)"}},
		// The board matches "location ‖ stored country", so these strings mirror it.
		{in: "London, England, United Kingdom", matches: []string{"London ‖ United Kingdom", "London, UK ‖ United Kingdom"}, rejects: []string{"London ‖ Canada"}},
		{in: "Austin, TX", matches: []string{"Austin ‖ United States", "Austin | Chicago | New York City ‖ United States"}, rejects: []string{"Austin ‖ Australia"}},
		{in: "Europe", matches: []string{"Berlin ‖ Germany", "Remote - Europe", "Remote (EMEA)", "London, UK", "Warsaw, Poland"}, rejects: []string{"Austin, TX ‖ United States", "Toronto, ON ‖ Canada"}},
		{in: "EMEA", matches: []string{"Dubai, UAE", "Lagos ‖ Nigeria", "Remote - Europe"}, rejects: []string{"Singapore ‖ Singapore"}},
		{in: "APAC", matches: []string{"Singapore", "Bengaluru ‖ India", "Sydney, Australia", "Remote - Asia Pacific"}, rejects: []string{"Berlin ‖ Germany"}},
		{in: "LATAM", matches: []string{"São Paulo, Brazil", "Remote - Latin America", "Mexico City ‖ Mexico"}, rejects: []string{"Austin, TX ‖ United States"}},
		{in: "North America", matches: []string{"Austin, TX ‖ United States", "Toronto ‖ Canada"}, rejects: []string{"London ‖ United Kingdom"}},
		{in: "DACH", matches: []string{"Zürich ‖ Switzerland", "Vienna, Austria", "Berlin ‖ Germany"}, rejects: []string{"Paris ‖ France"}},
		{in: "Nordics", matches: []string{"Stockholm, Sweden", "Remote - Nordics"}, rejects: []string{"Berlin ‖ Germany"}},
		{in: "Remote - EMEA", matches: []string{"Remote, Germany", "Remote (EMEA)"}, rejects: []string{"Remote, USA ‖ United States"}},
		{in: "DFW", matches: []string{"Irving, TX", "Fort Worth, Texas", "Arlington, TX", "Dallas"}, rejects: []string{"Arlington, VA", "Austin, TX"}},
		{in: "Research Triangle", matches: []string{"Durham, NC", "Raleigh"}, rejects: []string{"Charlotte, NC"}},
		{in: "DMV", matches: []string{"Reston, VA", "Arlington, VA", "Washington, DC"}, rejects: []string{"Seattle, WA", "Washington"}},
		{in: "Greater Austin", matches: []string{"Austin, TX"}, rejects: []string{"Dallas, TX"}},
		{in: "Austin metro area", matches: []string{"Austin, TX"}, rejects: []string{"Dallas, TX"}},
		{in: "GTA", matches: []string{"Mississauga, ON", "Toronto"}, rejects: []string{"Vancouver, BC"}},
		{in: "Delhi NCR", matches: []string{"Gurugram, Haryana", "Noida"}, rejects: []string{"Mumbai"}},
		{in: "Remote, Texas", matches: []string{"Remote - Austin, TX", "Texas"}, rejects: []string{"Remote, CA"}},
		{in: "Sydney, New South Wales, Australia", matches: []string{"Sydney, NSW", "Sydney, NSW, Australia", "Sydney, Australia", "Sydney ‖ Australia"}, rejects: []string{"Sydney ‖ United Kingdom", "Sydney, NS, Canada"}},
		{in: "Austin, TX", matches: []string{"Austin (TX)", "Austin - Texas", "Austin (Hybrid)", "Austin - Remote", "Austin, Travis County, TX", "Austin, Travis County, TX, USA"}, rejects: []string{"Austin MN ‖ United States", "Austin - Minnesota", "Austin (MN)"}},
		{in: "Portland, OR", matches: []string{"Portland, Oregon"}, rejects: []string{"Portland ME ‖ United States"}},
		{in: "New York, NY", matches: []string{"Manhattan ‖ United States", "Brooklyn ‖ United States"}, rejects: []string{"New York Mills, MN"}},
		{in: "NYC", matches: []string{"Manhattan ‖ United States"}},
		{in: "San Francisco, CA", matches: []string{"San Francisco Office (Fremont St)", "San Francisco HQ"}, rejects: []string{"San Francisco ‖ Argentina"}},
		{in: "New Britain", matches: []string{"New Britain, CT"}, rejects: []string{"New York, NY"}},
		{in: "Northern Ireland", matches: []string{"Belfast, Northern Ireland"}, rejects: []string{"Reston, Northern Virginia"}},
		{in: "Cape Town, Western Cape, South Africa", matches: []string{"Cape Town, South Africa", "Cape Town"}, rejects: []string{"Cape Town ‖ United States"}},
		{in: "nyc metro", matches: []string{"Jersey City, NJ", "Hoboken", "New York, NY"}, rejects: []string{"Newark, DE"}},
		{in: "São Paulo", matches: []string{"Sao Paulo, Brazil", "São Paulo, SP"}, rejects: []string{"Rio de Janeiro"}},
		{in: "Wroclaw", matches: []string{"Wrocław, Poland", "Wroclaw"}, rejects: []string{"Krakow"}},
		{in: "Bucuresti", matches: []string{"Bucharest, Romania", "București"}, rejects: []string{"Cluj-Napoca"}},
		{in: "Taipei", matches: []string{"Taipei City, Taiwan", "New Taipei", "Taipei"}, rejects: []string{"Kaohsiung"}},
		{in: "Kuala Lumpur", matches: []string{"KL, Malaysia", "Kuala Lumpur"}, rejects: []string{"Penang"}},
		{in: "Seoul", matches: []string{"Seoul Special City, South Korea", "Seoul"}, rejects: []string{"Busan"}},
		{in: "Hong Kong", matches: []string{"Hong Kong SAR", "Hong Kong"}, rejects: []string{"Macau"}},
		{in: "Tokyo", matches: []string{"Tokyo-to, Japan", "Tokyo"}, rejects: []string{"Osaka"}},
		{in: "Brno", matches: []string{"Brno, Czechia", "Brünn"}, rejects: []string{"Prague"}},
	}
	for _, tc := range cases {
		got := locationFilterPattern(tc.in)
		if tc.in == "" {
			if got != tc.wantText {
				t.Fatalf("empty input: got %q", got)
			}
			continue
		}
		// Postgres ARE word boundaries \m / \M approximate to \b for this check.
		goPattern := regexp.MustCompile(`\\[mM]`).ReplaceAllString(got, `\b`)
		re, err := regexp.Compile("(?i)" + goPattern)
		if err != nil {
			t.Fatalf("%q: pattern %q does not compile: %v", tc.in, got, err)
		}
		for _, s := range tc.matches {
			if !re.MatchString(s) {
				t.Errorf("%q (pattern %q) should match %q", tc.in, got, s)
			}
		}
		for _, s := range tc.rejects {
			if re.MatchString(s) {
				t.Errorf("%q (pattern %q) should not match %q", tc.in, got, s)
			}
		}
	}
}

func TestClampBookmarkPriorityMatchesColumnCheck(t *testing.T) {
	for in, want := range map[int]int{-2: 0, 0: 0, 2: 2, 3: 3, 4: 3, 9: 3} {
		if got := clampBookmarkPriority(in); got != want {
			t.Errorf("clampBookmarkPriority(%d) = %d, want %d", in, got, want)
		}
	}
}

func TestLocationFilterContext(t *testing.T) {
	if _, country, exact := locationFilterContext("United Kingdom"); country != "United Kingdom" || !exact {
		t.Fatalf("United Kingdom context = (%q, %v), want (United Kingdom, true)", country, exact)
	}
	if _, country, exact := locationFilterContext("London, United Kingdom"); country != "United Kingdom" || exact {
		t.Fatalf("London context = (%q, %v), want (United Kingdom, false)", country, exact)
	}
	if _, country, exact := locationFilterContext("Texas"); country != "United States" || exact {
		t.Fatalf("Texas context = (%q, %v), want (United States, false)", country, exact)
	}
	for in, want := range map[string]string{"Canada": "Canada", "Remote, US": "United States", "Remote US": "United States"} {
		if _, country, exact := locationFilterContext(in); country != want || !exact {
			t.Errorf("%s context = (%q, %v), want (%s, true)", in, country, exact, want)
		}
	}
	for in, want := range map[string]string{"Austin TX": "United States", "Ontario, Canada": "Canada", "Toronto, ON": "Canada"} {
		if _, country, exact := locationFilterContext(in); country != want || exact {
			t.Errorf("%s context = (%q, %v), want (%s, false)", in, country, exact, want)
		}
	}
}

func TestDisplaySkillName(t *testing.T) {
	for in, want := range map[string]string{"aws": "AWS", "python": "Python", "Kafka": "Kafka", "postgresql": "PostgreSQL", "dbt": "dbt", "": ""} {
		if got := displaySkillName(in); got != want {
			t.Errorf("displaySkillName(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestLocationRemoteScopes(t *testing.T) {
	for in, want := range map[string]bool{
		"Remote": true, "Remote, US": true, "Remote - EMEA": true, "Remote Texas": true,
		"US Remote": true, "Work from home": true, "Fully remote (Canada)": true,
		"Austin, TX": false, "Berlin / Remote": false, "Europe": false, "": false,
	} {
		if got := locationAsksRemoteOnly(in); got != want {
			t.Errorf("locationAsksRemoteOnly(%q) = %v, want %v", in, got, want)
		}
	}
	for in, want := range map[string]bool{"EMEA": true, "Remote - Europe": true, "Remote, US": false, "Austin": false} {
		if got := locationNamesWorldRegion(in); got != want {
			t.Errorf("locationNamesWorldRegion(%q) = %v, want %v", in, got, want)
		}
	}
	// A world region never lets every remote job worldwide ride along.
	if (JobFilter{Location: "Remote - APAC"}).includeRemoteFor("") {
		t.Error("Remote - APAC should not ride along remote jobs")
	}
	if !(JobFilter{Location: "Austin, TX"}).includeRemoteFor("United States") {
		t.Error("Austin, TX should keep eligible US remote roles")
	}
}

// locationFilterPattern turns the free-text location filter into a
// case-insensitive Postgres regular expression (matched with `~*`).
func locationFilterPattern(raw string) string {
	pattern, _, _ := locationFilterContext(raw)
	return pattern
}
