package ingest

import (
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/LinearBits/linear-job/jobs/policyrules"
)

func TestExcerptCutsAtASentenceOrWord(t *testing.T) {
	sentence := "We build payment rails for small businesses across Europe. "
	long := strings.Repeat(sentence, 12)
	got := Excerpt(long)
	if n := utf8.RuneCountInString(got); n < excerptMinRunes || n > excerptMaxRunes || !strings.HasSuffix(got, ".") {
		t.Fatalf("Excerpt cut %d runes ending %q", n, got[len(got)-10:])
	}
	if Excerpt("  Short posting.  ") != "Short posting." {
		t.Fatal("short text is kept whole")
	}
	words := strings.Repeat("word ", 150)
	got = Excerpt(words)
	if !strings.HasSuffix(got, "word…") || utf8.RuneCountInString(got) > excerptMaxRunes+1 {
		t.Fatalf("word cut = %q", got[len(got)-12:])
	}
	// A period inside a number or abbreviation is not a sentence end.
	tricky := strings.Repeat("Experience with Go 1.22 and k8s v1.30 required ", 15)
	if got := Excerpt(tricky); !strings.HasSuffix(got, "…") {
		t.Fatalf("decimal point taken as a sentence end: %q", got[len(got)-20:])
	}
	unbroken := strings.Repeat("é", 700)
	if got := Excerpt(unbroken); utf8.RuneCountInString(got) != excerptMaxRunes+1 || !utf8.ValidString(got) {
		t.Fatalf("unbroken text cut to %d runes", utf8.RuneCountInString(got))
	}
}

func TestLinkOutProvidersAndURL(t *testing.T) {
	for provider, want := range map[string]bool{"builtin": true, "JSearch": true, " serpapi ": true, "greenhouse": false, "remotive": false, "": false} {
		if IsLinkOutProvider(provider) != want {
			t.Errorf("IsLinkOutProvider(%q) = %v", provider, !want)
		}
	}
	if got := linkOutURL(RawJob{PostingURL: "https://builtin.com/job/1", ApplyURL: "https://acme.com/apply"}); got != "https://builtin.com/job/1" {
		t.Errorf("posting URL first: %q", got)
	}
	if got := linkOutURL(RawJob{PostingURL: "javascript:alert(1)", ApplyURL: "https://acme.com/apply"}); got != "https://acme.com/apply" {
		t.Errorf("unsafe posting URL kept: %q", got)
	}
	if got := linkOutURL(RawJob{ApplyURL: "mailto:jobs@acme.com"}); got != "" {
		t.Errorf("non-web link kept: %q", got)
	}
}

func TestContentForPostingKeepsFlagsFromTheFullText(t *testing.T) {
	body := strings.Repeat("You will design and run our payment ledger with a small team. ", 10) +
		"Join our talent pool for future opportunities."
	content := contentForPosting("builtin", "Acme", SourcePriority("builtin"), RawJob{PostingURL: "https://builtin.com/job/1"}, body)
	if !content.linkOut || content.linkOutURL != "https://builtin.com/job/1" {
		t.Fatalf("link-out = %+v", content)
	}
	if strings.Contains(content.description, "talent pool") || utf8.RuneCountInString(content.description) > excerptMaxRunes+1 {
		t.Fatalf("stored more than an excerpt: %d runes", utf8.RuneCountInString(content.description))
	}
	if !slices.Contains(content.flags, "evergreen_pool") {
		t.Fatalf("flags read from the excerpt, not the full text: %v", content.flags)
	}
	if slices.Contains(content.flags, "pay_undisclosed") {
		t.Fatalf("a feed is not held to full-posting rules: %v", content.flags)
	}

	board := contentForPosting("greenhouse", "Acme", SourcePriority("greenhouse"), RawJob{}, body)
	if board.linkOut || board.description != body || !slices.Contains(board.flags, "pay_undisclosed") {
		t.Fatalf("board posting = %+v", board)
	}
	paid := contentForPosting("greenhouse", "Acme", SourcePriority("greenhouse"), RawJob{SalaryMin: 100000, SalaryMax: 140000, SalaryCurrency: "USD", SalaryUnit: "year"}, body)
	if slices.Contains(paid.flags, "pay_undisclosed") {
		t.Fatalf("structured pay still flagged: %v", paid.flags)
	}
}

