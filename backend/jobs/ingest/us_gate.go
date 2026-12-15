package ingest

import (
	"regexp"
	"strings"
)

const unitedStatesCountry = "United States"

var (
	usMentionRe = regexp.MustCompile(`(?i)(?:\b(?:united states(?: of america)?|u\.?s\.?a\.?|america)\b|\bus\b|\bu\.s\.)`)
	// usCityRe names US metros a posting may give without a state.
	usCityRe = regexp.MustCompile(`(?i)\b(?:new york city|san francisco|bay area|sf bay|silicon valley|los angeles|seattle|boston|austin|chicago|denver|washington,? d\.?c\.?|atlanta|miami|dallas|houston|san diego|san jose|palo alto|mountain view|menlo park|sunnyvale|redmond|pittsburgh|philadelphia|salt lake city|raleigh|nashville|phoenix|minneapolis|detroit|brooklyn|manhattan)\b`)
	// usCityShortRe is a whole segment that is a metro's short name.
	usCityShortRe   = regexp.MustCompile(`^(?:NYC|SF|LA|DC|SF Bay|NY|SFBA)$`)
	locationSplitRe = regexp.MustCompile(`[,;/|()]+`)
	// "City, ST" / "City ST" USPS patterns; collisions with CA/IN/DE/etc. are
	// resolved by requiring a preceding city-like token (same idea as geo.ts).
	usStateTrailingRe = regexp.MustCompile(`\b([A-Za-z .'-]+),\s*([A-Z]{2})\b`)
	ukCountryCodeRe   = regexp.MustCompile(`(?i)\b(?:uk|u\.k\.|gb)\b`)
	caCountryCodeRe   = regexp.MustCompile(`(?i)\bca\b`)
)

var usStateCodes = map[string]bool{
	"AL": true, "AK": true, "AZ": true, "AR": true, "CA": true, "CO": true,
	"CT": true, "DE": true, "FL": true, "GA": true, "HI": true, "ID": true,
	"IL": true, "IN": true, "IA": true, "KS": true, "KY": true, "LA": true,
	"ME": true, "MD": true, "MA": true, "MI": true, "MN": true, "MS": true,
	"MO": true, "MT": true, "NE": true, "NV": true, "NH": true, "NJ": true,
	"NM": true, "NY": true, "NC": true, "ND": true, "OH": true, "OK": true,
	"OR": true, "PA": true, "RI": true, "SC": true, "SD": true, "TN": true,
	"TX": true, "UT": true, "VT": true, "VA": true, "WA": true, "WV": true,
	"WI": true, "WY": true, "DC": true,
}

var usStateISOCollisions = map[string]bool{
	"CA": true, "IN": true, "DE": true, "IL": true, "AR": true, "CO": true, "ID": true,
}

// usaEligible reports whether a posting belongs in the United States inventory.
// Onsite/hybrid roles must resolve to the United States. Remote roles need an
// explicit US signal in location or tags (worldwide-only remote is dropped).
func usaEligible(location string, remote bool, tags []string) bool {
	loc := expandLocationCountryCodes(strings.TrimSpace(location))
	var blobBuilder strings.Builder
	blobBuilder.WriteString(strings.ToLower(loc))
	for _, tag := range tags {
		blobBuilder.WriteByte(' ')
		blobBuilder.WriteString(strings.ToLower(strings.TrimSpace(tag)))
	}
	blob := blobBuilder.String()

	hasUS := mentionsUSA(blob) || hasUSCityState(loc) || namesUSCity(loc)
	if remote || remoteLocationToken(loc) {
		return hasUS
	}
	if hasUS {
		return true
	}
	return resolveSimpleCountry(loc) == unitedStatesCountry
}

// ensureUSALocation rewrites a US-eligible location the SQL job_country
// trigger could not resolve ("Remote", "SF", "NYC (Hybrid)") so it stores
// country = 'United States'.
func ensureUSALocation(location string, remote bool) string {
	loc := strings.TrimSpace(expandLocationCountryCodes(location))
	if mentionsUSA(strings.ToLower(loc)) || hasUSCityState(loc) {
		return loc
	}
	if loc == "" || remoteLocationToken(loc) {
		return "Remote, United States"
	}
	return loc + ", United States"
}

