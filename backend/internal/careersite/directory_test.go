package careersite

import (
	"bytes"
	"os"
	"slices"
	"testing"
)

func TestDirectoryIsTheOneTheWebShows(t *testing.T) {
	web, err := os.ReadFile("../../../web/apps/jobs/lib/radar/companies-radar.json")
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(web, companiesJSON) {
		t.Fatal("companies.json differs from the web's directory; run node scripts/export-companies-radar.mjs")
	}
}

func TestSlugsOfKind(t *testing.T) {
	consulting := SlugsOfKind("consulting")
	for _, slug := range []string{"accenture", "deloitte", "capgemini", "slalom"} {
		if !slices.Contains(consulting, slug) {
			t.Errorf("%s is not listed as a consultancy", slug)
		}
	}
	if slices.Contains(consulting, "1password") || !slices.Contains(SlugsOfKind("direct"), "1password") {
		t.Error("1Password hires for itself")
	}
	if got := SlugsOfKind("nonsense"); len(got) != 0 {
		t.Errorf("unknown kind matched %d companies", len(got))
	}
}

func TestSlugsOfIndustryAndReadableSlugs(t *testing.T) {
	if got := SlugsOfIndustry("financial"); !slices.Contains(got, "stripe") {
		t.Errorf("financial missing stripe: %v", got)
	}
	if got := SlugsOfIndustry("medical"); !slices.Contains(got, "abbott") {
		t.Errorf("medical missing abbott: %v", got)
	}
	if got := SlugsOfIndustry("staffing"); len(got) == 0 {
		t.Error("expected staffing companies")
	}
	if got := SlugsOfIndustry("nonsense"); len(got) != 0 {
		t.Errorf("unknown industry matched %d companies", len(got))
	}
	readable := ReadableSlugs()
	if len(readable) < 1000 {
		t.Errorf("expected >1000 readable companies, got %d", len(readable))
	}
	if !slices.IsSorted(readable) {
		t.Error("ReadableSlugs must be sorted")
	}
}

func TestMatchNamesTheEmployerBehindALink(t *testing.T) {
	cases := map[string]string{
		"https://jobs.ashbyhq.com/1password/4f1c":                        "1password",
		"https://job-boards.greenhouse.io/2k/jobs/77":                    "2k",
		"https://careers.capgemini.com/job/Paris-Architect/12345/":       "capgemini",
		"https://www.careers.capgemini.com/job/x/1":                      "capgemini",
		"https://bostonscientific.eightfold.ai/careers/job/5629":         "boston-scientific",
		"https://eofe.fa.us2.oraclecloud.com/hcmUI/x/sites/BNY/job/6611": "bny",
		"https://www.amazon.jobs/en/jobs/2811/sde":                       "amazon",
	}
	for link, want := range cases {
		if c, ok := Match(link); !ok || c.Slug != want {
			t.Errorf("Match(%q) = %q %v, want %q", link, c.Slug, ok, want)
		}
	}
	for _, link := range []string{
		"https://www.linkedin.com/jobs/view/1", "https://notcareers.capgemini.com.evil.test/job/1",
		"https://jobs.ashbyhq.com/nobody-we-list/1", "https://oraclecloud.com/x", "not a link", "",
	} {
		if c, ok := Match(link); ok {
			t.Errorf("Match(%q) named %q", link, c.Slug)
		}
	}
}

func TestSlugsNamed(t *testing.T) {
	if got := SlugsNamed("Capgemini"); !slices.Contains(got, "capgemini") {
		t.Errorf("capgemini = %v", got)
	}
	if got := SlugsNamed("2k"); got != nil {
		t.Errorf("a two-letter word named %v", got)
	}
}

func TestSharedOpeningStaysOnTheEmployersSite(t *testing.T) {
	company, ok := Find("capgemini")
	if !ok || company.Readable() {
		t.Fatalf("capgemini = %+v %v", company, ok)
	}
	got, ok := SharedOpening(company, "  Cloud\n Architect\u0000 ", "Remote, France", "https://careers.capgemini.com/job/Paris/123/?session=secret&jobId=9#apply")
	if !ok {
		t.Fatal("a listed role was refused")
	}
	want := Opening{Title: "Cloud Architect", Location: "Remote, France", URL: "https://careers.capgemini.com/job/Paris/123/?jobId=9", Remote: true}
	if got != want {
		t.Fatalf("opening = %+v, want %+v", got, want)
	}
	for _, title := range []string{"Search Engineer", "Applied Scientist", "Role Architect", "Save Desk Manager"} {
		if _, ok := SharedOpening(company, title, "", "https://careers.capgemini.com/job/1"); !ok {
			t.Errorf("%q was refused", title)
		}
	}
	for _, tc := range []struct{ name, title, link string }{
		{"another site", "Cloud Architect", "https://evil.test/job/1"},
		{"plain http", "Cloud Architect", "http://careers.capgemini.com/job/1"},
		{"the home page", "Cloud Architect", "https://careers.capgemini.com/"},
		{"a page about the site", "Privacy at Capgemini", "https://careers.capgemini.com/global/en/privacy"},
		{"news on the main site", "Capgemini opens in Lyon", "https://www.capgemini.com/news/2026/lyon"},
		{"a button", "Learn more", "https://careers.capgemini.com/job/1"},
		{"a menu item", "View all jobs", "https://careers.capgemini.com/job/1"},
		{"no title", " ", "https://careers.capgemini.com/job/1"},
		{"a link as title", "see https://evil.test", "https://careers.capgemini.com/job/1"},
		{"an address as title", "mail me@evil.test", "https://careers.capgemini.com/job/1"},
		{"markup as title", "<b>Architect</b>", "https://careers.capgemini.com/job/1"},
	} {
		if o, ok := SharedOpening(company, tc.title, "", tc.link); ok {
			t.Errorf("%s was accepted: %+v", tc.name, o)
		}
	}
}

func TestSlugsOfKnowsTheUsualWaysToWriteAName(t *testing.T) {
	for name, want := range map[string]string{
		"openai": "openai", " Open AI, Inc. ": "openai", "Gap": "gap-inc", "GAP INC": "gap-inc",
		"McKinsey": "mckinsey-company", "McKinsey and Company": "mckinsey-company", "CH Robinson": "c-h-robinson",
		"AT & T": "att", "Zuhlke": "zuhlke", "ZÜHLKE": "zuhlke", "Access Group": "the-access-group",
		"Beyond": "beyond-bed-bath-beyond", "Beyond (Bed Bath & Beyond)": "beyond-bed-bath-beyond",
	} {
		if got := SlugsOf([]string{name}); !slices.Equal(got, []string{want}) {
			t.Errorf("SlugsOf(%q) = %v, want %s", name, got, want)
		}
	}
	// Part of a name is another company's name.
	if got := SlugsOf([]string{"Bain", "Johnson", "Open", "and", "Inc", "!!!", "", "Nobody We List"}); !slices.Equal(got, []string{"bain-company"}) {
		t.Errorf("loose names = %v", got)
	}
	if got := SlugsOf([]string{"OpenAI", "Capgemini", "openai llc"}); !slices.Equal(got, []string{"capgemini", "openai"}) {
		t.Errorf("list = %v", got)
	}
}

func TestEveryEmployerHasItsOwnName(t *testing.T) {
	for slug, c := range loadDirectory().bySlug {
		if got := SlugsOf([]string{c.Name}); !slices.Equal(got, []string{slug}) {
			t.Errorf("%s (%s) is found as %v", c.Name, slug, got)
		}
	}
}
