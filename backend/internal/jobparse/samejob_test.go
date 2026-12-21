package jobparse

import "testing"

func TestSameJobKeyMatchesOneRoleAcrossSites(t *testing.T) {
	type posting struct{ company, title, location string }
	base := posting{"Acme, Inc.", "Senior Software Engineer", "San Francisco, CA"}
	want := SameJobKey(base.company, base.title, base.location)
	if want == "" {
		t.Fatal("no key for a complete posting")
	}
	for _, p := range []posting{
		{"Acme", "Sr. Software Engineer", ""},
		{"ACME Careers", "Senior Software Engineer (Remote)", "Remote"},
		{"The Acme Corporation", "Senior Software Engineer - San Francisco, CA", "San Francisco, CA"},
		{"Acme", "Senior Software Engineer - San Francisco, CA", "San Francisco, California, United States"},
		{"Acme", "Senior Software Engineer - San Francisco, CA", ""},
		{"Acme", "Senior Software Engineer | Acme", "San Francisco"},
		{"Acme", "Senior Software Engineer, San Francisco", "San Francisco, California, United States"},
		{"Acme", "Senior Software Engineer (R-123456)", ""},
	} {
		if got := SameJobKey(p.company, p.title, p.location); got != want {
			t.Errorf("SameJobKey(%q, %q, %q) = %q, want %q", p.company, p.title, p.location, got, want)
		}
	}
}

func TestSameJobKeyKeepsDifferentRolesApart(t *testing.T) {
	base := SameJobKey("Acme", "Software Engineer", "Austin, TX")
	for _, p := range [][2]string{
		{"Acme", "Senior Software Engineer"},
		{"Acme", "Software Engineer II"},
		{"Acme", "Software Engineer, Payments"},
		{"Acme", "Software Engineer - Infrastructure"},
		{"Apex", "Software Engineer"},
	} {
		if got := SameJobKey(p[0], p[1], "Austin, TX"); got == base {
			t.Errorf("%q at %q shares a key with Software Engineer at Acme", p[1], p[0])
		}
	}
	if SameJobKey("Acme", "C++ Developer", "") == SameJobKey("Acme", "C# Developer", "") {
		t.Error("C++ and C# roles share a key")
	}
	if SameJobKey("Acme", "Software Engineer II", "") != SameJobKey("Acme", "Software Engineer 2", "") {
		t.Error("level II and level 2 differ")
	}
}

func TestSameJobKeyNeedsAnEmployerAndTitle(t *testing.T) {
	for _, p := range [][2]string{{"", "Engineer"}, {"Acme", ""}, {"Confidential", "Engineer"}, {"Stealth Startup", "Engineer"}} {
		if got := SameJobKey(p[0], p[1], ""); got != "" {
			t.Errorf("SameJobKey(%q, %q) = %q, want none", p[0], p[1], got)
		}
	}
}

func TestCompareJobPlaces(t *testing.T) {
	for _, tc := range []struct {
		a, b string
		want PlaceMatch
	}{
		{"San Francisco, CA", "San Francisco, California, United States", PlaceSame},
		{"New York City, NY", "New York, NY (Hybrid)", PlaceSame},
		{"Remote", "Remote - United States", PlaceSame},
		{"Austin, TX; Denver, CO", "Denver, CO", PlaceSame},
		{"Greater Boston Area", "Boston, MA", PlaceSame},
		{"US, CA, Santa Clara", "Santa Clara, CA", PlaceSame},
		{"500 Congress Ave, Austin, TX 78701", "Austin, TX", PlaceSame},
		{"San Francisco Bay Area", "San Francisco, CA", PlaceSame},
		{"NYC", "New York, NY", PlaceSame},
		{"Multiple Locations", "Austin, TX", PlaceUnknown},
		{"Buffalo, New York", "New York, NY", PlaceDifferent},
		{"Austin, TX", "Denver, CO", PlaceDifferent},
		{"Remote - Germany", "Remote - United States", PlaceDifferent},
		{"Remote", "Austin, TX", PlaceUnknown},
		{"United States", "Austin, TX", PlaceUnknown},
		{"", "Austin, TX", PlaceUnknown},
	} {
		if got := CompareJobPlaces(tc.a, tc.b); got != tc.want {
			t.Errorf("CompareJobPlaces(%q, %q) = %d, want %d", tc.a, tc.b, got, tc.want)
		}
		if got := CompareJobPlaces(tc.b, tc.a); got != tc.want {
			t.Errorf("CompareJobPlaces(%q, %q) = %d, want %d", tc.b, tc.a, got, tc.want)
		}
	}
}
