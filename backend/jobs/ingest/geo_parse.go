package ingest

import (
	"regexp"
	"strings"
)

// geoTarget is the place a posting's free-text location names, reduced to
// what a city geocoder can resolve without guessing.
type geoTarget struct {
	City        string
	Admin1      string // state / region name the city must sit in ("" = any)
	CountryCode string // ISO alpha-2 the city must sit in ("" = any)
	// AltAdmin1/AltCountryCode replace the constraint when nothing matches it:
	// "Munich, DE" is Germany, not Delaware; "Woodland Hills, LA" is Los Angeles.
	HasAlt         bool
	AltAdmin1      string
	AltCountryCode string
}

func (t geoTarget) key() string {
	return strings.ToLower(strings.Join([]string{t.City, t.Admin1, t.CountryCode, t.AltAdmin1, t.AltCountryCode}, "|"))
}

// searches lists the constrained lookups to try in order.
func (t geoTarget) searches() []geoTarget {
	out := []geoTarget{{City: t.City, Admin1: t.Admin1, CountryCode: t.CountryCode}}
	if t.HasAlt {
		out = append(out, geoTarget{City: t.City, Admin1: t.AltAdmin1, CountryCode: t.AltCountryCode})
	}
	if m := geoSaintRe.FindStringSubmatch(t.City); m != nil {
		for _, base := range append([]geoTarget(nil), out...) {
			base.City = "Saint " + m[1]
			out = append(out, base)
		}
	}
	return out
}

var (
	geoFlagRe       = regexp.MustCompile(`[\x{1F1E6}-\x{1F1FF}]`)
	geoBracketRe    = regexp.MustCompile(`[()\[\]]`)
	geoSaintRe      = regexp.MustCompile(`(?i)^st\.?\s+(.+)$`)
	geoLeadNoiseRe  = regexp.MustCompile(`(?i)^(?:fully\s+remote|remote|hybrid|on-?\s?site|based\s+in|located\s+in|in|the|near)\s+`)
	geoTrailNoiseRe = regexp.MustCompile(`(?i)\s+(?:only|preferred|hybrid|remote|on-?\s?site|based|considered)$`)
	// geoNoiseRe marks a segment that is eligibility or schedule text, not a place.
	geoNoiseRe        = regexp.MustCompile(`(?i)required|citizen|authori[sz]ation|eligib|time\s?zones?|\bhours\b|countries|sponsor|clearab|clearance|structure|\bfirst\b|\bcoast\b|http|www\.|\.com\b|@|\+|/|\d+\s*days`)
	geoAlternativesRe = regexp.MustCompile(`(?i)\s*(?:;|\||\n|\s/\s|\sor\s|\sand\s|&)\s*`)
	geoSegmentRe      = regexp.MustCompile(`\s*(?:,|\s[-–—]\s)\s*`)
	geoPostalRe       = regexp.MustCompile(`\s+\d{4,}(?:-\d+)?$`)
	// geoCodedPathRe reads ATS location codes: "US-CA-San Francisco", "USA-NY-New York".
	geoCodedPathRe = regexp.MustCompile(`^([A-Z]{2,3})-([A-Z]{2})-(.+)$`)
	geoAreaAffixRe = regexp.MustCompile(`(?i)^(?:greater|metro(?:politan)?)\s+|\s+(?:metro(?:politan)?(?:\s+area)?|area|region|county|hq|office|headquarters)$`)
)

// geoWorkModeTokens are segments that describe how, not where.
var geoWorkModeTokens = map[string]bool{
	"remote": true, "hybrid": true, "onsite": true, "on-site": true, "on site": true,
	"in office": true, "in-office": true, "office": true, "anywhere": true, "worldwide": true,
	"global": true, "flexible": true, "multiple locations": true, "various": true,
	"various locations": true, "distributed": true, "home based": true, "home-based": true,
	"work from home": true, "wfh": true, "tbd": true, "n/a": true, "americas": true,
	"north america": true, "emea": true, "apac": true, "latam": true, "europe": true, "eu": true,
	"south america": true, "latin america": true, "central america": true, "asia": true,
	"asia pacific": true, "africa": true, "oceania": true, "middle east": true, "nordics": true,
	"dach": true, "benelux": true, "international": true, "any": true, "nationwide": true,
}

