package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/LinearBits/linear-job/jobs/ingest"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

const (
	geoSearchMaxName  = 100
	geoSearchMaxCount = 10
)

// geoSearchURL is overridable in tests; empty uses the configured geocoder
// (ingest.Geocoder: JOBS_GEOCODER_URL, JOBS_GEOCODER_API_KEY, JOBS_GEOCODER).
var geoSearchURL = ""

// GeoSearchResult is one place for location autocomplete. Field names match
// Open-Meteo's so the client parses a proxied answer unchanged.
type GeoSearchResult struct {
	ID          int64   `json:"id"`
	Name        string  `json:"name"`
	Latitude    float64 `json:"latitude"`
	Longitude   float64 `json:"longitude"`
	CountryCode string  `json:"country_code,omitempty"`
	Country     string  `json:"country,omitempty"`
	Admin1      string  `json:"admin1,omitempty"`
	FeatureCode string  `json:"feature_code,omitempty"`
	Population  int64   `json:"population,omitempty"`
}

// handleGeoSearch proxies forward geocoding for location autocomplete, so the
// browser never contacts the provider itself. Searches globally unless the
// caller narrows to a 2-letter countryCode. A typed qualifier ("Austin TX",
// "London, UK", "Toronto, ON") searches the city and keeps the places in that
// state or country, which the geocoder cannot do from the raw text.
func (h *Handler) handleGeoSearch(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	name := strings.Join(strings.Fields(q.Get("name")), " ")
	if utf8.RuneCountInString(name) < 2 || utf8.RuneCountInString(name) > geoSearchMaxName {
		httputil.WriteErr(w, http.StatusBadRequest, "name must be 2 to 100 characters")
		return
	}
	count := 6
	if raw := strings.TrimSpace(q.Get("count")); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > geoSearchMaxCount {
			httputil.WriteErr(w, http.StatusBadRequest, "count must be 1 to 10")
			return
		}
		count = n
	}
	countryCode := strings.ToUpper(strings.TrimSpace(q.Get("countryCode")))
	if len(countryCode) != 2 {
		countryCode = ""
	}
	cacheKey := strings.ToLower(name) + "|" + strconv.Itoa(count) + "|" + countryCode
	if cached, ok := geoSearchCache.get(cacheKey); ok {
		w.Header().Set("Cache-Control", "public, max-age=86400")
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"results": cached})
		return
	}

	parsed, qualified := parseGeoQuery(name)
	var results []GeoSearchResult
	if qualified {
		rows, err := h.queryGeoSearch(r, parsed.name, countryCode)
		if err != nil {
			writeGeoSearchErr(w, err)
			return
		}
		results = parsed.keep(rows)
	}
	if len(results) == 0 {
		rows, err := h.queryGeoSearch(r, name, countryCode)
		if err != nil {
			writeGeoSearchErr(w, err)
			return
		}
		results = rows
	}
	results = populatedPlaces(results)
	if len(results) > count {
		results = results[:count]
	}
	geoSearchCache.put(cacheKey, results)
	w.Header().Set("Cache-Control", "public, max-age=86400")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"results": results})
}

var (
	errGeoRateLimited = errors.New("geo lookup rate limited")
	errGeoDisabled    = errors.New("geo lookup disabled")
)

func writeGeoSearchErr(w http.ResponseWriter, err error) {
	if errors.Is(err, errGeoRateLimited) {
		httputil.WriteErr(w, http.StatusTooManyRequests, "geo lookup rate limited")
		return
	}
	if errors.Is(err, errGeoDisabled) {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "location search is not configured")
		return
	}
	if errors.Is(err, context.Canceled) {
		// The member typed on or left: nothing failed.
		httputil.WriteErr(w, http.StatusServiceUnavailable, "geo lookup canceled")
		return
	}
	httputil.LogAndWriteErr(w, err, http.StatusBadGateway, "geo lookup failed")
}

