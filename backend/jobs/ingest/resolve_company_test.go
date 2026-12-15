package ingest

import (
	"encoding/json"
	"testing"
)

func TestDomainConfidenceScore(t *testing.T) {
	if domainConfidenceScore("high") != 95 {
		t.Fatal("high")
	}
	if domainConfidenceScore("medium") != 70 {
		t.Fatal("medium")
	}
	if domainConfidenceScore("guess") != 30 {
		t.Fatal("guess")
	}
}

func TestSourceAlreadySatisfied(t *testing.T) {
	d := &companyDraft{Sources: map[string]fieldSource{}}
	if sourceAlreadySatisfied(d, enrichSourceDomain) {
		t.Fatal("empty domain should not be satisfied")
	}
	d.Domain = "acme.com"
	if !sourceAlreadySatisfied(d, enrichSourceDomain) {
		t.Fatal("domain set should satisfy domain source")
	}
	if sourceAlreadySatisfied(d, enrichSourceWebsite) {
		t.Fatal("website empty")
	}
	d.WebsiteURL = "https://acme.com"
	if sourceAlreadySatisfied(d, enrichSourceWebsite) {
		t.Fatal("website url alone must not suppress careers/description enrichment")
	}
	d.CareersURL = "https://acme.com/careers"
	d.ShortDescription = "A company"
	if !sourceAlreadySatisfied(d, enrichSourceWebsite) {
		t.Fatal("website with careers url and short description should satisfy website source")
	}
	if sourceAlreadySatisfied(d, enrichSourceWikidata) {
		t.Fatal("partial wikidata fields must not skip remaining wikidata metadata")
	}
	d.Industry = "Software"
	d.LinkedinURL = "https://linkedin.com/company/acme"
	d.HQCountry = "United States"
	if !sourceAlreadySatisfied(d, enrichSourceWikidata) {
		t.Fatal("full wikidata metadata should satisfy wikidata source")
	}
	if sourceAlreadySatisfied(d, enrichSourceLogo) {
		t.Fatal("logo empty")
	}
	d.LogoURL = "/api/jobs/companies/x/logo"
	if !sourceAlreadySatisfied(d, enrichSourceLogo) {
		t.Fatal("logo set")
	}
}

func TestBoardLinkedPayloadMarshalsControlChars(t *testing.T) {
	raw, err := json.Marshal(map[string]string{
		"boardId":   "b1",
		"boardSlug": "acme\"\ncorp\t",
	})
	if err != nil {
		t.Fatal(err)
	}
	if !json.Valid(raw) {
		t.Fatalf("expected valid JSON, got %s", raw)
	}
}

func TestCompanyNamesMatchKeepsDistinctEmployersApart(t *testing.T) {
	same := [][2]string{
		{"KLA", "KLA Corporation"},
		{"T-Mobile", "TMobile"},
		{"Peraton", "Peraton Inc."},
		{"Qualcomm", "QUALCOMM"},
	}
	for _, p := range same {
		if !companyNamesMatch(p[0], p[1]) {
			t.Errorf("companyNamesMatch(%q, %q) = false, want true", p[0], p[1])
		}
	}
	// Real boards one shared apply host had filed under a single employer.
	distinct := [][2]string{
		{"Peraton", "Charles Schwab"},
		{"Peraton", "SAS"},
		{"Peraton", "General Dynamics"},
		{"Cummins", "Dell Technologies"},
		{"Cummins", "Texas Instruments"},
		{"Qualcomm", "PayPal"},
		{"Qualcomm", "John Deere"},
		{"Chewy", "Guidewire"},
		{"Synopsys", "Mettler Toledo"},
		{"General Dynamics", "General Dynamics Mission Systems"},
		{"", ""},
	}
	for _, p := range distinct {
		if companyNamesMatch(p[0], p[1]) {
			t.Errorf("companyNamesMatch(%q, %q) = true, want false", p[0], p[1])
		}
	}
}

func TestResolveDomainIgnoresSharedApplyHosts(t *testing.T) {
	for _, applyURL := range []string{
		"https://careers-peraton.icims.com/jobs/151234/job",
		"https://chewy.wd5.myworkdaysite.com/en-US/recruiting/chewy/job/1",
		"https://edbz.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/1",
		"https://qualcomm.eightfold.ai/careers/job/1",
		"https://intelliforce.applytojob.com/apply/abc",
		"https://synopsys.avature.net/en_US/careers/JobDetail/1",
		"https://recruiting.paylocity.com/Recruiting/Jobs/Details/1",
		"https://i3.jibeapply.com/jobs/1",
	} {
		if domain, confidence := resolveDomain("", "Charles Schwab", applyURL); confidence != "guess" {
			t.Errorf("resolveDomain(%q) = %q (%s), want a name guess, not the shared host", applyURL, domain, confidence)
		}
	}
	if domain, confidence := resolveDomain("", "Peraton", "https://jobs.peraton.com/apply/1"); domain != "peraton.com" || confidence != "medium" {
		t.Fatalf("employer-owned apply host = %q (%s), want peraton.com (medium)", domain, confidence)
	}
}
