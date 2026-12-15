package ingest

import (
	"testing"
)

func TestCompanyNormalizedKey(t *testing.T) {
	cases := []struct {
		in, want string
	}{
		{"Acme Corp", "acme"},
		{"Acme, Inc.", "acme"},
		{"  Foo   Bar  LLC ", "foo bar"},
		{"Stripe", "stripe"},
	}
	for _, tc := range cases {
		got := companyNormalizedKey(tc.in)
		if got != tc.want {
			t.Errorf("companyNormalizedKey(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestCanonicalCompanySlug(t *testing.T) {
	got := canonicalCompanySlug("Acme Corp")
	if got != "acme" {
		t.Fatalf("slug = %q, want acme", got)
	}
	got = canonicalCompanySlug("Foo & Bar, Inc.")
	if got != "foo-bar" {
		t.Fatalf("slug = %q, want foo-bar", got)
	}
}

func TestSetFieldDoesNotDowngrade(t *testing.T) {
	d := &companyDraft{Sources: map[string]fieldSource{}}
	d.setField("short_description", "from wikidata", "wikidata", 80)
	d.setField("short_description", "from website", "website", 55)
	if d.ShortDescription != "from wikidata" {
		t.Fatalf("downgraded description to %q", d.ShortDescription)
	}
	d.setField("short_description", "better wikidata", "wikidata", 90)
	if d.ShortDescription != "better wikidata" {
		t.Fatalf("same-or-higher confidence should upgrade, got %q", d.ShortDescription)
	}
}

func TestSetFieldFillsEmpty(t *testing.T) {
	d := &companyDraft{Sources: map[string]fieldSource{}}
	d.setField("industry", "Software", "wikidata", 75)
	if d.Industry != "Software" {
		t.Fatalf("got %q", d.Industry)
	}
	if len(d.Changed) != 1 || d.Changed[0] != "industry" {
		t.Fatalf("changed = %#v", d.Changed)
	}
}

func TestEmployeeRangeBucket(t *testing.T) {
	if got := employeeRangeBucket(3); got != "1-10" {
		t.Fatalf("got %q", got)
	}
	if got := employeeRangeBucket(250); got != "201-500" {
		t.Fatalf("got %q", got)
	}
	if got := employeeRangeBucket(20000); got != "10000+" {
		t.Fatalf("got %q", got)
	}
}

func TestContentHashStable(t *testing.T) {
	d := &companyDraft{
		Name: "Acme", Domain: "acme.com", ShortDescription: "hi", Sources: map[string]fieldSource{},
	}
	a := d.contentHash()
	b := d.contentHash()
	if a != b || a == "" {
		t.Fatalf("hash unstable or empty: %q %q", a, b)
	}
	d.Industry = "Tech"
	if d.contentHash() == a {
		t.Fatal("hash should change when fields change")
	}
}

func TestEnrichmentStatus(t *testing.T) {
	d := &companyDraft{Sources: map[string]fieldSource{}}
	if d.enrichmentStatus() != "pending" {
		t.Fatalf("empty should be pending, got %s", d.enrichmentStatus())
	}
	d.ShortDescription = "x"
	d.Industry = "y"
	if d.enrichmentStatus() != "partial" {
		t.Fatalf("got %s", d.enrichmentStatus())
	}
	d.WebsiteURL = "https://a.com"
	d.Domain = "a.com"
	d.LogoURL = "/logo"
	if d.enrichmentStatus() != "enriched" {
		t.Fatalf("got %s", d.enrichmentStatus())
	}
}