// geoAmbiguousStateCodes are USPS codes that are also ISO countries a posting
// writes after a city; the state is tried first, then the country.
var geoAmbiguousStateCodes = map[string]bool{
	"CA": true, "DE": true, "IN": true, "IL": true, "AR": true, "CO": true, "ID": true, "MT": true,
}

var geoCollisionCityCountries = map[string]string{
	"toronto": "CA", "vancouver": "CA", "montreal": "CA", "montréal": "CA",
	"calgary": "CA", "ottawa": "CA", "mississauga": "CA", "edmonton": "CA",
	"winnipeg": "CA", "waterloo": "CA",
	"berlin": "DE", "munich": "DE", "munchen": "DE", "münchen": "DE",
	"frankfurt": "DE", "hamburg": "DE", "garching": "DE", "cologne": "DE",
	"köln": "DE", "stuttgart": "DE", "dusseldorf": "DE", "düsseldorf": "DE",
	"leipzig": "DE", "dresden": "DE", "nuremberg": "DE", "hannover": "DE",
	"nürnberg": "DE", "nurnberg": "DE", "heidelberg": "DE", "karlsruhe": "DE",
	"mannheim": "DE", "bremen": "DE", "dortmund": "DE", "essen": "DE",
	"bonn": "DE", "aachen": "DE",
	"bangalore": "IN", "bengaluru": "IN", "hyderabad": "IN", "mumbai": "IN",
	"delhi": "IN", "new delhi": "IN", "pune": "IN", "chennai": "IN",
	"noida": "IN", "gurgaon": "IN", "gurugram": "IN", "kolkata": "IN",
	"ahmedabad": "IN",
	"tel aviv":  "IL", "jerusalem": "IL", "haifa": "IL", "herzliya": "IL",
	"buenos aires": "AR", "cordoba": "AR", "córdoba": "AR",
	"mendoza": "AR", "rosario": "AR",
	"bogota": "CO", "bogotá": "CO", "medellin": "CO", "medellín": "CO",
	"cali":    "CO",
	"jakarta": "ID", "surabaya": "ID", "bandung": "ID",
}

// geoCountryAliases maps a lowercase country name or code to ISO alpha-2.
var geoCountryAliases = func() map[string]string {
	m := map[string]string{
		"united states": "US", "united states of america": "US", "usa": "US", "u.s.": "US",
		"u.s.a.": "US", "u.s": "US", "u.s.a": "US", "us": "US", "america": "US",
		"dominican republic": "DO", "puerto rico": "PR", "new zealand": "NZ",
		"united kingdom": "GB", "uk": "GB", "u.k.": "GB", "great britain": "GB", "britain": "GB",
		"england": "GB", "scotland": "GB", "wales": "GB", "northern ireland": "GB",
		"germany": "DE", "deutschland": "DE", "canada": "CA", "india": "IN", "israel": "IL",
		"south korea": "KR", "korea": "KR", "philippines": "PH", "indonesia": "ID",
		"vietnam": "VN", "thailand": "TH", "hong kong": "HK", "taiwan": "TW",
		"czechia": "CZ", "czech republic": "CZ", "greece": "GR", "hungary": "HU",
		"romania": "RO", "ukraine": "UA", "turkey": "TR", "türkiye": "TR", "nigeria": "NG",
		"kenya": "KE", "pakistan": "PK", "bangladesh": "BD", "egypt": "EG", "argentina": "AR",
		"colombia": "CO", "chile": "CL", "peru": "PE", "estonia": "EE", "lithuania": "LT",
		"latvia": "LV", "luxembourg": "LU", "bulgaria": "BG", "croatia": "HR", "serbia": "RS",
		"slovakia": "SK", "slovenia": "SI", "malaysia": "MY", "saudi arabia": "SA",
		"qatar": "QA", "uae": "AE", "costa rica": "CR", "uruguay": "UY",
	}
	for code, name := range locationISOCountryNames {
		if _, ok := m[strings.ToLower(name)]; !ok {
			m[strings.ToLower(name)] = code
		}
	}
	m["united kingdom"] = "GB"
	return m
}()

