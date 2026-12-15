package jobs

import (
	"testing"

	"github.com/LinearBits/linear-job/jobs/ingest"
)

func TestCompanyProviderCatalog(t *testing.T) {
	want := []string{
		"greenhouse", "lever", "ashby", "workable", "recruitee", "smartrecruiters",
		"workday", "rippling", "gem", "breezy", "personio", "bamboohr",
		"eightfold", "oraclehcm", "amazon", "atlassian", "successfactors",
		"pinpoint", "teamtailor", "dover", "jazzhr", "jobvite", "comeet",
		"icims", "phenom", "taleo", "career_jsonld", "oorwin", "bullhorn",
	}
	if len(ingest.ATSProviders) != len(want) {
		t.Fatalf("company provider count = %d, want %d", len(ingest.ATSProviders), len(want))
	}
	for _, provider := range want {
		if !ingest.IsATSProvider(provider) {
			t.Errorf("company provider %q is not enabled", provider)
		}
	}
	for _, feed := range []string{"manual", "remoteok", "usajobs", ""} {
		if ingest.IsATSProvider(feed) {
			t.Errorf("%q must not be a pollable board provider", feed)
		}
	}
}

func TestBoardTokenValidation(t *testing.T) {
	for _, valid := range []string{"acme", "acme-1", "acme_jobs", "WorkableTeam"} {
		if !ingest.ValidBoardToken("greenhouse", valid) {
			t.Errorf("valid board token %q was rejected", valid)
		}
	}
	for _, invalid := range []string{"", "https://example.com", "../admin", ".hidden", "acme..io", "acme.", "white space", "nvidia.wd5/Site"} {
		if ingest.ValidBoardToken("greenhouse", invalid) {
			t.Errorf("invalid board token %q was accepted", invalid)
		}
	}
	for _, valid := range []string{"mistral.ai", "careers.mural", "checkout.com"} {
		if !ingest.ValidBoardToken("ashby", valid) {
			t.Errorf("Ashby's domain-like board id %q was rejected", valid)
		}
	}
	for _, provider := range []string{"recruitee", "breezy", "personio", "bamboohr", "oorwin"} {
		if ingest.ValidBoardToken(provider, "evil.example") {
			t.Errorf("%s uses the token as a host label; a dotted token must be refused", provider)
		}
	}
	for _, valid := range []string{"nvidia.wd5/NVIDIAExternalCareerSite", "acme-corp.wd1/External_Careers"} {
		if !ingest.ValidBoardToken("workday", valid) {
			t.Errorf("valid workday token %q was rejected", valid)
		}
	}
	for _, invalid := range []string{"nvidia", "nvidia.wd5", "nvidia.wd5/", "../wd5/site", "NVIDIA.wd5/Site", "nvidia.wd5/site/extra"} {
		if ingest.ValidBoardToken("workday", invalid) {
			t.Errorf("invalid workday token %q was accepted", invalid)
		}
	}
}
