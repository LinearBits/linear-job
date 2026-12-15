package jobs

import (
	"reflect"
	"strings"
	"testing"
)

func TestTitleSynonyms(t *testing.T) {
	got := titleSynonyms("Senior SWE")
	for _, want := range []string{"senior software engineer", "senior software developer"} {
		if !contains(got, want) {
			t.Fatalf("titleSynonyms(Senior SWE) = %v, missing %q", got, want)
		}
	}
	if contains(got, "senior swe") {
		t.Fatalf("synonyms include the query itself: %v", got)
	}
	if got := titleSynonyms("site-reliability engineer"); !contains(got, "devops engineer") {
		t.Fatalf("SRE synonyms = %v", got)
	}
	for _, q := range []string{"", "golang kubernetes", "senior staff software engineer", "acme"} {
		if got := titleSynonyms(q); len(got) != 0 {
			t.Fatalf("titleSynonyms(%q) = %v, want none", q, got)
		}
	}
}

func TestTitleSynonymQuery(t *testing.T) {
	got := titleSynonymQuery("QA engineer")
	if !strings.Contains(got, `"sdet"`) || !strings.Contains(got, " or ") || strings.Contains(got, `"qa engineer"`) {
		t.Fatalf("titleSynonymQuery = %q", got)
	}
	if got := titleSynonymQuery("react"); got != "" {
		t.Fatalf("no-synonym query = %q", got)
	}
}

func contains(list []string, want string) bool {
	for _, v := range list {
		if v == want {
			return true
		}
	}
	return false
}

func TestPayTransparencyFlag(t *testing.T) {
	min := 120000
	cases := []struct {
		name string
		job  JobSummary
		want string
	}{
		{"pay posted", JobSummary{SalaryMin: &min, Location: "Austin, TX"}, payTransparencyDisclosed},
		{"colorado missing", JobSummary{Location: "Denver, CO", Country: "United States"}, payTransparencyMissing},
		{"new york by name", JobSummary{Location: "New York, New York"}, payTransparencyMissing},
		{"us remote", JobSummary{Remote: true, Country: "United States"}, payTransparencyMissing},
		{"ontario", JobSummary{Location: "Toronto, ON", Country: "Canada"}, payTransparencyMissing},
		{"texas no law", JobSummary{Location: "Austin, TX", Country: "United States"}, ""},
		{"germany", JobSummary{Location: "Berlin", Country: "Germany"}, ""},
	}
	for _, c := range cases {
		if got := payTransparencyFlag(c.job); got != c.want {
			t.Fatalf("%s: payTransparencyFlag = %q, want %q", c.name, got, c.want)
		}
	}
}

func TestNormalizeDismissReason(t *testing.T) {
	for in, want := range map[string]string{"": "", " Pay ": "pay", "company": "company", "not_interested": "not_interested"} {
		if got, ok := normalizeDismissReason(in); !ok || got != want {
			t.Fatalf("normalizeDismissReason(%q) = %q, %v", in, got, ok)
		}
	}
	if _, ok := normalizeDismissReason("too far"); ok {
		t.Fatal("unknown reason accepted")
	}
}

const testSortKey = `[0,1,0,-42.5,0,"acme","go engineer",-1734220800,"11111111-1111-1111-1111-111111111111"]`

func TestBoardCursorRoundTrip(t *testing.T) {
	f := JobFilter{Sort: "match", ResumeID: testResumeID, Limit: 20, Status: "active"}
	cursor := nextBoardCursor(f, 20, testSortKey)
	if cursor == "" {
		t.Fatal("full page has no cursor")
	}
	f.Offset = 40
	key, err := decodeBoardCursor(f, cursor)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"0", "1", "0", "-42.5", "0", "acme", "go engineer", "-1734220800", "11111111-1111-1111-1111-111111111111"}
	if !reflect.DeepEqual(key, want) {
		t.Fatalf("key = %v", key)
	}
}

func TestBoardCursorRejectsOtherSearches(t *testing.T) {
	f := JobFilter{Sort: "match", ResumeID: testResumeID, Limit: 20}
	cursor := nextBoardCursor(f, 20, testSortKey)
	for name, other := range map[string]JobFilter{
		"other sort":   {Sort: "fresh", ResumeID: testResumeID, Limit: 20},
		"other resume": {Sort: "match", ResumeID: "44444444-4444-4444-4444-444444444444", Limit: 20},
		"other query":  {Sort: "match", ResumeID: testResumeID, Limit: 20, Q: "go"},
		"eligibility":  {Sort: "match", ResumeID: testResumeID, Limit: 20, boardFilterExtras: boardFilterExtras{ExcludeClearance: true}},
	} {
		if _, err := decodeBoardCursor(other, cursor); err == nil {
			t.Fatalf("%s: cursor accepted", name)
		}
	}
	for _, bad := range []string{"", "not-base64!", "e30"} {
		if _, err := decodeBoardCursor(f, bad); err == nil {
			t.Fatalf("cursor %q accepted", bad)
		}
	}
	if _, err := encodeBoardCursor(f, `[0,1,0,"x",0,"a","b",1,"11111111-1111-1111-1111-111111111111"]`); err != nil {
		t.Fatal(err)
	}
	tampered := nextBoardCursor(f, 20, `[0,1,0,"x",0,"a","b",1,"11111111-1111-1111-1111-111111111111"]`)
	if _, err := decodeBoardCursor(f, tampered); err == nil {
		t.Fatal("non-numeric sort key accepted")
	}
}

func TestNextBoardCursorOnlyForFullPages(t *testing.T) {
	f := JobFilter{Sort: "relevance", Limit: 20}
	if got := nextBoardCursor(f, 19, testSortKey); got != "" {
		t.Fatalf("short page cursor = %q", got)
	}
	f.Sort = "first_seen"
	if got := nextBoardCursor(f, 20, testSortKey); got != "" {
		t.Fatalf("alert scan cursor = %q", got)
	}
}

func TestNormalizeFxRateUpdate(t *testing.T) {
	got, ok := normalizeFxRateUpdate(FxRate{Currency: " eur ", USDPerUnit: 1.09})
	if !ok || got.Currency != "EUR" || got.Source != "admin" {
		t.Fatalf("rate = %+v, %v", got, ok)
	}
	for _, bad := range []FxRate{
		{Currency: "EURO", USDPerUnit: 1},
		{Currency: "EUR", USDPerUnit: 0},
		{Currency: "EUR", USDPerUnit: 2e6},
		{Currency: "USD", USDPerUnit: 1.1},
		{Currency: "EUR", USDPerUnit: 1, Source: strings.Repeat("x", 41)},
	} {
		if _, ok := normalizeFxRateUpdate(bad); ok {
			t.Fatalf("normalizeFxRateUpdate(%+v) accepted", bad)
		}
	}
}