func TestContentForPostingKeepsRequirementsFromTheFullText(t *testing.T) {
	body := strings.Repeat("You will build flight software for our avionics team. ", 12) +
		"An active Secret clearance and U.S. citizenship are required."
	content := contentForPosting("jsearch", "Acme", SourcePriority("jsearch"), RawJob{Title: "Engineer"}, body)
	if strings.Contains(content.description, "clearance") {
		t.Fatalf("the requirement should lie past the excerpt: %q", content.description)
	}
	if strings.Join(content.restrictions, ",") != "clearance,citizenship:us" {
		t.Fatalf("restrictions = %v, want them read from the full text", content.restrictions)
	}
	titled := contentForPosting("greenhouse", "Acme", SourcePriority("greenhouse"), RawJob{Title: "Engineer (UK nationals only)"}, "Build things.")
	if strings.Join(titled.restrictions, ",") != "citizenship:uk" {
		t.Fatalf("title restrictions = %v", titled.restrictions)
	}
}

func TestCredibilityScoreAndReportedFlag(t *testing.T) {
	now := time.Now()
	if got := credibilityScore(now, now, time.Time{}, nil, nil); got != 0 {
		t.Fatalf("fresh clean posting = %d", got)
	}
	if got := credibilityScore(now, now, time.Time{}, []string{"evergreen_pool", "scam_payment"}, map[string]int{"scam": 1}); got != 34+40 {
		t.Fatalf("one reporter moved the score: %d", got)
	}
	if got := credibilityScore(now, now, time.Time{}, []string{"evergreen_pool"}, map[string]int{"scam": 1, "ghost": 1}); got != 34+policyrules.ReportScore(map[string]int{"scam": 1, "ghost": 1}) || got <= 34 {
		t.Fatalf("flags and two reporters = %d", got)
	}
	old := now.Add(-200 * 24 * time.Hour)
	if got := credibilityScore(old, old, time.Time{}, []string{"scam_payment"}, map[string]int{"scam": 3}); got != 100 {
		t.Fatalf("score not capped: %d", got)
	}
	if got := reportedFlags([]string{"reposted"}, map[string]int{"ghost": 1}); !slices.Equal(got, []string{"reposted"}) {
		t.Fatalf("one reporter flagged: %v", got)
	}
	if got := reportedFlags([]string{"reposted"}, map[string]int{"ghost": 1, "closed": 1}); !slices.Equal(got, []string{"reposted", "user_reported"}) {
		t.Fatalf("two reporters not flagged: %v", got)
	}
	if got := reportedFlags([]string{"user_reported", "reposted"}, nil); !slices.Equal(got, []string{"reposted"}) {
		t.Fatalf("withdrawn reports kept the flag: %v", got)
	}
}

func TestGeocoderConfig(t *testing.T) {
	t.Setenv("JOBS_GEOCODER_URL", "")
	t.Setenv("JOBS_GEOCODER_API_KEY", "")
	t.Setenv("JOBS_GEOCODER", "")
	cfg := Geocoder()
	if cfg.SearchURL != OpenMeteoSearchURL || cfg.Disabled {
		t.Fatalf("default = %+v", cfg)
	}
	params := url.Values{"name": {"Berlin"}}
	if got := cfg.RequestURL(params); got != OpenMeteoSearchURL+"?name=Berlin" {
		t.Fatalf("default request = %q", got)
	}
	t.Setenv("JOBS_GEOCODER_URL", "https://customer-geocoding-api.open-meteo.com/v1/search?format=json")
	t.Setenv("JOBS_GEOCODER_API_KEY", "test-key")
	got := Geocoder().RequestURL(url.Values{"name": {"Berlin"}})
	if got != "https://customer-geocoding-api.open-meteo.com/v1/search?apikey=test-key&format=json&name=Berlin" {
		t.Fatalf("configured request = %q", got)
	}
	t.Setenv("JOBS_GEOCODER_URL", "ftp://example.com")
	if Geocoder().SearchURL != OpenMeteoSearchURL {
		t.Fatal("a non-web geocoder URL is used")
	}
	t.Setenv("JOBS_GEOCODER", "off")
	if !Geocoder().Disabled {
		t.Fatal("JOBS_GEOCODER=off not honoured")
	}
	if _, err := searchOpenMeteo(t.Context(), geoTarget{City: "Berlin"}); err != errGeocoderDisabled {
		t.Fatalf("disabled geocoder called out: %v", err)
	}
}
