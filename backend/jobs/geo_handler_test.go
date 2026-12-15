package jobs

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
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
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("latitude") != "47.6" || r.URL.Query().Get("longitude") != "-122.3" {
			t.Fatalf("unexpected query: %s", r.URL.RawQuery)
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
	var place GeoPlace
	if err := json.Unmarshal(rec.Body.Bytes(), &place); err != nil {
		t.Fatal(err)
	}
	if place.City != "Seattle" || place.CountryCode != "US" || place.RegionCode != "WA" {
		t.Fatalf("unexpected place: %+v", place)
	}
}

func TestHandleGeoReverseShedsWhenThrottleBusy(t *testing.T) {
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
