package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/safe"
)

const (
	bigDataCloudReverseURL = "https://api-bdc.net/data/reverse-geocode"
	geoHTTPTimeout         = 8 * time.Second
	geoMinInterval         = 100 * time.Millisecond
	// geoThrottleBudget caps how long a request may wait for the shared
	// upstream slot. These endpoints are public, so anonymous bursts are shed
	// with a 429 rather than queued as parked goroutines.
	geoThrottleBudget = 250 * time.Millisecond
	geoMaxBodyBytes   = 1 << 20 // 1 MiB
)

var (
	geoHTTPClient        = &http.Client{Timeout: geoHTTPTimeout}
	geoReverseHTTPClient = &http.Client{
		Timeout: geoHTTPTimeout,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	geoMu       sync.Mutex
	geoLastCall time.Time
	// geoFetchURL is overridable in tests.
	geoFetchURL = bigDataCloudReverseURL
)

// GeoPlace is the stable public JSON contract for /api/jobs/geo/*.
type GeoPlace struct {
	CountryName string `json:"countryName,omitempty"`
	CountryCode string `json:"countryCode,omitempty"`
	City        string `json:"city,omitempty"`
	Region      string `json:"region,omitempty"`
	RegionCode  string `json:"regionCode,omitempty"`
}

type bigDataCloudPayload struct {
	City                     string `json:"city"`
	Locality                 string `json:"locality"`
	PrincipalSubdivision     string `json:"principalSubdivision"`
	PrincipalSubdivisionCode string `json:"principalSubdivisionCode"`
	CountryName              string `json:"countryName"`
	CountryCode              string `json:"countryCode"`
}

// throttleGeo reserves the next upstream call slot without sleeping under the
// lock. It reports false when the wait to the next free slot exceeds
// geoThrottleBudget or when ctx is cancelled while waiting.
func throttleGeo(ctx context.Context) bool {
	geoMu.Lock()
	now := time.Now()
	next := geoLastCall.Add(geoMinInterval)
	if next.Before(now) {
		next = now
	}
	wait := next.Sub(now)
	if wait > geoThrottleBudget {
		geoMu.Unlock()
		return false
	}
	geoLastCall = next
	geoMu.Unlock()
	if wait > 0 {
		if err := safe.SleepContext(ctx, wait); err != nil {
			return false
		}
	}
	return true
}

func placeFromBigDataCloud(payload bigDataCloudPayload) GeoPlace {
	city := strings.TrimSpace(payload.City)
	if city == "" {
		city = strings.TrimSpace(payload.Locality)
	}
	return GeoPlace{
		CountryName: strings.TrimSpace(payload.CountryName),
		CountryCode: strings.TrimSpace(payload.CountryCode),
		City:        city,
		Region:      strings.TrimSpace(payload.PrincipalSubdivision),
		RegionCode:  strings.TrimSpace(payload.PrincipalSubdivisionCode),
	}
}

func fetchBigDataCloud(ctx context.Context, params url.Values, key string) (GeoPlace, error) {
	params.Set("localityLanguage", "en")
	reqURL := geoFetchURL + "?" + params.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, reqURL, nil)
	if err != nil {
		return GeoPlace{}, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("X-BDC-Key", key)
	req.Header.Set("User-Agent", "linear-pad-geo/1.0")

	res, err := geoReverseHTTPClient.Do(req)
	if err != nil {
		return GeoPlace{}, fmt.Errorf("bigdatacloud request failed")
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, geoMaxBodyBytes))
	if err != nil {
		return GeoPlace{}, err
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return GeoPlace{}, fmt.Errorf("bigdatacloud status %d", res.StatusCode)
	}
	var payload bigDataCloudPayload
	if err := json.Unmarshal(body, &payload); err != nil {
		return GeoPlace{}, err
	}
	place := placeFromBigDataCloud(payload)
	if place.CountryName == "" && place.CountryCode == "" && place.City == "" && place.Region == "" {
		return GeoPlace{}, fmt.Errorf("empty geocode response")
	}
	return place, nil
}

// handleGeoReverse reverse-geocodes GPS coordinates via BigDataCloud.
// Public (no auth) — used by Near me.
func (h *Handler) handleGeoReverse(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	q := r.URL.Query()
	latRaw := strings.TrimSpace(q.Get("latitude"))
	lngRaw := strings.TrimSpace(q.Get("longitude"))
	lat, latErr := strconv.ParseFloat(latRaw, 64)
	lng, lngErr := strconv.ParseFloat(lngRaw, 64)
	if latErr != nil || lngErr != nil ||
		math.IsNaN(lat) || math.IsInf(lat, 0) ||
		math.IsNaN(lng) || math.IsInf(lng, 0) ||
		lat < -90 || lat > 90 || lng < -180 || lng > 180 {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid latitude or longitude")
		return
	}

	key := strings.TrimSpace(os.Getenv("JOBS_BIGDATACLOUD_API_KEY"))
	if key == "" {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "reverse geocoding is not configured")
		return
	}
	if !throttleGeo(r.Context()) {
		if r.Context().Err() != nil {
			return
		}
		httputil.WriteErr(w, http.StatusTooManyRequests, "geo lookup rate limited")
		return
	}
	params := url.Values{}
	params.Set("latitude", strconv.FormatFloat(lat, 'f', -1, 64))
	params.Set("longitude", strconv.FormatFloat(lng, 'f', -1, 64))
	place, err := fetchBigDataCloud(r.Context(), params, key)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusBadGateway, "geo lookup failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, place)
}
