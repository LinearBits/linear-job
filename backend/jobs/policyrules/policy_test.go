package policyrules

import (
	"bytes"
	"encoding/json"
	"os"
	"regexp"
	"strings"
	"testing"
)

type goldenCase struct {
	Name   string `json:"name"`
	Region string `json:"region"`
	Text   string `json:"text"`
	Want   struct {
		Sponsorship string `json:"sponsorship"`
		Clearance   bool   `json:"clearance"`
		Citizenship bool   `json:"citizenship"`
		Relocation  bool   `json:"relocation"`
	} `json:"want"`
}

func loadGoldenCases(t *testing.T) []goldenCase {
	t.Helper()
	raw, err := os.ReadFile("testdata/policy_golden.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []goldenCase
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}
	return cases
}

func TestPolicyGoldenCases(t *testing.T) {
	cases := loadGoldenCases(t)
	regions := map[string]int{}
	for _, tc := range cases {
		regions[tc.Region]++
		t.Run(tc.Name, func(t *testing.T) {
			got := Classify(tc.Text)
			if got.Sponsorship() != tc.Want.Sponsorship || got.Clearance != tc.Want.Clearance ||
				got.Citizenship != tc.Want.Citizenship || got.RelocationOffered != tc.Want.Relocation {
				t.Errorf("Classify(%q) = %+v (sponsorship %q), want %+v", tc.Text, got, got.Sponsorship(), tc.Want)
			}
		})
	}
	for _, region := range []string{"us", "uk", "au", "ca"} {
		if regions[region] < 4 {
			t.Errorf("golden set has %d %s cases, want at least 4", regions[region], region)
		}
	}
}

func TestEveryRegionalRuleHasAGoldenCase(t *testing.T) {
	raw, err := os.ReadFile("testdata/policy_golden.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []goldenCase
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}
	for _, group := range [][]Rule{SponsorshipNo, SponsorshipYes, Clearance, Citizenship} {
		for _, rule := range group {
			if rule.Region == "any" || rule.Region == "us" {
				continue
			}
			re := compile(rule.Pattern)
			hit := false
			for _, tc := range cases {
				if tc.Region == rule.Region && re.MatchString(tc.Text) {
					hit = true
					break
				}
			}
			if !hit {
				t.Errorf("rule %s (%s) matches no golden case", rule.ID, rule.Region)
			}
		}
	}
}

func TestRestrictionsAreNegatedByNearbyWords(t *testing.T) {
	for text, want := range map[string]bool{
		"Does not require an active security clearance.":                        false,
		"Security clearance optional.":                                          false,
		"No ts/sci needed; we build consumer apps.":                             false,
		"Must hold an active security clearance.":                               true,
		"Clearance-free team. Later in the posting: requires secret clearance.": true,
	} {
		if got, _ := Restrictions(text); got != want {
			t.Errorf("Restrictions(%q) clearance = %v, want %v", text, got, want)
		}
	}
}

func TestCitizenshipRegionsNameTheCountry(t *testing.T) {
	for text, want := range map[string]string{
		"Must be a U.S. citizen.": "us",
		"This role is subject to ITAR; applicants must be U.S. persons.": "us",
		"Sole UK nationals only, due to SC clearance.":                   "uk",
		"Applicants must be Australian citizens.":                        "au",
		"Canadian citizenship is required for this position.":            "ca",
		"Citizenship required.":                                          "any",
		"U.S. citizenship is not required.":                              "",
		"We welcome applicants of every nationality.":                    "",
	} {
		if got := strings.Join(CitizenshipRegions(text), ","); got != want {
			t.Errorf("CitizenshipRegions(%q) = %q, want %q", text, got, want)
		}
	}
	for _, tc := range loadGoldenCases(t) {
		if got := len(CitizenshipRegions(tc.Text)) > 0; got != tc.Want.Citizenship {
			t.Errorf("%s: CitizenshipRegions found %v, Classify says %v", tc.Name, got, tc.Want.Citizenship)
		}
	}
}

func TestRequirementCodes(t *testing.T) {
	for text, want := range map[string]string{
		"Active Secret clearance and U.S. citizenship required.": "clearance,citizenship:us",
		"Sole UK nationals only.":                                "citizenship:uk",
		"Citizenship required.":                                  "citizenship:any",
		"Requires an active TS/SCI clearance.":                   "clearance",
		"Visa sponsorship available.":                            "",
	} {
		if got := strings.Join(RequirementCodes(text), ","); got != want {
			t.Errorf("RequirementCodes(%q) = %q, want %q", text, got, want)
		}
	}
}

func TestRulesJSONIsCurrent(t *testing.T) {
	want, err := JSON()
	if err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile("rules.json")
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, want) {
		t.Fatal("rules.json is stale; run `go generate ./jobs/policyrules` from backend/")
	}
	var doc Document
	if err := json.Unmarshal(got, &doc); err != nil {
		t.Fatal(err)
	}
	if doc.Version != Version || len(doc.Policy.SponsorshipNo) != len(SponsorshipNo) || len(doc.Scam.Rules) != len(Scam) {
		t.Fatalf("rules.json round trip lost rules: %+v", doc.Policy)
	}
}

// Patterns must mean the same thing to RE2 and to an ECMAScript RegExp
// built with the "i" flag.
var nonPortable = regexp.MustCompile(`\(\?[^:]|\\[pPzAQE]|\[\[:|\\x\{`)

func TestPatternsArePortableToJavaScript(t *testing.T) {
	var patterns []string
	for _, group := range [][]Rule{SponsorshipNo, SponsorshipYes, Clearance, Citizenship, RelocationOffered} {
		for _, rule := range group {
			patterns = append(patterns, rule.ID+": "+rule.Pattern)
		}
	}
	for _, rule := range Health {
		patterns = append(patterns, rule.Code+": "+rule.Pattern)
	}
	for _, rule := range Scam {
		patterns = append(patterns, rule.Code+": "+rule.Pattern, rule.Code+" unless: "+rule.Unless)
	}
	patterns = append(patterns, "negation before: "+RequirementNegation.Before, "negation after: "+RequirementNegation.After,
		"split: "+ScamSentenceSplit, "warning: "+ScamWarning)
	for _, entry := range patterns {
		_, pattern, _ := strings.Cut(entry, ": ")
		if nonPortable.MatchString(pattern) {
			t.Errorf("%s uses syntax ECMAScript reads differently", entry)
		}
		if _, err := regexp.Compile("(?i)" + pattern); err != nil {
			t.Errorf("%s: %v", entry, err)
		}
	}
}
