package jobs

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestHandleGeoReverseValidatesCoords(t *testing.T) {
	h := &Handler{}
	req := httptest.NewRequest(http.MethodGet, "/api/jobs/geo/reverse?latitude=abc&longitude=1", nil)
	rec := httptest.NewRecorder()
	h.handleGeoReverse(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400", rec.Code)
	}
}

func TestHandleGeoReverseProxiesProvider(t *testing.T) {
	t.Setenv("JOBS_BIGDATACLOUD_API_KEY", " geo-test-key ")
	if bigDataCloudReverseURL != "https://api-bdc.net/data/reverse-geocode" {
		t.Fatal("reverse lookup must use the server API")
	}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("latitude") != "47.6" || r.URL.Query().Get("longitude") != "-122.3" ||
			r.URL.Query().Get("localityLanguage") != "en" || len(r.URL.Query()) != 3 {
			t.Error("unexpected geocoding query")
		}
		if r.Header.Get("X-BDC-Key") != "geo-test-key" || strings.Contains(r.URL.String(), "geo-test-key") {
			t.Error("server key must be sent only in the authentication header")
		}
		_ = json.NewEncoder(w).Encode(map[string]string{
			"city":                     "Seattle",
			"principalSubdivision":     "Washington",
			"principalSubdivisionCode": "WA",
			"countryName":              "United States",
			"countryCode":              "US",
		})
	}))
	defer upstream.Close()

	prev := geoFetchURL
	geoFetchURL = upstream.URL
	defer func() { geoFetchURL = prev }()

	h := &Handler{}
	req := httptest.NewRequest(http.MethodGet, "/api/jobs/geo/reverse?latitude=47.6&longitude=-122.3", nil)
	rec := httptest.NewRecorder()
	h.handleGeoReverse(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("Cache-Control") != "private, no-store" {
		t.Error("reverse lookup must not be cached")
	}
	var place GeoPlace
	if err := json.Unmarshal(rec.Body.Bytes(), &place); err != nil {
		t.Fatal(err)
	}
	if place.City != "Seattle" || place.CountryCode != "US" || place.RegionCode != "WA" {
		t.Fatalf("unexpected place: %+v", place)
	}
}

func TestHandleGeoReverseRequiresServerKey(t *testing.T) {
	t.Setenv("JOBS_BIGDATACLOUD_API_KEY", "  ")
	t.Setenv("JOBS_GEOCODER_API_KEY", "forward-only")
	upstream := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Error("no coordinates should leave the server without a reverse geocoder key")
	}))
	defer upstream.Close()
	prev := geoFetchURL
	geoFetchURL = upstream.URL
	defer func() { geoFetchURL = prev }()

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/jobs/geo/reverse?latitude=47&longitude=-122&key=visitor", nil)
	(&Handler{}).handleGeoReverse(rec, req)
	if rec.Code != http.StatusServiceUnavailable || strings.Contains(rec.Body.String(), "forward-only") {
		t.Fatalf("expected unavailable reverse lookup, got %d", rec.Code)
	}
}

func TestHandleGeoReverseDoesNotFollowRedirects(t *testing.T) {
	t.Setenv("JOBS_BIGDATACLOUD_API_KEY", "geo-test-key")
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" {
			t.Error("reverse lookup followed a redirect")
			return
		}
		http.Redirect(w, r, "/redirected", http.StatusTemporaryRedirect)
	}))
	defer upstream.Close()
	prev := geoFetchURL
	geoFetchURL = upstream.URL
	defer func() { geoFetchURL = prev }()

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/jobs/geo/reverse?latitude=47&longitude=-122", nil)
	(&Handler{}).handleGeoReverse(rec, req)
	if rec.Code != http.StatusBadGateway || strings.Contains(rec.Body.String(), "geo-test-key") {
		t.Fatalf("unexpected redirect response: %d", rec.Code)
	}
}

func TestHandleGeoReverseShedsWhenThrottleBusy(t *testing.T) {
	t.Setenv("JOBS_BIGDATACLOUD_API_KEY", "geo-test-key")
	// Park the shared slot far enough in the future that the wait exceeds the
	// budget — the handler must answer 429 instead of queueing.
	geoMu.Lock()
	prev := geoLastCall
	geoLastCall = time.Now().Add(geoThrottleBudget + geoMinInterval)
	geoMu.Unlock()
	defer func() {
		geoMu.Lock()
		geoLastCall = prev
		geoMu.Unlock()
	}()

	h := &Handler{}
	req := httptest.NewRequest(http.MethodGet, "/api/jobs/geo/reverse?latitude=47.6&longitude=-122.3", nil)
	rec := httptest.NewRecorder()
	h.handleGeoReverse(rec, req)
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("status = %d, want 429", rec.Code)
	}
}

func TestGeoEndpointsRejectNaN(t *testing.T) {
	h := &Handler{}
	req := httptest.NewRequest(http.MethodGet, "/api/jobs/geo/reverse?latitude=NaN&longitude=-122.3", nil)
	rec := httptest.NewRecorder()
	h.handleGeoReverse(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("geo reverse NaN status = %d, want 400", rec.Code)
	}

	req2 := httptest.NewRequest(http.MethodGet, "/api/jobs?lat=NaN&lng=-122.3&radiusKm=25", nil)
	if _, _, _, ok := parseNearbyQuery(req2.URL.Query()); ok {
		t.Fatal("parseNearbyQuery accepted NaN lat")
	}
}
