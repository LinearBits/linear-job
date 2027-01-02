package jobparse

import (
	"regexp"
	"strings"
)

const unitedStatesCountry = "United States"

var (
	usMentionRe       = regexp.MustCompile(`(?i)(?:\b(?:united states(?: of america)?|u\.?s\.?a\.?)\b|\bus\b|\bu\.s\.)`)
	nonUSAmericaRe    = regexp.MustCompile(`(?i)\b(?:latin|south|north|central)\s+america\b`)
	americaWordRe     = regexp.MustCompile(`(?i)\bamerica\b`)
	usCityRe          = regexp.MustCompile(`(?i)\b(?:new york city|san francisco|bay area|sf bay|silicon valley|los angeles|seattle|boston|austin|chicago|denver|washington,? d\.?c\.?|atlanta|miami|dallas|houston|san diego|san jose|palo alto|mountain view|menlo park|sunnyvale|redmond|pittsburgh|philadelphia|salt lake city|raleigh|nashville|phoenix|minneapolis|detroit|brooklyn|manhattan)\b`)
	usCityShortRe     = regexp.MustCompile(`^(?:NYC|SF|LA|DC|SF Bay|NY|SFBA)$`)
	locationSplitRe   = regexp.MustCompile(`[,;/|()]+`)
	usStateTrailingRe = regexp.MustCompile(`\b([A-Za-z .'-]+),\s*([A-Z]{2})\b`)
	ukCountryCodeRe   = regexp.MustCompile(`(?i)\b(?:uk|u\.k\.|gb)\b`)
	caCountryCodeRe   = regexp.MustCompile(`(?i)\bca\b`)
)

// IsUSStateCode reports whether code is a two-letter US state or DC postal code.
func IsUSStateCode(code string) bool { return usStateCodes[strings.ToUpper(strings.TrimSpace(code))] }

// IsCanadaProvinceCode reports whether code is a two-letter Canadian province or territory code.
func IsCanadaProvinceCode(code string) bool {
	return canadaProvinceCodes[strings.ToUpper(strings.TrimSpace(code))]
}

var canadaProvinceCodes = map[string]bool{
	"AB": true, "BC": true, "MB": true, "NB": true, "NL": true, "NS": true, "NT": true, "NU": true,
	"ON": true, "PE": true, "QC": true, "SK": true, "YT": true,
}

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

var locationISOCountryNames = map[string]string{
	"US": "United States", "USA": "United States", "UK": "United Kingdom",
	"GB": "United Kingdom", "FR": "France", "ES": "Spain", "NL": "Netherlands",
	"IE": "Ireland", "AU": "Australia", "NZ": "New Zealand", "SG": "Singapore",
	"JP": "Japan", "CN": "China", "BR": "Brazil", "MX": "Mexico", "PL": "Poland",
	"PT": "Portugal", "IT": "Italy", "SE": "Sweden", "NO": "Norway", "DK": "Denmark",
	"FI": "Finland", "CH": "Switzerland", "AT": "Austria", "BE": "Belgium",
	"AE": "United Arab Emirates", "IL": "Israel", "ZA": "South Africa",
}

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

var geoCountryAliases = func() map[string]string {
	m := map[string]string{
		"united states": "US", "united states of america": "US", "usa": "US", "u.s.": "US",
		"u.s.a.": "US", "u.s": "US", "u.s.a": "US", "us": "US", "america": "US",
		"dominican republic": "DO", "puerto rico": "PR", "new zealand": "NZ",
		"united kingdom": "GB", "uk": "GB", "u.k.": "GB", "u.k": "GB", "great britain": "GB", "britain": "GB",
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

// CountryNameForCode returns the stored country name for an ISO alpha-2 code.
func CountryNameForCode(code string) string {
	code = strings.ToUpper(strings.TrimSpace(code))
	if name, ok := locationISOCountryNames[code]; ok {
		return name
	}
	return countryCodeNames[code]
}

// CountryCodeFor returns the ISO alpha-2 code for a country name or alias.
func CountryCodeFor(name string) string {
	key := strings.ToLower(strings.TrimSuffix(strings.Join(strings.Fields(name), " "), "."))
	return geoCountryAliases[key]
}

func expandLocationCountryCodes(location string) string {
	parts := strings.Split(location, ",")
	if len(parts) == 0 {
		return location
	}
	changed := false
	for i, part := range parts {
		code := strings.ToUpper(strings.TrimSpace(part))
		if usStateCodes[code] {
			continue
		}
		if name, ok := locationISOCountryNames[code]; ok {
			parts[i] = name
			changed = true
		}
	}
	if !changed {
		return location
	}
	trimmed := make([]string, 0, len(parts))
	for _, part := range parts {
		if p := strings.TrimSpace(part); p != "" {
			trimmed = append(trimmed, p)
		}
	}
	return strings.Join(trimmed, ", ")
}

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
		if city == "" || (usStateISOCollisions[code] && len(city) < 2) {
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

func mentionsUS(lower string) bool {
	if usMentionRe.MatchString(lower) {
		return true
	}
	return americaWordRe.MatchString(lower) && !nonUSAmericaRe.MatchString(lower)
}

func resolveCollisionCityCountry(location string) string {
	matches := usStateTrailingRe.FindAllStringSubmatch(location, -1)
	for _, m := range matches {
		if len(m) < 3 {
			continue
		}
		city := strings.ToLower(strings.TrimSpace(m[1]))
		code := strings.ToUpper(m[2])
		if want, ok := geoCollisionCityCountries[city]; ok && want == code {
			return CountryNameForCode(want)
		}
	}
	return ""
}

// ResolveCountry resolves a canonical country name from a free-text location string.
func ResolveCountry(location string) string {
	raw := strings.TrimSpace(location)
	if raw == "" {
		return ""
	}
	expanded := expandLocationCountryCodes(raw)
	lower := strings.ToLower(expanded)
	if country := resolveCollisionCityCountry(expanded); country != "" {
		return country
	}
	switch {
	case mentionsUS(lower), hasUSCityState(expanded), namesUSCity(expanded):
		return unitedStatesCountry
	case strings.Contains(lower, "australia"), strings.Contains(lower, "sydney"),
		strings.Contains(lower, "melbourne"):
		return "Australia"
	case strings.Contains(lower, "united kingdom"), strings.Contains(lower, "england"),
		strings.Contains(lower, "scotland"),
		(strings.Contains(lower, "wales") && !strings.Contains(lower, "new south wales")),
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
