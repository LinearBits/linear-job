package jobparse

import (
	"html"
	"regexp"
	"strings"
)

// PlaceMatch compares the locations of two postings for the same role.
type PlaceMatch int

const (
	// PlaceUnknown means a location is missing or too vague to tell them apart.
	PlaceUnknown PlaceMatch = iota
	PlaceSame
	PlaceDifferent
)

var (
	sameJobCompanyNoiseRe = regexp.MustCompile(`(?i)\s+(?:careers?|jobs|hiring|talent)\s*$`)
	sameJobTitleTailRe    = regexp.MustCompile(`\s*[-–—|·•@,]\s*[^-–—|·•@,]+$`)
	sameJobTailSplitRe    = regexp.MustCompile(`^\s*[-–—|·•@,]\s*`)
	sameJobCityStateRe    = regexp.MustCompile(`\s*[-–—|·•@]\s*[\p{L}][\p{L} .'’]*,\s*([A-Z]{2})\s*$`)
	sameJobStateRe        = regexp.MustCompile(`^\s*[A-Z]{2}\s*$`)
	sameJobTokenRe        = regexp.MustCompile(`[\p{L}\p{N}+#]+`)
	sameJobPlaceSplitRe   = regexp.MustCompile(`\s*(?:[;|/•·]|\bor\b)\s*`)
	sameJobPlaceNoiseRe   = regexp.MustCompile(`(?i)\b(?:fully|remote|hybrid|on-?site|in[- ]office|work from home|wfh|anywhere|greater|metropolitan|metro|bay area|area)\b`)
	sameJobPlaceVagueRe   = regexp.MustCompile(`(?i)^\W*(?:(?:multiple|various|several|many|all|\d+)\s+(?:locations?|offices?|cities|sites?)|flexible|worldwide|global|\+?\s*\d+\s+more)\W*$`)
	sameJobStreetRe       = regexp.MustCompile(`^\s*\d+[^,]*,\s*`)
)

var sameJobCityAliases = map[string]string{
	"nyc": "newyork", "newyorkcity": "newyork", "sf": "sanfrancisco", "bangalore": "bengaluru",
	"münchen": "munich", "köln": "cologne", "wien": "vienna", "dc": "washington", "washingtondc": "washington",
}

var sameJobCompanyPlaceholders = map[string]bool{
	"confidential": true, "confidentialcompany": true, "companyconfidential": true,
	"hiringcompany": true, "unknown": true, "unknowncompany": true, "employer": true,
	"company": true, "private": true, "stealth": true, "stealthstartup": true, "stealthmode": true,
}

var sameJobTitleTokens = map[string]string{
	"sr": "senior", "snr": "senior", "jr": "junior", "jnr": "junior",
	"eng": "engineer", "engr": "engineer", "dev": "developer", "mgr": "manager",
	"i": "1", "ii": "2", "iii": "3", "iv": "4",
}

// SameJobKey identifies a role by employer and title so one job found on two
// websites compares equal. It is "" when either is missing or a placeholder.
func SameJobKey(company, title, location string) string {
	companyKey := sameJobCompanyKey(company)
	if companyKey == "" || sameJobCompanyPlaceholders[companyKey] {
		return ""
	}
	titleKey := sameJobTitleKey(title, companyKey, location)
	if titleKey == "" {
		return ""
	}
	return companyKey + "|" + titleKey
}

func sameJobCompanyKey(company string) string {
	name := html.UnescapeString(company)
	name = CompanyNormalizedKey(sameJobCompanyNoiseRe.ReplaceAllString(name, ""))
	name = strings.ReplaceAll(strings.TrimPrefix(name, "the "), "&", " and ")
	return joinTokens(name)
}