// geoUSStates maps USPS codes to the admin1 names the geocoder returns.
var geoUSStates = map[string]string{
	"AL": "Alabama", "AK": "Alaska", "AZ": "Arizona", "AR": "Arkansas", "CA": "California",
	"CO": "Colorado", "CT": "Connecticut", "DE": "Delaware", "FL": "Florida", "GA": "Georgia",
	"HI": "Hawaii", "ID": "Idaho", "IL": "Illinois", "IN": "Indiana", "IA": "Iowa",
	"KS": "Kansas", "KY": "Kentucky", "LA": "Louisiana", "ME": "Maine", "MD": "Maryland",
	"MA": "Massachusetts", "MI": "Michigan", "MN": "Minnesota", "MS": "Mississippi",
	"MO": "Missouri", "MT": "Montana", "NE": "Nebraska", "NV": "Nevada", "NH": "New Hampshire",
	"NJ": "New Jersey", "NM": "New Mexico", "NY": "New York", "NC": "North Carolina",
	"ND": "North Dakota", "OH": "Ohio", "OK": "Oklahoma", "OR": "Oregon", "PA": "Pennsylvania",
	"RI": "Rhode Island", "SC": "South Carolina", "SD": "South Dakota", "TN": "Tennessee",
	"TX": "Texas", "UT": "Utah", "VT": "Vermont", "VA": "Virginia", "WA": "Washington",
	"WV": "West Virginia", "WI": "Wisconsin", "WY": "Wyoming", "DC": "District of Columbia",
}

// CountryNameForCode returns the stored country name for an ISO alpha-2
// code ("DE" → "Germany"), or "" for an unknown code.
func CountryNameForCode(code string) string {
	code = strings.ToUpper(strings.TrimSpace(code))
	if name, ok := locationISOCountryNames[code]; ok {
		return name
	}
	return countryCodeNames[code]
}

// countryCodeNames covers the codes locationISOCountryNames leaves out
// because free text cannot tell them from US states ("DE", "CA", "IN"); a
// country filter param names a country, so they are safe there.
var countryCodeNames = map[string]string{
	"DE": "Germany", "CA": "Canada", "IN": "India", "AR": "Argentina", "CO": "Colombia",
	"ID": "Indonesia", "MY": "Malaysia", "PH": "Philippines", "KR": "South Korea", "TW": "Taiwan",
	"HK": "Hong Kong", "CZ": "Czechia", "GR": "Greece", "HU": "Hungary", "RO": "Romania",
	"UA": "Ukraine", "TR": "Turkey", "EG": "Egypt", "NG": "Nigeria", "KE": "Kenya",
	"PK": "Pakistan", "BD": "Bangladesh", "CL": "Chile", "PE": "Peru", "VN": "Vietnam",
	"TH": "Thailand", "SA": "Saudi Arabia", "QA": "Qatar", "CR": "Costa Rica", "UY": "Uruguay",
	"EE": "Estonia", "LT": "Lithuania", "LV": "Latvia", "LU": "Luxembourg", "BG": "Bulgaria",
	"HR": "Croatia", "RS": "Serbia", "SK": "Slovakia", "SI": "Slovenia",
}

// CountryCodeFor returns the ISO alpha-2 code a country name or alias names
// ("uk" → GB, "Germany" → DE), or "" when the text names no country.
func CountryCodeFor(name string) string {
	key := strings.ToLower(strings.TrimSuffix(strings.Join(strings.Fields(name), " "), "."))
	return geoCountryAliases[key]
}

var geoUSStateNames = func() map[string]string {
	m := make(map[string]string, len(geoUSStates))
	for _, name := range geoUSStates {
		m[strings.ToLower(name)] = name
	}
	return m
}()

