package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
)

func resetGeoSearchForTest() {
	geoMu.Lock()
	geoLastCall = geoLastCall.Add(-geoMinInterval * 10)
	geoMu.Unlock()
	geoSearchCache = &geoResultCache{entries: map[string]geoCacheEntry{}}
}

// geoSearchNames runs one autocomplete request and returns "name/admin1/cc"
// for each place, plus the names the upstream geocoder was asked for.
func geoSearchNames(t *testing.T, query string, upstream func(name string) string) ([]string, []string) {
	t.Helper()
	var asked []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := r.URL.Query().Get("name")
		asked = append(asked, name)
		_, _ = w.Write([]byte(upstream(name)))
	}))
	defer server.Close()
	previous := geoSearchURL
	geoSearchURL = server.URL
	defer func() { geoSearchURL = previous }()
	resetGeoSearchForTest()

	h := newTestHandler(nil, fakeAuth{}, nil, nil, nil, nil)
	res := httptest.NewRecorder()
	h.handleGeoSearch(res, httptest.NewRequest(http.MethodGet, "/api/jobs/geo/search?name="+url.QueryEscape(query), nil))
	if res.Code != http.StatusOK {
		t.Fatalf("%s: status = %d: %s", query, res.Code, res.Body.String())
	}
	var body struct{ Results []GeoSearchResult }
	if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	var places []string
	for _, row := range body.Results {
		places = append(places, row.Name+"/"+row.Admin1+"/"+row.CountryCode)
	}
	return places, asked
}

const geoFixture = `{"results":[
	{"id":1,"name":"Austin","country_code":"US","admin1":"Texas","feature_code":"PPLA"},
	{"id":2,"name":"Austin","country_code":"US","admin1":"Minnesota","feature_code":"PPLA2"},
	{"id":3,"name":"Austin Park","country_code":"US","admin1":"Texas","feature_code":"PRK"},
	{"id":4,"name":"London","country_code":"GB","admin1":"England","feature_code":"PPLC"},
	{"id":5,"name":"London","country_code":"CA","admin1":"Ontario","feature_code":"PPL"},
	{"id":6,"name":"Toronto","country_code":"CA","admin1":"Ontario","feature_code":"PPLA"},
	{"id":7,"name":"Toronto","country_code":"US","admin1":"Ohio","feature_code":"PPL"},
	{"id":8,"name":"Remote","country_code":"US","admin1":"Oregon","feature_code":"PPL"},
	{"id":9,"name":"Toronto Island","country_code":"CA","admin1":"Ontario","feature_code":"ISL"}
]}`

func TestGeoSearchQualifiersNarrowTheCity(t *testing.T) {
	cases := []struct {
		query string
		want  []string
		asked string
	}{
		{"Austin TX", []string{"Austin/Texas/US"}, "Austin"},
		{"Austin, Texas", []string{"Austin/Texas/US"}, "Austin"},
		{"London, UK", []string{"London/England/GB"}, "London"},
		{"Toronto Canada", []string{"Toronto/Ontario/CA"}, "Toronto"},
		{"Toronto, ON", []string{"Toronto/Ontario/CA"}, "Toronto"},
		{"Toronto, Ohio", []string{"Toronto/Ohio/US"}, "Toronto"},
		{"Austin", []string{"Austin/Texas/US", "Austin/Minnesota/US"}, "Austin"},
	}
	var fixture struct{ Results []GeoSearchResult }
	if err := json.Unmarshal([]byte(geoFixture), &fixture); err != nil {
		t.Fatal(err)
	}
	// Like the real geocoder: name prefix matches only, and a typed
	// qualifier ("Austin TX") finds nothing.
	byName := func(name string) string {
		var rows []GeoSearchResult
		for _, row := range fixture.Results {
			if strings.HasPrefix(row.Name, name) {
				rows = append(rows, row)
			}
		}
		raw, _ := json.Marshal(map[string]any{"results": rows})
		return string(raw)
	}
	for _, tc := range cases {
		places, asked := geoSearchNames(t, tc.query, byName)
		if strings.Join(places, ";") != strings.Join(tc.want, ";") {
			t.Errorf("%s: places = %v, want %v", tc.query, places, tc.want)
		}
		if len(asked) == 0 || asked[0] != tc.asked {
			t.Errorf("%s: upstream asked %v, want %q first", tc.query, asked, tc.asked)
		}
	}
}