func sameJobTitleKey(title, companyKey, location string) string {
	cleaned := fpParenOrBracket.ReplaceAllStringFunc(CleanJobTitle(title), func(match string) string {
		if inner := match[1 : len(match)-1]; !sameJobTitleNoise(inner, companyKey, location) {
			return " " + inner + " "
		}
		return " "
	})
	if match := sameJobCityStateRe.FindStringSubmatch(cleaned); match != nil && len(match[0]) < len(cleaned) && IsUSStateCode(match[1]) {
		cleaned = strings.TrimSuffix(cleaned, match[0])
	}
	for {
		tail := sameJobTitleTailRe.FindString(cleaned)
		if tail == "" || len(tail) == len(cleaned) || !sameJobTitleNoise(sameJobTailSplitRe.ReplaceAllString(tail, ""), companyKey, location) {
			break
		}
		cleaned = strings.TrimSuffix(cleaned, tail)
	}
	tokens := sameJobTokenRe.FindAllString(strings.ToLower(strings.ReplaceAll(cleaned, "&", " and ")), -1)
	for i, token := range tokens {
		if canonical, ok := sameJobTitleTokens[token]; ok {
			tokens[i] = canonical
		}
	}
	return strings.Join(tokens, " ")
}

// sameJobTitleNoise reports title text that names the place, the employer or
// the work arrangement instead of the role.
func sameJobTitleNoise(part, companyKey, location string) bool {
	if fpNoiseContentRe.MatchString(part) || sameJobCompanyKey(part) == companyKey {
		return true
	}
	if sameJobStateRe.MatchString(part) && IsUSStateCode(part) {
		return true
	}
	key := joinTokens(strings.ToLower(part))
	for _, place := range splitPlaces(location) {
		if key != "" && key == place.city {
			return true
		}
	}
	return false
}

type jobPlace struct {
	city, country, words string
	remote               bool
}

func splitPlaces(location string) []jobPlace {
	places := make([]jobPlace, 0, 2)
	for _, part := range sameJobPlaceSplitRe.Split(strings.TrimSpace(html.UnescapeString(location)), -1) {
		if strings.TrimSpace(part) == "" || sameJobPlaceVagueRe.MatchString(part) {
			continue
		}
		part = sameJobStreetRe.ReplaceAllString(part, "")
		place := jobPlace{remote: InferRemote(part) || strings.Contains(strings.ToLower(part), "work from home"), country: strings.ToLower(ResolveCountry(part))}
		place.words = " " + strings.Join(sameJobTokenRe.FindAllString(strings.ToLower(part), -1), " ") + " "
		bare := strings.Trim(sameJobPlaceNoiseRe.ReplaceAllString(part, " "), " -–—,()")
		city := strings.TrimSpace(primaryLocCity(bare))
		// "California, United States" and "Germany" name a region, not a city.
		if city != "" && !strings.EqualFold(ResolveCountry(city), city) && !countryAlias(city) {
			place.city = joinTokens(city)
			if alias, ok := sameJobCityAliases[place.city]; ok {
				place.city = alias
			}
		}
		if place.city == "" && place.country == "" && !place.remote {
			continue
		}
		places = append(places, place)
	}
	return places
}

func countryAlias(value string) bool {
	switch joinTokens(strings.ToLower(value)) {
	case "us", "usa", "uk", "eu", "emea", "unitedstates", "unitedstatesofamerica", "unitedkingdom", "canada", "germany":
		return true
	}
	return false
}

// CompareJobPlaces tells whether two postings for one role are in one place.
// Any shared location is enough: boards often list only one of several.
func CompareJobPlaces(a, b string) PlaceMatch {
	left, right := splitPlaces(a), splitPlaces(b)
	if len(left) == 0 || len(right) == 0 {
		return PlaceUnknown
	}
	result := PlaceDifferent
	for _, x := range left {
		for _, y := range right {
			switch comparePlace(x, y) {
			case PlaceSame:
				return PlaceSame
			case PlaceUnknown:
				result = PlaceUnknown
			}
		}
	}
	return result
}

func comparePlace(x, y jobPlace) PlaceMatch {
	if x.country != "" && y.country != "" && x.country != y.country {
		return PlaceDifferent
	}
	switch {
	case x.city != "" && x.city == y.city:
		return PlaceSame
	case x.city != "" && y.city != "":
		return PlaceDifferent
	case x.city != "" && strings.Contains(strings.ReplaceAll(y.words, " ", ""), x.city),
		y.city != "" && strings.Contains(strings.ReplaceAll(x.words, " ", ""), y.city):
		return PlaceSame
	case x.remote && y.remote:
		return PlaceSame
	case x.city == "" && y.city == "" && x.remote == y.remote:
		return PlaceSame
	}
	return PlaceUnknown
}

func joinTokens(value string) string {
	return strings.Join(sameJobTokenRe.FindAllString(strings.ToLower(value), -1), "")
}
