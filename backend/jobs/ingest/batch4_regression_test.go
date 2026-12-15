package ingest

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

func TestRegistrableDomainMultiPartPublicSuffixes(t *testing.T) {
	cases := map[string]string{
		"jobs.acme.co.uk":    "acme.co.uk",
		"careers.foo.com.au": "foo.com.au",
		"www.bar.co.jp:8443": "bar.co.jp",
		"co.uk":              "",
		"sub.example.com":    "example.com",
	}
	for host, want := range cases {
		if got := registrableDomain(host); got != want {
			t.Errorf("registrableDomain(%q) = %q, want %q", host, got, want)
		}
	}
}

func TestFetchWebsiteDescriptionRejectsPrivateAndNonHTTPSchemes(t *testing.T) {
	for _, target := range []string{
		"http://127.0.0.1:8080/",
		"http://localhost/health",
		"http://169.254.169.254/latest/meta-data/",
		"ftp://example.com/about",
	} {
		if _, err := fetchWebsiteDescription(context.Background(), target); err == nil {
			t.Errorf("expected SSRF/scheme guard error for %q", target)
		}
	}
}

func TestTruncateErrAndClampTextPreserveUTF8(t *testing.T) {
	msg := strings.Repeat("é", 20)
	trunc := truncateErr(msg, 5)
	if !utf8.ValidString(trunc) || len(trunc) > 5 {
		t.Fatalf("truncateErr produced invalid or oversized UTF-8: %q (len=%d)", trunc, len(trunc))
	}
	clamped := clampText(msg, 6)
	if !utf8.ValidString(clamped) || len([]rune(clamped)) != 6 {
		t.Fatalf("clampText produced unexpected rune length/validity: %q", clamped)
	}
	if got := decodeHTMLEntities("Acme &mdash; &#x27;AI&#x27;&nbsp;Labs"); got != "Acme — 'AI' Labs" {
		t.Fatalf("decodeHTMLEntities = %q", got)
	}
}

func TestThrottleGeocodeHonorsCancelledContext(t *testing.T) {
	geocodeMu.Lock()
	prev := geocodeLastCall
	geocodeLastCall = time.Now().Add(10 * time.Second)
	geocodeMu.Unlock()
	t.Cleanup(func() {
		geocodeMu.Lock()
		geocodeLastCall = prev
		geocodeMu.Unlock()
	})

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	start := time.Now()
	if err := throttleGeocode(ctx); err == nil {
		t.Fatal("expected cancelled context error")
	}
	if time.Since(start) > time.Second {
		t.Fatalf("throttleGeocode blocked on sleep despite cancelled context")
	}
}

func TestSplitJobspressoCreatorVariants(t *testing.T) {
	for _, raw := range []string{
		"Acme<br>Boston, MA",
		"Acme<br/>Boston, MA",
		"Acme<BR />Boston, MA",
	} {
		company, loc, ok := splitJobspressoCreator(raw)
		if !ok || company != "Acme" || loc != "Boston, MA" {
			t.Fatalf("splitJobspressoCreator(%q) = (%q, %q, %v)", raw, company, loc, ok)
		}
	}
}

func TestFetchAshbyUsesWorkplaceTypeRemote(t *testing.T) {
	useRoutedFixtures(t, map[string]string{
		"api.ashbyhq.com/posting-api/job-board/acme": `{"jobs":[{"id":"1","title":"Go Engineer","location":"Austin, TX","isListed":true,"isRemote":false,"workplaceType":"Remote","jobUrl":"https://acme.example/1"}]}`,
	})
	jobs, err := FetchAshby(context.Background(), "acme")
	if err != nil {
		t.Fatal(err)
	}
	if len(jobs) != 1 || !jobs[0].Remote {
		t.Fatalf("expected Remote=true from WorkplaceType, got %+v", jobs)
	}
}

