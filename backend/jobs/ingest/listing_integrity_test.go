package ingest

import (
	"context"
	"io"
	"net"
	"net/http"
	"runtime"
	"strings"
	"testing"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func routeFixtureResponses(t *testing.T, route func(*http.Request) (int, string, string)) {
	t.Helper()
	previous := httpClient
	httpClient = &http.Client{Transport: fixtureRoundTripper(func(request *http.Request) (*http.Response, error) {
		status, contentType, body := route(request)
		return &http.Response{
			StatusCode: status,
			Header:     http.Header{"Content-Type": []string{contentType}},
			Body:       io.NopCloser(strings.NewReader(body)),
			Request:    request,
		}, nil
	})}
	t.Cleanup(func() { httpClient = previous })
}

// An iCIMS search page is one page of a paginated board; reported complete,
// every open role on later pages was closed by processCompanyJobs.
func TestFetchBoardListingICIMSIsPartial(t *testing.T) {
	prevLookup := lookupPublicIPs
	lookupPublicIPs = func(context.Context, string) ([]net.IPAddr, error) {
		return []net.IPAddr{{IP: net.ParseIP("93.184.216.34")}}, nil
	}
	t.Cleanup(func() { lookupPublicIPs = prevLookup })
	routeFixtureResponses(t, func(request *http.Request) (int, string, string) {
		if request.URL.Path == "/robots.txt" {
			return http.StatusNotFound, "text/plain", ""
		}
		return http.StatusOK, "text/html", `<script type="application/ld+json">{"@type":"JobPosting","title":"Platform Engineer","identifier":{"value":"9912"},"url":"https://careers-acme.icims.com/jobs/9912/job","jobLocation":{"address":{"addressLocality":"Austin","addressRegion":"TX","addressCountry":"US"}}}</script>`
	})
	jobs, complete, _, _, _, err := FetchBoardListingConditional(context.Background(), "icims", "acme", "", "")
	if err != nil || len(jobs) == 0 {
		t.Fatalf("jobs = %v, err = %v", jobs, err)
	}
	if complete {
		t.Fatal("an iCIMS search-page sample must be a partial listing")
	}
}

// A Personio career page past the body cap used to be parsed as a prefix and
// reported complete, closing every role past the cut.
func TestFetchPersonioRefusesOversizedCareerPage(t *testing.T) {
	page := `<a href="/job/101"><h3 class="jb-title">Backend Engineer</h3><span class="page_jobMetaText">Berlin</span></a>` +
		strings.Repeat(" ", int(maxBodyBytes)) +
		`<a href="/job/202"><h3 class="jb-title">Data Engineer</h3></a>`
	routeFixtureResponses(t, func(request *http.Request) (int, string, string) {
		if strings.HasSuffix(request.URL.Path, "/xml") {
			return http.StatusNotFound, "text/plain", ""
		}
		return http.StatusOK, "text/html", page
	})
	jobs, err := FetchPersonio(context.Background(), "acme")
	if err == nil {
		t.Fatalf("oversized listing parsed as %d jobs; want an error", len(jobs))
	}
}

// A logo larger than the fetch cap used to be stored cut off at the cap.
func TestValidateImageRefusesOversizedLogo(t *testing.T) {
	body := "\x89PNG\r\n\x1a\n" + strings.Repeat("x", 1<<20)
	routeFixtureResponses(t, func(*http.Request) (int, string, string) {
		return http.StatusOK, "image/png", body
	})
	if got, _, ok := validateImage(context.Background(), "https://cdn.example.com/logo.png"); ok {
		t.Fatalf("accepted a %d-byte prefix of a %d-byte logo", len(got), len(body))
	}
}

// scheduleGeocode used to start a goroutine per job and only then wait for one
// of the geocodeConcurrency slots, so an ingest burst parked a goroutine per
// upserted job. With every slot busy it must start nothing.
func TestScheduleGeocodeDoesNotParkGoroutinesWhenSaturated(t *testing.T) {
	for i := 0; i < cap(geocodeSem); i++ {
		geocodeSem <- struct{}{}
	}
	t.Cleanup(func() {
		for i := 0; i < cap(geocodeSem); i++ {
			<-geocodeSem
		}
	})
	before := runtime.NumGoroutine()
	for i := 0; i < 50; i++ {
		scheduleGeocode(context.Background(), &database.DB{}, "not-a-uuid", "Remote", true, "")
	}
	time.Sleep(20 * time.Millisecond)
	if parked := runtime.NumGoroutine() - before; parked > 5 {
		t.Fatalf("%d goroutines parked behind a saturated geocode semaphore", parked)
	}
}

func TestParseFeedTimeAcceptsSingleDigitRFC822Day(t *testing.T) {
	for _, raw := range []string{"Tue, 4 Nov 2025 09:30:00 +0000", "Tue, 4 Nov 2025 09:30:00 GMT"} {
		got := parseFeedTime(raw)
		if want := time.Date(2025, time.November, 4, 9, 30, 0, 0, time.UTC); !got.Equal(want) {
			t.Fatalf("parseFeedTime(%q) = %v, want %v", raw, got, want)
		}
	}
}