// namesUSCity reports whether a location names a US metro without a state:
// "San Francisco", "NYC", "SF; ONSITE".
func namesUSCity(location string) bool {
	if usCityRe.MatchString(location) {
		return true
	}
	for _, segment := range locationSplitRe.Split(location, -1) {
		if usCityShortRe.MatchString(strings.TrimSpace(segment)) {
			return true
		}
	}
	return false
}

func mentionsUSA(blob string) bool {
	return usMentionRe.MatchString(blob)
}

func remoteLocationToken(location string) bool {
	trimmed := strings.TrimSpace(location)
	return trimmed == "" || strings.EqualFold(trimmed, "remote") ||
		strings.EqualFold(trimmed, "worldwide") || strings.EqualFold(trimmed, "anywhere")
}

func hasUSCityState(location string) bool {
	matches := usStateTrailingRe.FindAllStringSubmatch(location, -1)
	for _, m := range matches {
		if len(m) < 3 {
			continue
		}
		code := strings.ToUpper(m[2])
		if !usStateCodes[code] {
			continue
		}
		city := strings.TrimSpace(m[1])
		if city == "" {
			continue
		}
		// Bare collision codes without a city-like prior token are treated as
		// ISO countries elsewhere; here a preceding token means USATS "City, ST".
		if usStateISOCollisions[code] && len(city) < 2 {
			continue
		}
		lowerCity := strings.ToLower(city)
		if geoCollisionCityCountries[lowerCity] != "" {
			continue
		}
		if strings.Contains(lowerCity, "toronto") || strings.Contains(lowerCity, "vancouver") ||
			strings.Contains(lowerCity, "montreal") || strings.Contains(lowerCity, "calgary") ||
			strings.Contains(lowerCity, "ottawa") || strings.Contains(lowerCity, "munich") ||
			strings.Contains(lowerCity, "berlin") || strings.Contains(lowerCity, "frankfurt") ||
			strings.Contains(lowerCity, "garching") || strings.Contains(lowerCity, "bangalore") ||
			strings.Contains(lowerCity, "bengaluru") || strings.Contains(lowerCity, "hyderabad") ||
			strings.Contains(lowerCity, "mumbai") || strings.Contains(lowerCity, "delhi") ||
			strings.Contains(lowerCity, "tel aviv") || strings.Contains(lowerCity, "jerusalem") ||
			strings.Contains(lowerCity, "haifa") || strings.Contains(lowerCity, "herzliya") ||
			strings.Contains(lowerCity, "hamburg") || strings.Contains(lowerCity, "pune") ||
			strings.Contains(lowerCity, "chennai") || strings.Contains(lowerCity, "bogota") ||
			strings.Contains(lowerCity, "bogotá") || strings.Contains(lowerCity, "jakarta") ||
			strings.Contains(lowerCity, "buenos aires") {
			continue
		}
		return true
	}
	return false
}

