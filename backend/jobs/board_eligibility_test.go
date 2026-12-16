package jobs

import (
	"reflect"
	"testing"
)

func TestEligibilityFromVault(t *testing.T) {
	if got := eligibilityFromVault(nil); got.available() {
		t.Fatalf("nil vault = %+v", got)
	}
	got := eligibilityFromVault(&ApplicantProfile{
		NeedsSponsorship:    boolRef(true),
		AuthorizedCountries: []string{"CA", "United Kingdom"},
		SecurityClearance:   "None",
	})
	if got.Sponsorship != sponsorshipNotFalse || !got.ExcludeClearance {
		t.Fatalf("vault eligibility = %+v", got)
	}
	if !reflect.DeepEqual(got.OKCountries, []string{"Canada", "United Kingdom"}) {
		t.Fatalf("ok countries = %v", got.OKCountries)
	}
	got = eligibilityFromVault(&ApplicantProfile{NeedsSponsorship: boolRef(false), SecurityClearance: "TS/SCI"})
	if got.available() {
		t.Fatalf("no sponsorship need, cleared = %+v", got)
	}
}

func TestApplyEligibilityDefaultsFromVault(t *testing.T) {
	vault := vaultEligibility{Sponsorship: sponsorshipNotFalse, OKCountries: []string{"Canada"}, ExcludeClearance: true}
	var f JobFilter
	got := applyEligibility(&f, eligibilityChoice{}, vault)
	if f.Sponsorship != sponsorshipNotFalse || !f.ExcludeClearance || !reflect.DeepEqual(f.SponsorshipOKCountries, []string{"Canada"}) {
		t.Fatalf("filter = %+v", f)
	}
	if !got.Available || !got.Applied || !got.FromVault {
		t.Fatalf("eligibility = %+v", got)
	}
}

func TestApplyEligibilityOptOutAndExplicitValues(t *testing.T) {
	vault := vaultEligibility{Sponsorship: sponsorshipNotFalse, ExcludeClearance: true}
	var off JobFilter
	got := applyEligibility(&off, eligibilityChoice{EligibleOnly: boolRef(false)}, vault)
	if off.Sponsorship != "" || off.ExcludeClearance || got.Applied || !got.Available {
		t.Fatalf("opted out: filter = %+v, eligibility = %+v", off, got)
	}
	var explicit JobFilter
	applyEligibility(&explicit, eligibilityChoice{Sponsorship: "true", explicitSponsorship: true, ExcludeClearance: boolRef(false)}, vault)
	if explicit.Sponsorship != "true" || explicit.ExcludeClearance || len(explicit.SponsorshipOKCountries) != 0 {
		t.Fatalf("explicit = %+v", explicit)
	}
	var anyValue JobFilter
	applyEligibility(&anyValue, eligibilityChoice{explicitSponsorship: true}, vault)
	if anyValue.Sponsorship != "" || !anyValue.ExcludeClearance {
		t.Fatalf("sponsorship=any = %+v", anyValue)
	}
}

func TestApplyEligibilityWithoutVaultKeepsManualFilters(t *testing.T) {
	var f JobFilter
	got := applyEligibility(&f, eligibilityChoice{Sponsorship: sponsorshipNotFalse, explicitSponsorship: true, ExcludeClearance: boolRef(true)}, vaultEligibility{})
	if f.Sponsorship != sponsorshipNotFalse || !f.ExcludeClearance || got.Available || got.FromVault || !got.Applied {
		t.Fatalf("filter = %+v, eligibility = %+v", f, got)
	}
}

func TestParseEligibilityChoice(t *testing.T) {
	choice, bad := parseEligibilityChoice("false", "any", "1")
	if bad != "" || choice.EligibleOnly == nil || *choice.EligibleOnly || !choice.explicitSponsorship || choice.Sponsorship != "" ||
		choice.ExcludeClearance == nil || !*choice.ExcludeClearance {
		t.Fatalf("choice = %+v, bad = %q", choice, bad)
	}
	for _, in := range [][3]string{{"maybe", "", ""}, {"", "sometimes", ""}, {"", "", "yes"}} {
		if _, bad := parseEligibilityChoice(in[0], in[1], in[2]); bad == "" {
			t.Fatalf("parseEligibilityChoice(%q) accepted", in)
		}
	}
}