func TestGeoSearchFallsBackToRawTextAndCaches(t *testing.T) {
	var calls atomic.Int32
	upstream := func(name string) string {
		calls.Add(1)
		if name == "Springfield" {
			return `{"results":[]}`
		}
		return `{"results":[{"id":1,"name":"Springfield Gardens","country_code":"US","admin1":"New York","feature_code":"PPL"}]}`
	}
	// "Gardens" is no qualifier, so the raw text is searched as typed.
	places, asked := geoSearchNames(t, "Springfield Gardens", upstream)
	if len(places) != 1 || len(asked) != 1 || asked[0] != "Springfield Gardens" {
		t.Fatalf("places = %v, asked = %v", places, asked)
	}
	// A qualifier that filters everything out falls back to the raw text.
	places, asked = geoSearchNames(t, "Springfield, NY", upstream)
	if len(asked) != 2 || asked[1] != "Springfield, NY" || len(places) != 1 {
		t.Fatalf("fallback places = %v, asked = %v", places, asked)
	}

	// A repeated query is answered from the cache.
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		_, _ = w.Write([]byte(geoFixture))
	}))
	defer server.Close()
	previous := geoSearchURL
	geoSearchURL = server.URL
	defer func() { geoSearchURL = previous }()
	resetGeoSearchForTest()
	h := newTestHandler(nil, fakeAuth{}, nil, nil, nil, nil)
	before := calls.Load()
	for range 3 {
		res := httptest.NewRecorder()
		h.handleGeoSearch(res, httptest.NewRequest(http.MethodGet, "/api/jobs/geo/search?name=Austin", nil))
		if res.Code != http.StatusOK {
			t.Fatalf("status = %d", res.Code)
		}
	}
	if got := calls.Load() - before; got != 1 {
		t.Fatalf("upstream calls = %d, want 1 (cached)", got)
	}
}

func TestGeoSearchProxiesGlobalAndOptionalCountryCode(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("name") != "Austin" {
			t.Errorf("upstream query = %s", r.URL.RawQuery)
		}
		_, _ = w.Write([]byte(`{"results":[
			{"id":1,"name":"Austin","latitude":30.26,"longitude":-97.74,"country_code":"US","country":"United States","admin1":"Texas"},
			{"id":2,"name":"Austin","latitude":-33.0,"longitude":151.0,"country_code":"AU","country":"Australia"}
		]}`))
	}))
	defer upstream.Close()
	previous := geoSearchURL
	geoSearchURL = upstream.URL
	defer func() { geoSearchURL = previous }()
	resetGeoSearchForTest()

	h := newTestHandler(nil, fakeAuth{}, nil, nil, nil, nil)
	res := httptest.NewRecorder()
	h.handleGeoSearch(res, httptest.NewRequest(http.MethodGet, "/api/jobs/geo/search?name=Austin", nil))
	if res.Code != http.StatusOK {
		t.Fatalf("global status = %d: %s", res.Code, res.Body.String())
	}
	body := res.Body.String()
	if !strings.Contains(body, `"admin1":"Texas"`) || !strings.Contains(body, `"country":"Australia"`) {
		t.Fatalf("global body = %s", body)
	}

	resetGeoSearchForTest()

	resUS := httptest.NewRecorder()
	h.handleGeoSearch(resUS, httptest.NewRequest(http.MethodGet, "/api/jobs/geo/search?name=Austin&countryCode=US", nil))
	if resUS.Code != http.StatusOK {
		t.Fatalf("US status = %d: %s", resUS.Code, resUS.Body.String())
	}
	bodyUS := resUS.Body.String()
	if !strings.Contains(bodyUS, `"admin1":"Texas"`) || strings.Contains(bodyUS, "Australia") {
		t.Fatalf("US body = %s", bodyUS)
	}
}

func TestGeoSearchRejectsBadInput(t *testing.T) {
	h := newTestHandler(nil, fakeAuth{}, nil, nil, nil, nil)
	for _, query := range []string{"name=a", "name=Austin&count=0", "name=Austin&count=11", "name=" + strings.Repeat("x", 101)} {
		res := httptest.NewRecorder()
		h.handleGeoSearch(res, httptest.NewRequest(http.MethodGet, "/api/jobs/geo/search?"+query, nil))
		if res.Code != http.StatusBadRequest {
			t.Errorf("%s: status = %d, want 400", query, res.Code)
		}
	}
}

func TestGeoSearchErrorsKeepTheKeyOutOfLogs(t *testing.T) {
	closed := httptest.NewServer(nil)
	closed.Close()
	req := httptest.NewRequest(http.MethodGet, closed.URL+"/v1/search?apikey=geo-secret-key&name=Berlin", nil)
	_, err := fetchGeoSearch(req, "")
	if err == nil || strings.Contains(err.Error(), "geo-secret-key") {
		t.Fatalf("fetchGeoSearch error = %v", err)
	}

	var logs bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	rec := httptest.NewRecorder()
	writeGeoSearchErr(rec, fmt.Errorf("lookup: %w", context.Canceled))
	if rec.Code != http.StatusServiceUnavailable || logs.Len() != 0 {
		t.Fatalf("canceled lookup: status %d, logged %q", rec.Code, logs.String())
	}
	writeGeoSearchErr(httptest.NewRecorder(), err)
	if logs.Len() == 0 || strings.Contains(logs.String(), "geo-secret-key") {
		t.Fatalf("failed lookup log = %q", logs.String())
	}
}