// geoCityAliases resolves metro nicknames a geocoder cannot.
var geoCityAliases = map[string]geoTarget{
	"nyc":                     {City: "New York", Admin1: "New York", CountryCode: "US"},
	"new york city":           {City: "New York", Admin1: "New York", CountryCode: "US"},
	"manhattan":               {City: "New York", Admin1: "New York", CountryCode: "US"},
	"sf":                      {City: "San Francisco", Admin1: "California", CountryCode: "US"},
	"sf bay area":             {City: "San Francisco", Admin1: "California", CountryCode: "US"},
	"sf bay":                  {City: "San Francisco", Admin1: "California", CountryCode: "US"},
	"sfba":                    {City: "San Francisco", Admin1: "California", CountryCode: "US"},
	"bay area":                {City: "San Francisco", Admin1: "California", CountryCode: "US"},
	"san francisco bay area":  {City: "San Francisco", Admin1: "California", CountryCode: "US"},
	"silicon valley":          {City: "San Jose", Admin1: "California", CountryCode: "US"},
	"la":                      {City: "Los Angeles", Admin1: "California", CountryCode: "US"},
	"dc":                      {City: "Washington", Admin1: "District of Columbia", CountryCode: "US"},
	"washington dc":           {City: "Washington", Admin1: "District of Columbia", CountryCode: "US"},
	"washington d.c.":         {City: "Washington", Admin1: "District of Columbia", CountryCode: "US"},
	"research triangle":       {City: "Raleigh", Admin1: "North Carolina", CountryCode: "US"},
	"dfw":                     {City: "Dallas", Admin1: "Texas", CountryCode: "US"},
	"dallas-fort worth":       {City: "Dallas", Admin1: "Texas", CountryCode: "US"},
	"twin cities":             {City: "Minneapolis", Admin1: "Minnesota", CountryCode: "US"},
	"bengaluru":               {City: "Bengaluru", CountryCode: "IN"},
	"bangalore":               {City: "Bengaluru", CountryCode: "IN"},
	"tel aviv":                {City: "Tel Aviv", CountryCode: "IL"},
	"tel aviv-yafo":           {City: "Tel Aviv", CountryCode: "IL"},
	"new delhi":               {City: "New Delhi", CountryCode: "IN"},
	"delhi ncr":               {City: "New Delhi", CountryCode: "IN"},
	"ncr":                     {City: "New Delhi", CountryCode: "IN"},
	"washington, d.c.":        {City: "Washington", Admin1: "District of Columbia", CountryCode: "US"},
	"district of columbia":    {City: "Washington", Admin1: "District of Columbia", CountryCode: "US"},
	"new york metro":          {City: "New York", Admin1: "New York", CountryCode: "US"},
	"greater new york":        {City: "New York", Admin1: "New York", CountryCode: "US"},
	"new york metropolitan":   {City: "New York", Admin1: "New York", CountryCode: "US"},
	"san francisco peninsula": {City: "San Francisco", Admin1: "California", CountryCode: "US"},
}

// geoCityStates are state names that, standing alone, mean the city.
// "Washington" alone is the capital far more often than the state.
var geoCityStates = map[string]bool{"new york": true, "washington": true}

// parseGeoTarget reduces a posting location to one city a geocoder can place.
// It refuses country-, state- and region-only locations ("United States",
// "Illinois", "Remote — EMEA"): a centroid would put the role hundreds of
// miles from anywhere it can be worked, and a name search for a state finds a
// same-named village instead ("Illinois" → Coahuila, MX).
func parseGeoTarget(location string) (geoTarget, bool) {
	targets := parseGeoTargets(location, 1)
	if len(targets) == 0 {
		return geoTarget{}, false
	}
	return targets[0], true
}

// parseGeoTargets returns up to limit cities a multi-location posting names,
// in order, so a first city the geocoder cannot place falls through to the next.
func parseGeoTargets(location string, limit int) []geoTarget {
	cleaned := geoBracketRe.ReplaceAllString(geoFlagRe.ReplaceAllString(location, ""), ";")
	var out []geoTarget
	for _, alt := range geoAlternativesRe.Split(cleaned, -1) {
		if t, ok := parseOneGeoTarget(alt); ok {
			out = append(out, t)
			if len(out) >= limit {
				break
			}
		}
	}
	return out
}

// cleanGeoSegment strips work-mode words around a place name and drops
// eligibility text ("US work authorization required") entirely.
func cleanGeoSegment(raw string) string {
	seg := strings.Trim(geoPostalRe.ReplaceAllString(strings.TrimSpace(raw), ""), " .,;:-–—")
	if geoNoiseRe.MatchString(seg) {
		return ""
	}
	for {
		next := strings.TrimSpace(geoTrailNoiseRe.ReplaceAllString(geoLeadNoiseRe.ReplaceAllString(seg, ""), ""))
		if next == seg {
			return seg
		}
		seg = next
	}
}