// Ashby's tier summary is the only pay a board may publish; it must be read.
func TestFetchAshbyReadsCompensationTierSummary(t *testing.T) {
	useRoutedFixtures(t, map[string]string{
		"api.ashbyhq.com/posting-api/job-board/acme": `{"jobs":[{"id":"1","title":"Go Engineer","location":"Austin, TX","isListed":true,"jobUrl":"https://acme.example/1","compensation":{"compensationTierSummary":"$120K – $150K • Offers Equity"}}]}`,
	})
	jobs, err := FetchAshby(context.Background(), "acme")
	if err != nil {
		t.Fatal(err)
	}
	if len(jobs) != 1 || jobs[0].SalaryMin != 120000 || jobs[0].SalaryMax != 150000 || jobs[0].SalaryCurrency != "USD" {
		t.Fatalf("tier summary not read: %+v", jobs)
	}
}

func TestFetchSmartRecruitersZeroTotalOnFullPageNotComplete(t *testing.T) {
	page := make([]map[string]any, smartRecruitersPageSize)
	for i := range page {
		page[i] = map[string]any{"id": fmt.Sprintf("id-%d", i), "name": "Engineer"}
	}
	raw, _ := json.Marshal(map[string]any{
		"totalFound": 0,
		"content":    page,
	})
	empty, _ := json.Marshal(map[string]any{"totalFound": 0, "content": []any{}})
	useRoutedFixtures(t, map[string]string{
		"offset=0":   string(raw),
		"offset=100": string(empty),
	})
	jobs, complete, err := FetchSmartRecruiters(context.Background(), "acme")
	if err != nil {
		t.Fatal(err)
	}
	if len(jobs) != smartRecruitersPageSize || complete {
		t.Fatalf("expected len=%d complete=false when totalFound==0, got len=%d complete=%v", smartRecruitersPageSize, len(jobs), complete)
	}
}

// A role closing between pages lowers the later total and shifts one unread
// role past the page boundary; the listing must not read as complete.
func TestFetchSmartRecruitersShrinkingTotalNotComplete(t *testing.T) {
	postings := func(from, n int) []map[string]any {
		out := make([]map[string]any, n)
		for i := range out {
			out[i] = map[string]any{"id": fmt.Sprintf("id-%d", from+i), "name": "Engineer"}
		}
		return out
	}
	first, _ := json.Marshal(map[string]any{"totalFound": 2 * smartRecruitersPageSize, "content": postings(0, smartRecruitersPageSize)})
	second, _ := json.Marshal(map[string]any{"totalFound": 2*smartRecruitersPageSize - 1, "content": postings(smartRecruitersPageSize+1, smartRecruitersPageSize-1)})
	useRoutedFixtures(t, map[string]string{
		"offset=0":   string(first),
		"offset=100": string(second),
	})
	jobs, complete, err := FetchSmartRecruiters(context.Background(), "acme")
	if err != nil {
		t.Fatal(err)
	}
	if len(jobs) != 2*smartRecruitersPageSize-1 || complete {
		t.Fatalf("expected an incomplete listing of %d, got len=%d complete=%v", 2*smartRecruitersPageSize-1, len(jobs), complete)
	}
}

func TestFetchReedMaxOnlySalaryPreserved(t *testing.T) {
	t.Setenv("REED_API_KEY", "test-key")
	useRoutedFixtures(t, map[string]string{
		"reed.co.uk/api/1.0/search": `{"results":[{"jobId":77,"jobTitle":"Backend Engineer","employerName":"Acme","locationName":"London","jobUrl":"https://reed.co.uk/77","minimumSalary":0,"maximumSalary":95000,"currency":"GBP"}]}`,
	})
	jobs, err := FetchReed(context.Background(), 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(jobs) != 1 || jobs[0].Job.SalaryMax != 95000 {
		t.Fatalf("expected SalaryMax=95000 preserved when SalaryMin==0, got %+v", jobs)
	}
}

func TestWebsiteDescriptionKeepsApostrophesAndQuotes(t *testing.T) {
	for html, want := range map[string]string{
		`<meta name="description" content="Stripe's financial infrastructure">`:         "Stripe's financial infrastructure",
		`<meta property='og:description' content='The "fast" bank'>`:                    `The "fast" bank`,
		`<meta content="Acme's tools for teams" name="description"><title>Acme</title>`: "Acme's tools for teams",
		`<title> Acme &amp; Co </title>`:                                                "Acme & Co",
		`<p>no metadata</p>`:                                                            "",
	} {
		if got := websiteDescription(html); got != want {
			t.Errorf("websiteDescription(%q) = %q, want %q", html, got, want)
		}
	}
}