// queryGeoSearch asks the geocoder for up to geoSearchMaxCount places, so
// qualifier and feature filtering still leave enough rows to show.
func (h *Handler) queryGeoSearch(r *http.Request, name, countryCode string) ([]GeoSearchResult, error) {
	if !throttleGeo(r.Context()) {
		if err := r.Context().Err(); err != nil {
			return nil, err
		}
		return nil, errGeoRateLimited
	}
	cfg := ingest.Geocoder()
	if geoSearchURL != "" {
		cfg = ingest.GeocoderConfig{SearchURL: geoSearchURL}
	}
	if cfg.Disabled {
		return nil, errGeoDisabled
	}
	params := url.Values{}
	params.Set("name", name)
	params.Set("count", strconv.Itoa(geoSearchMaxCount))
	params.Set("language", "en")
	params.Set("format", "json")
	if countryCode != "" {
		params.Set("countryCode", countryCode)
	}
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, cfg.RequestURL(params), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "linear-pad-geo/1.0")
	return fetchGeoSearch(req, countryCode)
}

// populatedPlaces drops parks, airports, peaks, islands and the like: only
// towns (PPL*), administrative areas (ADM*) and countries (PCL*) are places a
// job can be in.
func populatedPlaces(rows []GeoSearchResult) []GeoSearchResult {
	out := make([]GeoSearchResult, 0, len(rows))
	for _, row := range rows {
		code := strings.ToUpper(row.FeatureCode)
		if code == "" || strings.HasPrefix(code, "PPL") || strings.HasPrefix(code, "ADM") || strings.HasPrefix(code, "PCL") {
			out = append(out, row)
		}
	}
	return out
}

// geoPlaceFilter is one acceptable (country, admin1) pair for a qualifier;
// an empty field accepts anything.
type geoPlaceFilter struct {
	countryCode string
	admin1      string
	adminPrefix string
}

// geoQuery is the city to geocode plus one filter set per typed qualifier.
type geoQuery struct {
	name       string
	qualifiers []geoFilterSet
}

// keep returns the rows that satisfy every qualifier (each qualifier may be
// read several ways, e.g. "DE" is Delaware or Germany).
func (q geoQuery) keep(rows []GeoSearchResult) []GeoSearchResult {
	out := make([]GeoSearchResult, 0, len(rows))
	for _, row := range rows {
		ok := true
		for _, set := range q.qualifiers {
			if !set.matches(row) {
				ok = false
				break
			}
		}
		if ok {
			out = append(out, row)
		}
	}
	return out
}

func (f geoPlaceFilter) matches(row GeoSearchResult) bool {
	if f.countryCode != "" && !strings.EqualFold(row.CountryCode, f.countryCode) {
		return false
	}
	if f.admin1 != "" && !strings.EqualFold(foldAccents(row.Admin1), foldAccents(f.admin1)) {
		return false
	}
	if f.adminPrefix != "" {
		admin := foldAccents(row.Admin1)
		country := foldAccents(row.Country)
		if !strings.HasPrefix(admin, f.adminPrefix) && !strings.HasPrefix(country, f.adminPrefix) {
			return false
		}
	}
	return true
}

// geoFilterSet ORs the readings of one qualifier.
type geoFilterSet []geoPlaceFilter

func (s geoFilterSet) matches(row GeoSearchResult) bool {
	for _, f := range s {
		if f.matches(row) {
			return true
		}
	}
	return false
}

// qualifierReadings lists every way a qualifier can be read: a US state, a
// Canadian/Australian region, or a country.
func qualifierReadings(raw string) geoFilterSet {
	var out geoFilterSet
	if name, code := resolveUSState(raw); code != "" {
		out = append(out, geoPlaceFilter{countryCode: "US", admin1: usStateTitle(name)})
	}
	if name, _, country, ok := resolveRegion(raw); ok {
		out = append(out, geoPlaceFilter{countryCode: ingest.CountryCodeFor(country), admin1: name})
	}
	if cc := ingest.CountryCodeFor(raw); cc != "" {
		out = append(out, geoPlaceFilter{countryCode: cc})
	}
	return out
}

