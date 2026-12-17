package ingest

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestShouldSkipGeocode(t *testing.T) {
	cases := []struct {
		loc    string
		remote bool
		skip   bool
	}{
		{"", false, true},
		{"Remote", true, true},
		{"remote — US", true, true},
		{"Remote — Chicago, IL", true, false},
		{"Remote, United States", true, true},
		{"Chicago, Illinois", false, false},
		{"New York, NY (Remote)", false, false},
		{"  ", false, true},
	}
	for _, tc := range cases {
		if got := shouldSkipGeocode(tc.loc, tc.remote); got != tc.skip {
			t.Fatalf("shouldSkipGeocode(%q, %v)=%v want %v", tc.loc, tc.remote, got, tc.skip)
		}
	}
}

func TestGeocodeQueryStripsRemotePrefix(t *testing.T) {
	got := geocodeQuery("Remote — Chicago, IL")
	if got == "" || got == "Remote — Chicago, IL" {
		// Accept stripped form containing Chicago.
		t.Fatalf("geocodeQuery did not clean remote prefix: %q", got)
	}
	if geocodeQuery("Berlin, Germany") != "Berlin, Germany" {
		t.Fatal("unexpected rewrite of plain city")
	}
}

func TestGeocodeRateLimitPausesWithoutVerdict(t *testing.T) {
	waitScheduledGeocodes()
	calls := 0
	prevClient := swapGeocodeHTTPClient(&http.Client{Transport: fixtureRoundTripper(func(r *http.Request) (*http.Response, error) {
		calls++
		return &http.Response{
			StatusCode: http.StatusTooManyRequests,
			Header:     http.Header{"Retry-After": []string{"120"}},
			Body:       io.NopCloser(strings.NewReader("")),
			Request:    r,
		}, nil
	})})
	geocodeMu.Lock()
	prevPause, prevLast := geocodePausedUntil, geocodeLastCall
	geocodePausedUntil, geocodeLastCall = time.Time{}, time.Time{}
	geocodeMu.Unlock()
	t.Cleanup(func() {
		waitScheduledGeocodes()
		swapGeocodeHTTPClient(prevClient)
		geocodeMu.Lock()
		geocodePausedUntil, geocodeLastCall = prevPause, prevLast
		geocodeMu.Unlock()
	})

	target := geoTarget{City: "Ratelimitville", CountryCode: "US"}
	if _, err := searchOpenMeteo(context.Background(), target); !errors.Is(err, errGeocodeRateLimited) {
		t.Fatalf("429 error = %v, want errGeocodeRateLimited", err)
	}
	if _, err := searchOpenMeteo(context.Background(), target); !errors.Is(err, errGeocodeRateLimited) {
		t.Fatalf("paused error = %v, want errGeocodeRateLimited", err)
	}
	// No verdict: the job's row is not written (a nil db would panic), so its
	// empty geocode_status lets a later pass retry it.
	if err := geocodeOneJob(context.Background(), nil, "11111111-1111-4111-8111-111111111111", "Ratelimitville, TX", false); !errors.Is(err, errGeocodeRateLimited) {
		t.Fatalf("paused job geocode = %v, want errGeocodeRateLimited", err)
	}
	if calls != 1 {
		t.Fatalf("upstream calls = %d, want 1 (pause must skip the later calls)", calls)
	}
	geocodeMu.Lock()
	pause := time.Until(geocodePausedUntil)
	geocodeMu.Unlock()
	if pause < time.Minute || pause > 2*time.Minute+time.Second {
		t.Fatalf("pause = %v, want about Retry-After's 120s", pause)
	}
}