// resolveSimpleCountry is a lightweight mirror of packages/shared jobCountry for
// the USA gate — enough to accept US roles and reject clear foreign locations.
func resolveSimpleCountry(location string) string {
	raw := strings.TrimSpace(location)
	if raw == "" {
		return ""
	}
	expanded := expandLocationCountryCodes(raw)
	lower := strings.ToLower(expanded)
	switch {
	case mentionsUSA(lower):
		return unitedStatesCountry
	case hasUSCityState(expanded), namesUSCity(expanded):
		return unitedStatesCountry
	case strings.Contains(lower, "united kingdom"), strings.Contains(lower, "england"),
		strings.Contains(lower, "scotland"), strings.Contains(lower, "wales"),
		ukCountryCodeRe.MatchString(lower):
		return "United Kingdom"
	case strings.Contains(lower, "canada"), caCountryCodeRe.MatchString(lower) &&
		(strings.Contains(lower, "toronto") || strings.Contains(lower, "vancouver") ||
			strings.Contains(lower, "montreal") || strings.Contains(lower, "calgary") ||
			strings.Contains(lower, "ottawa")):
		return "Canada"
	case strings.Contains(lower, "germany"), strings.Contains(lower, "deutschland"),
		strings.Contains(lower, "berlin"), strings.Contains(lower, "munich"),
		strings.Contains(lower, "münchen"):
		return "Germany"
	case strings.Contains(lower, "india"), strings.Contains(lower, "bangalore"),
		strings.Contains(lower, "bengaluru"), strings.Contains(lower, "hyderabad"),
		strings.Contains(lower, "mumbai"):
		return "India"
	case strings.Contains(lower, "singapore"):
		return "Singapore"
	case strings.Contains(lower, "ireland"), strings.Contains(lower, "dublin"):
		return "Ireland"
	case strings.Contains(lower, "netherlands"), strings.Contains(lower, "amsterdam"):
		return "Netherlands"
	case strings.Contains(lower, "france"), strings.Contains(lower, "paris"):
		return "France"
	case strings.Contains(lower, "australia"), strings.Contains(lower, "sydney"),
		strings.Contains(lower, "melbourne"):
		return "Australia"
	case strings.Contains(lower, "spain"), strings.Contains(lower, "españa"),
		strings.Contains(lower, "madrid"), strings.Contains(lower, "barcelona"):
		return "Spain"
	case strings.Contains(lower, "poland"), strings.Contains(lower, "polska"),
		strings.Contains(lower, "warsaw"), strings.Contains(lower, "krakow"), strings.Contains(lower, "kraków"):
		return "Poland"
	case strings.Contains(lower, "brazil"), strings.Contains(lower, "brasil"),
		strings.Contains(lower, "são paulo"), strings.Contains(lower, "sao paulo"):
		return "Brazil"
	case strings.Contains(lower, "mexico"), strings.Contains(lower, "méxico"),
		strings.Contains(lower, "mexico city"):
		return "Mexico"
	case strings.Contains(lower, "israel"), strings.Contains(lower, "tel aviv"),
		strings.Contains(lower, "jerusalem"):
		return "Israel"
	case strings.Contains(lower, "japan"), strings.Contains(lower, "tokyo"):
		return "Japan"
	case strings.Contains(lower, "sweden"), strings.Contains(lower, "stockholm"):
		return "Sweden"
	case strings.Contains(lower, "switzerland"), strings.Contains(lower, "zurich"), strings.Contains(lower, "zürich"), strings.Contains(lower, "geneva"):
		return "Switzerland"
	case strings.Contains(lower, "new zealand"), strings.Contains(lower, "auckland"), strings.Contains(lower, "wellington"):
		return "New Zealand"
	case strings.Contains(lower, "portugal"), strings.Contains(lower, "lisbon"), strings.Contains(lower, "porto"):
		return "Portugal"
	case strings.Contains(lower, "italy"), strings.Contains(lower, "italia"), strings.Contains(lower, "milan"), strings.Contains(lower, "rome"):
		return "Italy"
	case strings.Contains(lower, "denmark"), strings.Contains(lower, "copenhagen"):
		return "Denmark"
	case strings.Contains(lower, "norway"), strings.Contains(lower, "oslo"):
		return "Norway"
	case strings.Contains(lower, "finland"), strings.Contains(lower, "helsinki"):
		return "Finland"
	case strings.Contains(lower, "austria"), strings.Contains(lower, "vienna"):
		return "Austria"
	case strings.Contains(lower, "belgium"), strings.Contains(lower, "brussels"):
		return "Belgium"
	case strings.Contains(lower, "united arab emirates"), strings.Contains(lower, "uae"), strings.Contains(lower, "dubai"):
		return "United Arab Emirates"
	case strings.Contains(lower, "south korea"), strings.Contains(lower, "seoul"):
		return "South Korea"
	case strings.Contains(lower, "taiwan"), strings.Contains(lower, "taipei"):
		return "Taiwan"
	}
	return ""
}

// ResolveCountry resolves a canonical country name (e.g. "United States",
// "United Kingdom", "Germany") from a free-text job location string.
func ResolveCountry(location string) string {
	return resolveSimpleCountry(location)
}

// filterUSAJobs keeps only United States-eligible raw jobs and normalizes their
// locations so stored country resolves to United States for US remotes.
func filterUSAJobs(jobs []RawJob) []RawJob {
	if len(jobs) == 0 {
		return jobs
	}
	out := make([]RawJob, 0, len(jobs))
	for _, job := range jobs {
		if !usaEligible(job.Location, job.Remote, job.Tags) {
			continue
		}
		job.Location = ensureUSALocation(job.Location, job.Remote)
		out = append(out, job)
	}
	return out
}
