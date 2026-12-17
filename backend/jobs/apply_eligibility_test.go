package jobs

import (
	"strings"
	"testing"
)

func boolRef(v bool) *bool { return &v }

func TestApplySkipReason(t *testing.T) {
	remote := func(country, location string) JobSummary {
		return JobSummary{ID: "j", Title: "Backend Engineer", WorkMode: "remote", Remote: true, Country: country, Location: location}
	}
	onsite := JobSummary{ID: "j", Title: "Backend Engineer", WorkMode: "on_site", Country: "Canada", Location: "Toronto"}
	noSponsor := remote("United States", "Remote - US")
	noSponsor.Sponsorship = boolRef(false)
	noSponsor.SponsorshipDetails = "no_sponsorship"
	cleared := remote("United States", "Remote - US")
	cleared.Sponsorship, cleared.SponsorshipDetails = boolRef(false), "clearance_or_citizenship"
	clearanceTitle := remote("United States", "Remote - US")
	clearanceTitle.Title = "Engineer (Top Secret clearance)"

	cases := []struct {
		name           string
		job            JobSummary
		vault          *ApplicantProfile
		needsClearance bool
		want           string
	}{
		{"no vault", remote("Canada", "Remote - Canada"), nil, false, ""},
		{"empty vault", remote("Canada", "Remote - Canada"), &ApplicantProfile{}, false, ""},
		{"remote outside listed countries", remote("Canada", "Remote - Canada"), &ApplicantProfile{AuthorizedCountries: []string{"United States"}}, false, applySkipCountry},
		{"remote in a listed country by alias", remote("United States", "Remote - US"), &ApplicantProfile{AuthorizedCountries: []string{"USA"}}, false, ""},
		{"remote in a listed country by code", remote("Germany", "Remote - Berlin"), &ApplicantProfile{AuthorizedCountries: []string{"de"}}, false, ""},
		{"EU covers a member state", remote("Germany", "Remote - Berlin"), &ApplicantProfile{AuthorizedCountries: []string{"EU"}}, false, ""},
		{"EU does not cover the UK", remote("United Kingdom", "Remote - London"), &ApplicantProfile{AuthorizedCountries: []string{"EU"}}, false, applySkipCountry},
		{"remote anywhere stays allowed", remote("Canada", "Remote - Worldwide"), &ApplicantProfile{AuthorizedCountries: []string{"United States"}}, false, ""},
		{"unknown country stays allowed", remote("", "Remote"), &ApplicantProfile{AuthorizedCountries: []string{"United States"}}, false, ""},
		{"on-site roles are not the country rule's", onsite, &ApplicantProfile{AuthorizedCountries: []string{"United States"}}, false, ""},
		{"work authorized at home only", remote("Canada", "Remote - Canada"), &ApplicantProfile{WorkAuthorized: boolRef(true), Country: "United States"}, false, applySkipCountry},
		{"work authorized at home, role at home", remote("United States", "Remote - US"), &ApplicantProfile{WorkAuthorized: boolRef(true), Country: "US"}, false, ""},
		{"not work authorized lists nothing", remote("Canada", "Remote - Canada"), &ApplicantProfile{WorkAuthorized: boolRef(false), Country: "United States"}, false, ""},
		{"needs sponsorship, role offers none", noSponsor, &ApplicantProfile{NeedsSponsorship: boolRef(true)}, false, applySkipSponsorship},
		{"needs sponsorship elsewhere, authorized here", noSponsor, &ApplicantProfile{NeedsSponsorship: boolRef(true), AuthorizedCountries: []string{"United States"}}, false, ""},
		{"sponsorship unknown", remote("United States", "Remote - US"), &ApplicantProfile{NeedsSponsorship: boolRef(true)}, false, ""},
		{"no sponsorship needed", noSponsor, &ApplicantProfile{NeedsSponsorship: boolRef(false)}, false, ""},
		{"clearance required, candidate has none", cleared, &ApplicantProfile{SecurityClearance: "None"}, true, applySkipClearance},
		{"clearance in the title", clearanceTitle, &ApplicantProfile{SecurityClearance: "no"}, true, applySkipClearance},
		{"citizenship only, not clearance", cleared, &ApplicantProfile{SecurityClearance: "None"}, false, ""},
		{"candidate holds a clearance", cleared, &ApplicantProfile{SecurityClearance: "Top Secret"}, true, ""},
		{"clearance left blank", cleared, &ApplicantProfile{}, true, ""},
		{"country wins over sponsorship", func() JobSummary { j := noSponsor; j.Country, j.Location = "Canada", "Remote - Canada"; return j }(),
			&ApplicantProfile{AuthorizedCountries: []string{"United States"}, NeedsSponsorship: boolRef(true)}, false, applySkipCountry},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := applySkipReason(tc.job, tc.vault, postingNeeds{clearance: tc.needsClearance}); got != tc.want {
				t.Fatalf("applySkipReason = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestPostingRequiresClearance(t *testing.T) {
	job := JobSummary{Country: "United States"}
	if !postingRequirements(job, "Engineer", "An active Secret clearance is required.", storedRestrictions{}).clearance {
		t.Fatal("missed a required clearance")
	}
	needs := postingRequirements(job, "Engineer", "No security clearance required. U.S. citizenship required.", storedRestrictions{})
	if needs.clearance {
		t.Fatal("read citizenship or a waived clearance as a clearance")
	}
	if strings.Join(needs.citizenOf, ",") != "US" {
		t.Fatalf("citizenOf = %v, want US", needs.citizenOf)
	}
}

func TestApplySkipReasonCitizenship(t *testing.T) {
	onsite := func(country string) JobSummary {
		return JobSummary{ID: "j", Title: "Engineer", WorkMode: "on_site", Country: country, Location: country,
			Sponsorship: boolRef(false), SponsorshipDetails: "clearance_or_citizenship"}
	}
	canadaOnly := []string{"Canada"}
	cases := []struct {
		name, posting string
		job           JobSummary
		vault         *ApplicantProfile
		want          string
	}{
		{"ITAR, candidate works in Canada only", "This role is subject to ITAR; you must be a U.S. person.", onsite("United States"),
			&ApplicantProfile{AuthorizedCountries: canadaOnly}, applySkipCitizenship},
		{"ITAR, candidate works in the US", "This role is subject to ITAR; you must be a U.S. person.", onsite("United States"),
			&ApplicantProfile{AuthorizedCountries: []string{"USA"}}, ""},
		{"US citizen only, nationality is US", "Must be a U.S. citizen.", onsite("United States"),
			&ApplicantProfile{AuthorizedCountries: canadaOnly, Nationality: "United States"}, ""},
		{"US citizen only, candidate needs sponsorship", "Must be a U.S. citizen.", onsite("United States"),
			&ApplicantProfile{NeedsSponsorship: boolRef(true)}, applySkipCitizenship},
		{"US citizen only, vault states nothing", "Must be a U.S. citizen.", onsite("United States"),
			&ApplicantProfile{}, ""},
		{"US citizen only, nationality alone", "Must be a U.S. citizen.", onsite("United States"),
			&ApplicantProfile{Nationality: "India"}, ""},
		{"US citizen only, sponsorship not needed", "Must be a U.S. citizen.", onsite("United States"),
			&ApplicantProfile{NeedsSponsorship: boolRef(false)}, ""},
		{"sole UK nationals, candidate works in the EU", "Sole UK nationals only.", onsite("United Kingdom"),
			&ApplicantProfile{AuthorizedCountries: []string{"EU"}}, applySkipCitizenship},
		{"Australian citizens, candidate works in Australia", "Applicants must be Australian citizens.", onsite("Australia"),
			&ApplicantProfile{AuthorizedCountries: []string{"Australia"}}, ""},
		{"Canadian citizens, remote role in Canada", "Canadian citizenship is required.",
			func() JobSummary { j := onsite("Canada"); j.WorkMode, j.Remote = "remote", true; return j }(),
			&ApplicantProfile{AuthorizedCountries: []string{"United States", "Canada"}, Nationality: "Mexico"}, ""},
		{"US persons, role in Canada", "ITAR-controlled; U.S. persons only.", onsite("Canada"),
			&ApplicantProfile{AuthorizedCountries: canadaOnly}, applySkipCitizenship},
		{"citizenship of the job's country", "Citizenship required.", onsite("Australia"),
			&ApplicantProfile{AuthorizedCountries: []string{"New Zealand"}}, applySkipCitizenship},
		{"citizenship of an unknown country", "Citizenship required.", onsite(""),
			&ApplicantProfile{AuthorizedCountries: canadaOnly}, ""},
		{"citizenship not required", "U.S. citizenship is not required.", onsite("United States"),
			&ApplicantProfile{AuthorizedCountries: canadaOnly}, ""},
		{"citizenship in the title only", "Build satellites.",
			func() JobSummary {
				j := onsite("United States")
				j.Title, j.SponsorshipDetails = "Engineer (US Citizens Only)", ""
				return j
			}(),
			&ApplicantProfile{AuthorizedCountries: canadaOnly}, applySkipCitizenship},
		{"clearance wins over citizenship", "Active Secret clearance and U.S. citizenship required.", onsite("United States"),
			&ApplicantProfile{AuthorizedCountries: canadaOnly, SecurityClearance: "none"}, applySkipClearance},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			needs := postingRequirements(tc.job, tc.job.Title, tc.posting, storedRestrictions{})
			if got := applySkipReason(tc.job, tc.vault, needs); got != tc.want {
				t.Fatalf("applySkipReason = %q, want %q (needs %+v)", got, tc.want, needs)
			}
		})
	}
}

func TestLinkOutPostingsKeepStoredRestrictions(t *testing.T) {
	job := JobSummary{ID: "j", Title: "Engineer", WorkMode: "on_site", Country: "United States",
		Sponsorship: boolRef(false), SponsorshipDetails: "clearance_or_citizenship"}
	excerpt := "Join our avionics team building flight software."
	cases := []struct {
		name, text string
		stored     storedRestrictions
		clearance  bool
		citizenOf  string
	}{
		{"link-out, stored citizenship", excerpt, storedRestrictions{linkOut: true, codes: []string{"citizenship:us"}}, false, "US"},
		{"link-out, stored clearance only", excerpt, storedRestrictions{linkOut: true, codes: []string{"clearance"}}, true, ""},
		{"link-out, stored any is the job's country", excerpt, storedRestrictions{linkOut: true, codes: []string{"citizenship:any"}}, false, "US"},
		{"link-out, excerpt adds to stored", "Sole UK nationals only.", storedRestrictions{linkOut: true, codes: []string{"clearance", "citizenship:us"}}, true, "GB,US"},
		{"link-out, nothing stored yet", excerpt, storedRestrictions{linkOut: true}, true, "US"},
		{"link-out, stored never weakens the excerpt", "Active Secret clearance required.", storedRestrictions{linkOut: true, codes: []string{"citizenship:us"}}, true, "US"},
		{"full posting ignores stored codes", excerpt, storedRestrictions{codes: []string{"clearance", "citizenship:us"}}, false, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			needs := postingRequirements(job, job.Title, tc.text, tc.stored)
			if needs.clearance != tc.clearance || strings.Join(needs.citizenOf, ",") != tc.citizenOf {
				t.Fatalf("needs = %+v, want clearance %v citizenOf %q", needs, tc.clearance, tc.citizenOf)
			}
		})
	}
	unrestricted := job
	unrestricted.SponsorshipDetails = "no_sponsorship"
	if needs := postingRequirements(unrestricted, job.Title, excerpt, storedRestrictions{linkOut: true}); needs.clearance || len(needs.citizenOf) > 0 {
		t.Fatalf("an unrestricted link-out posting needs %+v", needs)
	}
	if needs := unreadPostingNeeds(job, storedRestrictions{codes: []string{"citizenship:ca"}}); needs.clearance || strings.Join(needs.citizenOf, ",") != "CA" {
		t.Fatalf("unread with stored codes = %+v", needs)
	}
	vault := &ApplicantProfile{AuthorizedCountries: []string{"Canada"}}
	needs := postingRequirements(job, job.Title, excerpt, storedRestrictions{linkOut: true, codes: []string{"citizenship:us"}})
	if got := applySkipReason(job, vault, needs); got != applySkipCitizenship {
		t.Fatalf("applySkipReason = %q, want %q", got, applySkipCitizenship)
	}
}
