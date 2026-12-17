package employer

import "testing"

func TestEmployerCatalogFieldsNormalizeCompAndApplyURL(t *testing.T) {
	minVal, maxVal := 150000, 190000
	applyURL, canonURL, cMin, cMax, cCurr, cUnit := employerCatalogFields(Posting{
		ApplicationRoute: "external",
		ApplyURL:         "https://www.Careers.Acme.example/jobs/123/?utm_source=linkedin&team=core#top",
		SalaryMin:        &minVal,
		SalaryMax:        &maxVal,
		SalaryCurrency:   " USD ",
	})
	if applyURL != "https://www.Careers.Acme.example/jobs/123/?utm_source=linkedin&team=core#top" {
		t.Fatalf("applyURL = %q", applyURL)
	}
	if canonURL != "careers.acme.example/jobs/123?team=core" {
		t.Fatalf("canonicalApplyURL = %q, want careers.acme.example/jobs/123?team=core", canonURL)
	}
	if cMin == nil || *cMin != 150000 || cMax == nil || *cMax != 190000 || cCurr != "USD" || cUnit != "year" {
		t.Fatalf("comp = (%v, %v, %q, %q)", cMin, cMax, cCurr, cUnit)
	}

	_, internalCanon, cMin2, cMax2, cCurr2, cUnit2 := employerCatalogFields(Posting{
		ApplicationRoute: "internal",
		ApplyURL:         "",
		SalaryCurrency:   "USD",
	})
	if internalCanon != "" || cMin2 != nil || cMax2 != nil || cCurr2 != "" || cUnit2 != "" {
		t.Fatalf("expected empty comp/canon for unsalaried internal posting, got (%q, %v, %v, %q, %q)", internalCanon, cMin2, cMax2, cCurr2, cUnit2)
	}
}