func TestEligibilityFromVaultCitizenship(t *testing.T) {
	got := eligibilityFromVault(&ApplicantProfile{NeedsSponsorship: boolRef(true), AuthorizedCountries: []string{"CA", "United Kingdom"}})
	if !got.ExcludeCitizenship || !got.available() {
		t.Fatalf("vault eligibility = %+v", got)
	}
	if !reflect.DeepEqual(got.CitizenshipBarred, []string{"citizenship:au", "citizenship:us"}) {
		t.Fatalf("barred = %v", got.CitizenshipBarred)
	}
	if !reflect.DeepEqual(got.CitizenOf, []string{"Canada", "United Kingdom"}) {
		t.Fatalf("citizen of = %v", got.CitizenOf)
	}
	// A U.S. national who lists no countries and needs no sponsorship: the
	// vault does not say enough to rule them out of anything.
	got = eligibilityFromVault(&ApplicantProfile{Nationality: "United States", NeedsSponsorship: boolRef(false)})
	if got.ExcludeCitizenship || got.available() {
		t.Fatalf("silent vault = %+v", got)
	}
	// Nationality counts as citizenship alongside the listed countries.
	got = eligibilityFromVault(&ApplicantProfile{Nationality: "USA", AuthorizedCountries: []string{"Germany"}})
	if !reflect.DeepEqual(got.CitizenshipBarred, []string{"citizenship:au", "citizenship:ca", "citizenship:uk"}) ||
		!reflect.DeepEqual(got.CitizenOf, []string{"Germany", "United States"}) {
		t.Fatalf("nationality = %+v", got)
	}
	// Needs sponsorship, lists nothing: every named citizenship is barred.
	got = eligibilityFromVault(&ApplicantProfile{NeedsSponsorship: boolRef(true)})
	if len(got.CitizenshipBarred) != 4 || len(got.CitizenOf) != 0 || !got.ExcludeCitizenship {
		t.Fatalf("needs sponsorship = %+v", got)
	}
}

// The board filter and AI Apply's citizenship-required skip read the vault
// the same way.
func TestVaultCitizenshipsMatchesApplySkip(t *testing.T) {
	vaults := []*ApplicantProfile{
		{NeedsSponsorship: boolRef(true), AuthorizedCountries: []string{"CA"}},
		{NeedsSponsorship: boolRef(true)},
		{Nationality: "United States", AuthorizedCountries: []string{"EU"}},
		{Nationality: "Canada", NeedsSponsorship: boolRef(false)},
		{},
	}
	for i, vault := range vaults {
		keys, known := vaultCitizenships(vault)
		listed := authorizedCountryKeys(vault.AuthorizedCountries)
		for _, country := range []string{"US", "CA", "GB", "AU", "DE", "FR"} {
			board := known && !keys[country]
			if apply := notCitizenOf(vault, listed, country); board != apply {
				t.Errorf("vault %d, %s: board barred %v, AI Apply %v", i, country, board, apply)
			}
		}
	}
}

func TestApplyEligibilitySetsCitizenshipFromVault(t *testing.T) {
	vault := vaultEligibility{ExcludeCitizenship: true, CitizenshipBarred: []string{"citizenship:us"}, CitizenOf: []string{"Canada"}}
	var f JobFilter
	got := applyEligibility(&f, eligibilityChoice{}, vault)
	if !f.ExcludeCitizenship || !reflect.DeepEqual(f.CitizenshipBarred, []string{"citizenship:us"}) || !reflect.DeepEqual(f.CitizenOfCountries, []string{"Canada"}) {
		t.Fatalf("filter = %+v", f)
	}
	if !got.Applied || !got.FromVault || !got.ExcludeCitizenship {
		t.Fatalf("eligibility = %+v", got)
	}
	var off JobFilter
	if got := applyEligibility(&off, eligibilityChoice{EligibleOnly: boolRef(false)}, vault); off.ExcludeCitizenship || got.Applied {
		t.Fatalf("opted out: filter = %+v, eligibility = %+v", off, got)
	}
	var overrideOff JobFilter
	if got := applyEligibility(&overrideOff, eligibilityChoice{ExcludeCitizenship: boolRef(false)}, vault); overrideOff.ExcludeCitizenship || got.ExcludeCitizenship {
		t.Fatalf("explicit false must override vault citizenship filter: filter=%+v got=%+v", overrideOff, got)
	}
	var explicitOn JobFilter
	if got := applyEligibility(&explicitOn, eligibilityChoice{ExcludeCitizenship: boolRef(true)}, vaultEligibility{}); !explicitOn.ExcludeCitizenship || len(explicitOn.CitizenshipBarred) == 0 || !got.Applied {
		t.Fatalf("explicit true without vault must filter citizenship codes: filter=%+v got=%+v", explicitOn, got)
	}
}