func usStateTitle(name string) string {
	words := strings.Fields(name)
	for i, word := range words {
		if word == "of" {
			continue
		}
		words[i] = strings.ToUpper(word[:1]) + word[1:]
	}
	return strings.Join(words, " ")
}

// parseGeoQuery splits "City, qualifier[, qualifier]" or "City qualifier"
// into the name to geocode and the filters its results must pass. It reports
// false when the text carries no recognisable qualifier.
func parseGeoQuery(text string) (geoQuery, bool) {
	if strings.Contains(text, ",") {
		var segments []string
		for _, seg := range strings.Split(text, ",") {
			if trimmed := strings.TrimSpace(seg); trimmed != "" {
				segments = append(segments, trimmed)
			}
		}
		if len(segments) < 2 || utf8.RuneCountInString(segments[0]) < 2 {
			return geoQuery{}, false
		}
		q := geoQuery{name: segments[0]}
		for _, seg := range segments[1:] {
			readings := qualifierReadings(seg)
			if len(readings) == 0 {
				readings = geoFilterSet{{adminPrefix: foldAccents(seg)}}
			}
			q.qualifiers = append(q.qualifiers, readings)
		}
		return q, true
	}
	words := strings.Fields(text)
	for k := min(3, len(words)-1); k >= 1; k-- {
		head := strings.Join(words[:len(words)-k], " ")
		if utf8.RuneCountInString(head) < 2 {
			continue
		}
		if readings := qualifierReadings(strings.Join(words[len(words)-k:], " ")); len(readings) > 0 {
			return geoQuery{name: head, qualifiers: []geoFilterSet{readings}}, true
		}
	}
	return geoQuery{}, false
}
func fetchGeoSearch(req *http.Request, countryCode string) ([]GeoSearchResult, error) {
	res, err := geoHTTPClient.Do(req)
	if err != nil {
		return nil, ingest.RedactURLError(err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, geoMaxBodyBytes))
	if err != nil {
		return nil, err
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return nil, fmt.Errorf("geocoding status %d", res.StatusCode)
	}
	var payload struct {
		Results []GeoSearchResult `json:"results"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, err
	}
	if countryCode == "" {
		if payload.Results == nil {
			return []GeoSearchResult{}, nil
		}
		return payload.Results, nil
	}
	out := make([]GeoSearchResult, 0, len(payload.Results))
	for _, row := range payload.Results {
		if strings.EqualFold(row.CountryCode, countryCode) {
			out = append(out, row)
		}
	}
	return out, nil
}

const (
	geoSearchCacheTTL = 6 * time.Hour
	geoSearchCacheMax = 2000
)

// geoSearchCache remembers answers per query: autocomplete repeats the same
// prefixes for every visitor, and the upstream geocoder is shared and slow.
var geoSearchCache = &geoResultCache{entries: map[string]geoCacheEntry{}}

type geoCacheEntry struct {
	results []GeoSearchResult
	expires time.Time
}

type geoResultCache struct {
	mu      sync.Mutex
	entries map[string]geoCacheEntry
}

func (c *geoResultCache) get(key string) ([]GeoSearchResult, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	entry, ok := c.entries[key]
	if !ok || time.Now().After(entry.expires) {
		return nil, false
	}
	return entry.results, true
}

func (c *geoResultCache) put(key string, results []GeoSearchResult) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.entries) >= geoSearchCacheMax {
		now := time.Now()
		for k, entry := range c.entries {
			if now.After(entry.expires) {
				delete(c.entries, k)
			}
		}
		if len(c.entries) >= geoSearchCacheMax {
			c.entries = map[string]geoCacheEntry{}
		}
	}
	c.entries[key] = geoCacheEntry{results: results, expires: time.Now().Add(geoSearchCacheTTL)}
}