func parseOneGeoTarget(location string) (geoTarget, bool) {
	loc := geocodeQuery(location)
	if m := geoCodedPathRe.FindStringSubmatch(strings.TrimSpace(loc)); m != nil {
		loc = m[3] + ", " + m[2] + ", " + m[1]
	}
	var t geoTarget
	countries := 0
	explicitUS := false
	for _, raw := range geoSegmentRe.Split(loc, -1) {
		seg := cleanGeoSegment(raw)
		lower := strings.ToLower(seg)
		if seg == "" || geoWorkModeTokens[lower] || strings.HasPrefix(lower, "anywhere") {
			continue
		}
		if t.City == "" {
			if alias, ok := geoCityAliases[lower]; ok {
				t = mergeGeoTarget(alias, t)
				continue
			}
		}
		if cc, ok := geoCountryAliases[lower]; ok {
			if cc != t.CountryCode {
				countries++
			}
			// A named country outranks one implied by a city nickname or state.
			if cc != "US" && geoUSStateNames[strings.ToLower(t.Admin1)] != "" {
				t.Admin1, t.HasAlt, t.AltAdmin1, t.AltCountryCode = "", false, "", ""
			}
			t.CountryCode = cc
			if cc == "US" {
				explicitUS = true
				t.HasAlt, t.AltAdmin1, t.AltCountryCode = false, "", ""
			}
			continue
		}
		if len(seg) == 2 && seg == strings.ToUpper(seg) {
			if name := geoUSStates[seg]; name != "" {
				if geoAmbiguousStateCodes[seg] && !explicitUS &&
					(t.CountryCode == seg || geoCollisionCityCountries[strings.ToLower(t.City)] == seg) {
					t.Admin1, t.CountryCode, t.HasAlt, t.AltAdmin1, t.AltCountryCode = "", seg, false, "", ""
					continue
				}
				t.Admin1, t.CountryCode = name, "US"
				switch {
				case seg == "LA":
					t.HasAlt, t.AltAdmin1, t.AltCountryCode = true, "California", "US"
				case geoAmbiguousStateCodes[seg] && !explicitUS:
					t.HasAlt, t.AltAdmin1, t.AltCountryCode = true, "", seg
				}
				continue
			}
		}
		if name, ok := geoUSStateNames[lower]; ok && !(t.City == "" && geoCityStates[lower]) {
			t.Admin1, t.CountryCode = name, "US"
			continue
		}
		if t.City != "" {
			continue
		}
		city := strings.TrimSpace(geoAreaAffixRe.ReplaceAllString(seg, ""))
		if alias, ok := geoCityAliases[strings.ToLower(city)]; ok {
			t = mergeGeoTarget(alias, t)
			continue
		}
		if len([]rune(city)) < 2 || geoWorkModeTokens[strings.ToLower(city)] {
			continue
		}
		t.City = city
	}
	// A list of countries is a hiring footprint, not a place.
	if t.City == "" || countries > 1 {
		return geoTarget{}, false
	}
	return t, true
}

func mergeGeoTarget(alias, current geoTarget) geoTarget {
	if current.Admin1 != "" {
		alias.Admin1 = current.Admin1
	}
	if current.CountryCode != "" {
		alias.CountryCode = current.CountryCode
	}
	return alias
}

// geoCandidate is one geocoder hit.
type geoCandidate struct {
	Latitude    float64
	Longitude   float64
	FeatureCode string
	CountryCode string
	Admin1      string
}

// pickGeoCandidate keeps only populated places (cities, towns, districts) in
// the named country and state, in the geocoder's ranking order. A state or
// country hit is never a place, and a hint that no hit satisfies means no
// geocode — a wrong pin is worse than none.
func pickGeoCandidate(t geoTarget, candidates []geoCandidate) (geoCandidate, bool) {
	for _, c := range candidates {
		if !strings.HasPrefix(strings.ToUpper(c.FeatureCode), "PPL") {
			continue
		}
		if t.CountryCode != "" && !strings.EqualFold(c.CountryCode, t.CountryCode) {
			continue
		}
		if t.Admin1 != "" && !strings.EqualFold(strings.TrimSpace(c.Admin1), t.Admin1) {
			continue
		}
		return c, true
	}
	return geoCandidate{}, false
}
