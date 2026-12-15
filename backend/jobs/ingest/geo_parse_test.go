package ingest

import "testing"

func TestParseGeoTarget(t *testing.T) {
	cases := []struct {
		loc  string
		want geoTarget
		ok   bool
	}{
		{"Chicago, IL", geoTarget{City: "Chicago", Admin1: "Illinois", CountryCode: "US", HasAlt: true, AltCountryCode: "IL"}, true},
		{"Toronto, CA", geoTarget{City: "Toronto", CountryCode: "CA"}, true},
		{"Munich, DE", geoTarget{City: "Munich", CountryCode: "DE"}, true},
		{"Heidelberg, DE", geoTarget{City: "Heidelberg", CountryCode: "DE"}, true},
		{"Tel Aviv, IL", geoTarget{City: "Tel Aviv", CountryCode: "IL"}, true},
		{"Bengaluru, IN", geoTarget{City: "Bengaluru", CountryCode: "IN"}, true},
		{"Buenos Aires, AR", geoTarget{City: "Buenos Aires", CountryCode: "AR"}, true},
		{"Bogotá, CO", geoTarget{City: "Bogotá", CountryCode: "CO"}, true},
		{"Jakarta, ID", geoTarget{City: "Jakarta", CountryCode: "ID"}, true},
		{"Chicago, IL 60601, United States", geoTarget{City: "Chicago", Admin1: "Illinois", CountryCode: "US"}, true},
		{"Remote — Chicago, IL", geoTarget{City: "Chicago", Admin1: "Illinois", CountryCode: "US", HasAlt: true, AltCountryCode: "IL"}, true},
		{"Hybrid - Austin, Texas", geoTarget{City: "Austin", Admin1: "Texas", CountryCode: "US"}, true},
		{"New York, NY (Hybrid)", geoTarget{City: "New York", Admin1: "New York", CountryCode: "US"}, true},
		{"New York", geoTarget{City: "New York", Admin1: "", CountryCode: ""}, true},
		{"NYC", geoTarget{City: "New York", Admin1: "New York", CountryCode: "US"}, true},
		{"SF Bay Area", geoTarget{City: "San Francisco", Admin1: "California", CountryCode: "US"}, true},
		{"Washington, DC", geoTarget{City: "Washington", Admin1: "District of Columbia", CountryCode: "US"}, true},
		{"Seattle, Washington", geoTarget{City: "Seattle", Admin1: "Washington", CountryCode: "US"}, true},
		{"US-CA-San Francisco", geoTarget{City: "San Francisco", Admin1: "California", CountryCode: "US"}, true},
		{"Greater Boston Area", geoTarget{City: "Boston", Admin1: "", CountryCode: ""}, true},
		{"London, UK", geoTarget{City: "London", Admin1: "", CountryCode: "GB"}, true},
		{"Toronto, ON, Canada", geoTarget{City: "Toronto", Admin1: "", CountryCode: "CA"}, true},
		{"Berlin, Germany; Remote", geoTarget{City: "Berlin", Admin1: "", CountryCode: "DE"}, true},
		{"Remote; Denver, CO, USA", geoTarget{City: "Denver", Admin1: "Colorado", CountryCode: "US"}, true},
		{"Bangalore, India", geoTarget{City: "Bengaluru", Admin1: "", CountryCode: "IN"}, true},
		{"ONSITE (Jersey City, NJ)", geoTarget{City: "Jersey City", Admin1: "New Jersey", CountryCode: "US"}, true},
		{"ONSITE (NYC,US)", geoTarget{City: "New York", Admin1: "New York", CountryCode: "US"}, true},
		{"Detroit preferred; remote considered, United States", geoTarget{City: "Detroit"}, true},
		{"Based in Austin, TX but remote-first structure", geoTarget{City: "Austin"}, true},
		{"Remote in USA; Hoover, AL", geoTarget{City: "Hoover", Admin1: "Alabama", CountryCode: "US"}, true},
		{"HYBRID NYC or REMOTE (US/CAN)", geoTarget{City: "New York", Admin1: "New York", CountryCode: "US"}, true},
		{"Munich, DE; Lisbon, PT", geoTarget{City: "Munich", CountryCode: "DE"}, true},
		{"Woodland Hills, LA", geoTarget{City: "Woodland Hills", Admin1: "Louisiana", CountryCode: "US", HasAlt: true, AltAdmin1: "California", AltCountryCode: "US"}, true},
		{"Anywhere in the World, 🇺🇸 United States of America", geoTarget{}, false},
		{"REMOTE (US Citizenship Required)", geoTarget{}, false},
		{"Remote, US only", geoTarget{}, false},
		{"USA Only", geoTarget{}, false},
		{"Europe, LATAM, APAC, the U.S., Canada", geoTarget{}, false},
		{"United States, United Kingdom, Canada, Australia + 35 other countries", geoTarget{}, false},
		{"North America, South America, Europe REMOTE", geoTarget{}, false},
		{"https://govstar.us; Remote (U.S. Eastern/Central Time)", geoTarget{}, false},

		{"United States", geoTarget{}, false},
		{"USA", geoTarget{}, false},
		{"Remote, United States", geoTarget{}, false},
		{"Remote - US", geoTarget{}, false},
		{"Illinois", geoTarget{}, false},
		{"California, United States", geoTarget{}, false},
		{"Remote", geoTarget{}, false},
		{"Worldwide", geoTarget{}, false},
		{"EMEA", geoTarget{}, false},
		{"Germany", geoTarget{}, false},
		{"", geoTarget{}, false},
	}
	for _, tc := range cases {
		got, ok := parseGeoTarget(tc.loc)
		if ok != tc.ok || got != tc.want {
			t.Errorf("parseGeoTarget(%q) = %+v, %v; want %+v, %v", tc.loc, got, ok, tc.want, tc.ok)
		}
	}
}

