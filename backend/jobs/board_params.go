package jobs

import (
	"math"
	"net/url"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/LinearBits/linear-job/jobs/ingest"
)

// parseNearbyQuery reads optional lat/lng/radiusKm. All absent → disabled (ok).
// Any present → all three required and in range. radiusKm is kilometers.
func parseNearbyQuery(q url.Values) (lat, lng, radiusKm float64, ok bool) {
	rawLat, hasLat := q["lat"]
	rawLng, hasLng := q["lng"]
	rawR, hasR := q["radiusKm"]
	if !hasLat && !hasLng && !hasR {
		return 0, 0, 0, true
	}
	if len(rawLat) == 0 || len(rawLng) == 0 || len(rawR) == 0 {
		return 0, 0, 0, false
	}
	lat, err1 := strconv.ParseFloat(strings.TrimSpace(rawLat[0]), 64)
	lng, err2 := strconv.ParseFloat(strings.TrimSpace(rawLng[0]), 64)
	radiusKm, err3 := strconv.ParseFloat(strings.TrimSpace(rawR[0]), 64)
	if err1 != nil || err2 != nil || err3 != nil ||
		math.IsNaN(lat) || math.IsInf(lat, 0) ||
		math.IsNaN(lng) || math.IsInf(lng, 0) ||
		math.IsNaN(radiusKm) || math.IsInf(radiusKm, 0) {
		return 0, 0, 0, false
	}
	if lat < -90 || lat > 90 || lng < -180 || lng > 180 {
		return 0, 0, 0, false
	}
	if radiusKm <= 0 || radiusKm > 500 {
		return 0, 0, 0, false
	}
	return lat, lng, radiusKm, true
}

// normalizeGlobalCountry treats omitted or global aliases ("all", "global",
// "worldwide") as empty string (no country filter = global market).
//
// Jobs store the full country name ("United States"), so a code or alias
// ("US", "us", "uk", "DE", "united states") resolves to that name first.
func normalizeGlobalCountry(raw string) string {
	c := strings.Join(strings.Fields(raw), " ")
	switch strings.ToLower(c) {
	case "", "all", "global", "worldwide":
		return ""
	}
	if name := resolveCountryName(c); name != "" {
		return name
	}
	if len(c) == 2 {
		if name := ingest.CountryNameForCode(c); name != "" {
			return name
		}
	}
	return c
}

// maxListOffset bounds offset paging on list endpoints.
const maxListOffset = 10_000

// maxBoardTextRunes bounds each free-text board filter: each one becomes an
// ILIKE pattern on a public route.
const maxBoardTextRunes = 200

// boardTextParams are the board's free-text filters.
var boardTextParams = []string{"q", "company", "location", "department", "seniority", "industry", "companySize", "source"}

// oversizedBoardText names the first free-text filter longer than
// maxBoardTextRunes, or reports ok.
func oversizedBoardText(q url.Values) (string, bool) {
	for _, name := range boardTextParams {
		if utf8.RuneCountInString(strings.TrimSpace(q.Get(name))) > maxBoardTextRunes {
			return name, false
		}
	}
	return "", true
}
