package ingest

import "testing"

func TestTitleTokenJaccardAndLocationCompatibility(t *testing.T) {
	if s := TitleTokenJaccard("Senior Backend Software Engineer", "Senior Backend Software Engineer - Remote"); s != 1.0 {
		t.Fatalf("expected 1.0 overlap after remote stopword strip, got %.2f", s)
	}
	if s := TitleTokenJaccard("Senior Software Engineer", "Junior Software Engineer"); s >= 0.85 {
		t.Fatalf("distinct seniority should stay below 0.85 threshold, got %.2f", s)
	}
	if s := TitleTokenJaccard("Staff Platform Engineer I", "Staff Platform Engineer II"); s >= 0.85 {
		t.Fatalf("distinct Roman levels should stay below 0.85 threshold, got %.2f", s)
	}
	if !LocationsCompatibleForFuzzy("Chicago, IL", false, "Chicago, Illinois, United States", false) {
		t.Fatal("expected Chicago variants to be compatible")
	}
	if LocationsCompatibleForFuzzy("Austin, TX", false, "London, UK", false) {
		t.Fatal("expected distinct office cities not to merge")
	}
	if !LocationsCompatibleForFuzzy("Remote - US", true, "Anywhere", true) {
		t.Fatal("expected remote variants to be compatible")
	}
}

func TestCompanyWinnerScorePrefersDirectCuratedATS(t *testing.T) {
	direct := companyCandidateRow{
		ID:          "1",
		Name:        "Allstate",
		Provider:    "workday",
		AutoCreated: false,
		PollEnabled: true,
		ActiveJobs:  40,
	}
	agg := companyCandidateRow{
		ID:          "2",
		Name:        "Allstate",
		Provider:    "remoteok",
		AutoCreated: true,
		PollEnabled: false,
		ActiveJobs:  120,
	}
	if companyWinnerScore(direct) <= companyWinnerScore(agg) {
		t.Fatalf("expected curated direct ATS (%d) to outrank auto-created aggregator (%d)", companyWinnerScore(direct), companyWinnerScore(agg))
	}
}