func TestPickGeoCandidateRejectsCoarseAndWrongState(t *testing.T) {
	country := geoCandidate{Latitude: 39.76, Longitude: -98.5, FeatureCode: "PCLI", CountryCode: "US"}
	oregon := geoCandidate{Latitude: 45.5, Longitude: -122.7, FeatureCode: "PPLA2", CountryCode: "US", Admin1: "Oregon"}
	maine := geoCandidate{Latitude: 43.7, Longitude: -70.3, FeatureCode: "PPLA2", CountryCode: "US", Admin1: "Maine"}
	mexico := geoCandidate{Latitude: 28.6, Longitude: -100.9, FeatureCode: "PPL", CountryCode: "MX", Admin1: "Coahuila"}

	if _, ok := pickGeoCandidate(geoTarget{City: "United States", CountryCode: "US"}, []geoCandidate{country}); ok {
		t.Fatal("a country is not a place")
	}
	if got, ok := pickGeoCandidate(geoTarget{City: "Portland", Admin1: "Maine", CountryCode: "US"}, []geoCandidate{oregon, maine}); !ok || got != maine {
		t.Fatalf("Portland, ME picked %+v, %v", got, ok)
	}
	if got, ok := pickGeoCandidate(geoTarget{City: "Portland"}, []geoCandidate{country, oregon, maine}); !ok || got != oregon {
		t.Fatalf("bare Portland picked %+v, %v", got, ok)
	}
	if _, ok := pickGeoCandidate(geoTarget{City: "Lyons", Admin1: "Illinois", CountryCode: "US"}, []geoCandidate{oregon, mexico}); ok {
		t.Fatal("no candidate in the named state must mean no geocode")
	}
}

func TestGeoTargetSearchesFallBackToAltAndSaint(t *testing.T) {
	got := geoTarget{City: "St Louis Park", Admin1: "Minnesota", CountryCode: "US"}.searches()
	if len(got) != 2 || got[1].City != "Saint Louis Park" || got[1].Admin1 != "Minnesota" {
		t.Fatalf("searches = %+v", got)
	}
	got = geoTarget{City: "Chicago", Admin1: "Illinois", CountryCode: "US", HasAlt: true, AltCountryCode: "IL"}.searches()
	if len(got) != 2 || got[1].Admin1 != "" || got[1].CountryCode != "IL" {
		t.Fatalf("searches = %+v", got)
	}
}
