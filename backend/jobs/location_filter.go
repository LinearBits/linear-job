package jobs

import (
	"strings"
	"unicode"

	"github.com/LinearBits/linear-job/jobs/ingest"
)

// usStates maps a lower-case US state (or DC) name to its postal code.
var usStates = map[string]string{
	"alabama": "AL", "alaska": "AK", "arizona": "AZ", "arkansas": "AR", "california": "CA",
	"colorado": "CO", "connecticut": "CT", "delaware": "DE", "district of columbia": "DC",
	"florida": "FL", "georgia": "GA", "hawaii": "HI", "idaho": "ID", "illinois": "IL",
	"indiana": "IN", "iowa": "IA", "kansas": "KS", "kentucky": "KY", "louisiana": "LA",
	"maine": "ME", "maryland": "MD", "massachusetts": "MA", "michigan": "MI", "minnesota": "MN",
	"mississippi": "MS", "missouri": "MO", "montana": "MT", "nebraska": "NE", "nevada": "NV",
	"new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY",
	"north carolina": "NC", "north dakota": "ND", "ohio": "OH", "oklahoma": "OK", "oregon": "OR",
	"pennsylvania": "PA", "rhode island": "RI", "south carolina": "SC", "south dakota": "SD",
	"tennessee": "TN", "texas": "TX", "utah": "UT", "vermont": "VT", "virginia": "VA",
	"washington": "WA", "west virginia": "WV", "wisconsin": "WI", "wyoming": "WY",
	"puerto rico": "PR",
}

var usStateNameByCode = func() map[string]string {
	out := make(map[string]string, len(usStates))
	for name, code := range usStates {
		out[code] = name
	}
	return out
}()

// regionCodes maps lower-case Canadian province and Australian state names to
// the abbreviations boards write ("Toronto, ON"). An empty code means the
// abbreviation collides with a US state (Western Australia's WA).
var regionCodes = map[string]struct{ code, country string }{
	"alberta": {"AB", "Canada"}, "british columbia": {"BC", "Canada"}, "manitoba": {"MB", "Canada"},
	"new brunswick": {"NB", "Canada"}, "newfoundland and labrador": {"NL", "Canada"},
	"nova scotia": {"NS", "Canada"}, "ontario": {"ON", "Canada"}, "prince edward island": {"PE", "Canada"},
	"quebec": {"QC", "Canada"}, "québec": {"QC", "Canada"}, "saskatchewan": {"SK", "Canada"},
	"northwest territories": {"NT", "Canada"}, "nunavut": {"NU", "Canada"}, "yukon": {"YT", "Canada"},
	"new south wales": {"NSW", "Australia"}, "victoria": {"VIC", "Australia"},
	"queensland": {"QLD", "Australia"}, "south australia": {"SA", "Australia"},
	"tasmania": {"TAS", "Australia"}, "australian capital territory": {"ACT", "Australia"},
	"northern territory": {"NT", "Australia"}, "western australia": {"", "Australia"},
}

// regionByCode resolves a typed province code ("Toronto, ON") back to its
// region. NT is left out: Canada and Australia both use it.
var regionByCode = func() map[string]string {
	out := map[string]string{}
	for name, r := range regionCodes {
		if r.code != "" && r.code != "NT" && name != "québec" {
			out[r.code] = name
		}
	}
	return out
}()

func resolveRegion(raw string) (name, code, country string, ok bool) {
	key := strings.ToLower(strings.TrimSpace(raw))
	if r, found := regionCodes[key]; found {
		return raw, r.code, r.country, true
	}
	if n, found := regionByCode[strings.ToUpper(key)]; found {
		r := regionCodes[n]
		return n, r.code, r.country, true
	}
	return "", "", "", false
}

// countryTerms holds the regex fragments that name a country in free-text
// board locations. Long terms are safe anywhere in the string; short codes
// ("us", "de", "it") only count as a whole comma segment, because as loose
// words they collide with ordinary text and US state codes.
type countryTerms struct{ long, short []string }

var countryAliasTerms = map[string]countryTerms{
	"United States":        {long: []string{`united states(?: of america)?`, `usa`, `u\.s(?:\.a)?`}, short: []string{`us`}},
	"United Kingdom":       {long: []string{`united kingdom`, `great britain`, `britain`, `england`, `scotland`, `wales`, `northern ireland`, `uk`, `u\.k`}, short: []string{`gb`}},
	"Germany":              {long: []string{`germany`, `deutschland`}, short: []string{`de`}},
	"Canada":               {long: []string{`canada`}, short: []string{`ca`}},
	"Netherlands":          {long: []string{`(?:the )?netherlands`, `holland`}, short: []string{`nl`}},
	"Spain":                {long: []string{`spain`, `españa`, `espana`}, short: []string{`es`}},
	"Brazil":               {long: []string{`brazil`, `brasil`}, short: []string{`br`}},
	"Mexico":               {long: []string{`mexico`, `méxico`}, short: []string{`mx`}},
	"Poland":               {long: []string{`poland`, `polska`}, short: []string{`pl`}},
	"Italy":                {long: []string{`italy`, `italia`}, short: []string{`it`}},
	"France":               {long: []string{`france`}, short: []string{`fr`}},
	"Ireland":              {long: []string{`ireland`}, short: []string{`ie`}},
	"India":                {long: []string{`india`}},
	"United Arab Emirates": {long: []string{`united arab emirates`, `uae`}, short: []string{`ae`}},
	"South Korea":          {long: []string{`south korea`, `korea`, `republic of korea`}, short: []string{`kr`}},
	"Czechia":              {long: []string{`czech republic`, `czechia`}, short: []string{`cz`}},
}

// singleTokenCountryAliases matches single-segment location inputs that name a
// whole country (without colliding with two-letter US state codes like CA/DE).
var singleTokenCountryAliases = map[string]string{
	"united states":            "United States",
	"united states of america": "United States",
	"usa":                      "United States",
	"u.s":                      "United States",
	"u.s.a":                    "United States",
	"us":                       "United States",
	"america":                  "United States",
	"united kingdom":           "United Kingdom",
	"uk":                       "United Kingdom",
	"u.k":                      "United Kingdom",
	"gb":                       "United Kingdom",
	"great britain":            "United Kingdom",
	"britain":                  "United Kingdom",
	"england":                  "United Kingdom",
	"scotland":                 "United Kingdom",
	"wales":                    "United Kingdom",
	"germany":                  "Germany",
	"deutschland":              "Germany",
	"canada":                   "Canada",
	"france":                   "France",
	"spain":                    "Spain",
	"netherlands":              "Netherlands",
	"the netherlands":          "Netherlands",
	"holland":                  "Netherlands",
	"ireland":                  "Ireland",
	"india":                    "India",
	"australia":                "Australia",
	"new zealand":              "New Zealand",
	"singapore":                "Singapore",
	"japan":                    "Japan",
	"brazil":                   "Brazil",
	"mexico":                   "Mexico",
	"poland":                   "Poland",
	"portugal":                 "Portugal",
	"italy":                    "Italy",
	"sweden":                   "Sweden",
	"norway":                   "Norway",
	"denmark":                  "Denmark",
	"finland":                  "Finland",
	"switzerland":              "Switzerland",
	"austria":                  "Austria",
	"belgium":                  "Belgium",
	"israel":                   "Israel",
	"uae":                      "United Arab Emirates",
	"united arab emirates":     "United Arab Emirates",
	"south korea":              "South Korea",
	"korea":                    "South Korea",
	"taiwan":                   "Taiwan",
	"czechia":                  "Czechia",
	"czech republic":           "Czechia",
}

// cityAliasGroups lists names boards use interchangeably for one city, so a
// pick of either spelling finds both ("Bengaluru" ↔ "Bangalore").
var cityAliasGroups = [][]string{
	{"new york", "new york city", "nyc"},
	{"san francisco", "sf"},
	{"bengaluru", "bangalore"},
	{"mumbai", "bombay"},
	{"chennai", "madras"},
	{"kolkata", "calcutta"},
	{"gurugram", "gurgaon"},
	{"new delhi", "delhi"},
	{"munich", "münchen", "muenchen"},
	{"cologne", "köln", "koeln"},
	{"nuremberg", "nürnberg", "nuernberg"},
	{"dusseldorf", "duesseldorf"},
	{"zurich", "zuerich"},
	{"geneva", "genève", "genf"},
	{"vienna", "wien"},
	{"prague", "praha"},
	{"warsaw", "warszawa"},
	{"krakow", "cracow"},
	{"lisbon", "lisboa"},
	{"milan", "milano"},
	{"rome", "roma"},
	{"turin", "torino"},
	{"naples", "napoli"},
	{"copenhagen", "københavn", "kobenhavn"},
	{"gothenburg", "göteborg", "goteborg"},
	{"the hague", "den haag"},
	{"mexico city", "ciudad de méxico", "cdmx"},
	{"ho chi minh city", "saigon", "hcmc"},
	{"tel aviv", "tel aviv-yafo"},
}

var cityAliasIndex = func() map[string][]string {
	out := map[string][]string{}
	for _, group := range cityAliasGroups {
		for _, name := range group {
			out[foldAccents(name)] = group
		}
	}
	return out
}()

// accentClasses widens a base letter to its accented forms, so "Zurich"
// matches "Zürich" and "Montréal" matches "Montreal".
var accentClasses = map[rune]string{
	'a': "[aáàâäãåā]", 'e': "[eéèêëē]", 'i': "[iíìîïī]", 'o': "[oóòôöõøō]",
	'u': "[uúùûüū]", 'c': "[cç]", 'n': "[nñ]",
}

var accentBase = func() map[rune]rune {
	out := map[rune]rune{}
	for base, class := range accentClasses {
		for _, r := range strings.Trim(class, "[]") {
			if r != base {
				out[r] = base
			}
		}
	}
	return out
}()

func foldAccents(s string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(s) {
		if base, ok := accentBase[r]; ok {
			r = base
		}
		b.WriteRune(r)
	}
	return b.String()
}

// placeTokenAliases makes common abbreviations interchangeable inside a place
// name ("St. Louis" ↔ "Saint Louis", "Ft. Worth" ↔ "Fort Worth").
var placeTokenAliases = map[string]string{
	"st": `(?:st\.?|saint)`, "st.": `(?:st\.?|saint)`, "saint": `(?:st\.?|saint)`,
	"ste": `(?:ste\.?|sainte)`, "ste.": `(?:ste\.?|sainte)`, "sainte": `(?:ste\.?|sainte)`,
	"ft": `(?:fort|ft\.?)`, "ft.": `(?:fort|ft\.?)`, "fort": `(?:fort|ft\.?)`,
	"mt": `(?:mount|mt\.?)`, "mt.": `(?:mount|mt\.?)`, "mount": `(?:mount|mt\.?)`,
}

// placeTerm turns one place name into a regex body: spaces and hyphens are
// interchangeable, vowels match their accented forms, dots and apostrophes
// are optional, and everything else is literal.
func placeTerm(name string) string {
	tokens := strings.FieldsFunc(strings.ToLower(name), func(r rune) bool {
		return unicode.IsSpace(r) || r == '-' || r == '–'
	})
	parts := make([]string, 0, len(tokens))
	for _, token := range tokens {
		if alias, ok := placeTokenAliases[token]; ok {
			parts = append(parts, alias)
			continue
		}
		var b strings.Builder
		for _, r := range token {
			if base, ok := accentBase[r]; ok {
				r = base
			}
			switch {
			case accentClasses[r] != "":
				b.WriteString(accentClasses[r])
			case unicode.IsLetter(r) || unicode.IsDigit(r):
				b.WriteRune(r)
			case r == '.':
				b.WriteString(`\.?`)
			case r == '\'' || r == '’':
				b.WriteString(`['’]?`)
			default:
				b.WriteByte('\\')
				b.WriteRune(r)
			}
		}
		parts = append(parts, b.String())
	}
	return strings.Join(parts, `[\s-]+`)
}

// placeAlternatives is the alternation of every spelling of a city.
func placeAlternatives(name string) string {
	key := foldAccents(strings.Join(strings.Fields(name), " "))
	group, ok := cityAliasIndex[key]
	if !ok {
		return placeTerm(name)
	}
	alts := make([]string, 0, len(group))
	for _, alias := range group {
		alts = append(alts, placeTerm(alias))
	}
	return strings.Join(alts, "|")
}

func resolveUSState(raw string) (name, code string) {
	key := strings.ToLower(strings.TrimSuffix(strings.TrimSuffix(strings.Join(strings.Fields(raw), " "), "."), " state"))
	if key == "" {
		return "", ""
	}
	if c, ok := usStates[key]; ok {
		return key, c
	}
	if compact := strings.ReplaceAll(strings.ReplaceAll(key, ".", ""), " ", ""); len(compact) == 2 {
		upper := strings.ToUpper(compact)
		if n, ok := usStateNameByCode[upper]; ok {
			return n, upper
		}
	}
	return "", ""
}

// resolveCountryName reports the canonical country an input names in full
// ("uk", "Germany", "Argentina"), or "" when it names something else.
func resolveCountryName(raw string) string {
	key := strings.ToLower(strings.TrimSuffix(strings.Join(strings.Fields(raw), " "), "."))
	if key == "" {
		return ""
	}
	if c, ok := singleTokenCountryAliases[key]; ok {
		return c
	}
	if c := ingest.ResolveCountry(raw); c != "" && strings.EqualFold(c, key) {
		return c
	}
	return ""
}

func countryTermsFor(country string) countryTerms {
	if terms, ok := countryAliasTerms[country]; ok {
		return terms
	}
	return countryTerms{long: []string{placeTerm(country)}}
}

// collidesWithUSState reports whether a short country code is also a US state
// code, where "Selb, DE" and "Dover, DE" cannot be told apart.
func collidesWithUSState(code string) bool {
	_, ok := usStateNameByCode[strings.ToUpper(code)]
	return ok
}

// countryPattern matches a location string that names the country: a long
// name anywhere, or a non-colliding short code as a whole segment.
func countryPattern(country string) string {
	terms := countryTermsFor(country)
	out := `\m(?:` + strings.Join(terms.long, "|") + `)\M`
	var safe []string
	for _, code := range terms.short {
		if !collidesWithUSState(code) {
			safe = append(safe, code)
		}
	}
	if len(safe) > 0 {
		codes := strings.Join(safe, "|")
		out += `|^\s*(?:` + codes + `)\M|(?:[,;|/(]|\s-)\s*(?:` + codes + `)\s*(?:$|[-,;|/)` + countrySep + `])`
	}
	return out
}

// usStatePattern matches every location in one US state: its name, a ", TX"
// segment, or a "US - TX - …" prefix.
func usStatePattern(name, code string) string {
	parts := []string{
		`\m(?:` + placeTerm(name) + `)\M`,
		`,\s*` + code + `\M`,
		`^\s*(?:us|usa|united states)[\s,-]+` + code + `\M`,
	}
	switch code {
	case "NY":
		parts = append(parts, `\mnyc\M`)
	case "DC":
		parts = append(parts, `\mwashington,?\s*d\.?\s?c\M`)
	}
	return strings.Join(parts, "|")
}

func regionPattern(name, code string) string {
	out := `\m(?:` + placeTerm(name) + `)\M`
	if code != "" {
		out += `|,\s*` + code + `\M`
	}
	return out
}

// countrySep joins a job's location to its stored country in the board
// query (`concat_ws(' ‖ ', location, country)`), so a pattern can tell the
// listing's own text from the country ingest resolved for it.
const countrySep = "‖"

// bareCityTail is what may follow a city with no qualifier: the end, a list
// separator, a bracket or dash, or an office/work-mode word — never another
// word that could be a different state ("Austin MN").
const bareCityTail = `\s*(?:$|[;|/]|(?:[-–(]\s*)?(?:office|offices|hq|headquarters|campus|downtown|hub|area|metro|hybrid|remote|on-?site|in-?office|flexible|wfh)\M)`

// qualifiedCityPattern matches a city, then accepts one of:
//   - a qualifier right after it ("Austin, TX", "Austin TX", "Toronto, ON");
//   - an unambiguous qualifier later in the string ("Austin, Travis County, Texas");
//   - a short country code as a final segment ("Berlin, Berlin, DE");
//   - nothing that starts another comma segment ("Austin", "Austin (Hybrid)"),
//     and, when the pick has a country, no stored country but that one
//     ("London ‖ Canada" is not London, UK).
//
// The last branch is dropped when the city name is itself a different US
// state ("Washington, DC" must not match "Bellevue, Washington").
func qualifiedCityPattern(city string, immediate, anywhere, lastSegment []string, allowBare bool, countryLong []string) string {
	head := `\m(?:` + placeAlternatives(city) + `)\M`
	var branches []string
	if len(immediate) > 0 {
		branches = append(branches, `[\s,(–-]+(?:`+strings.Join(immediate, "|")+`)`)
	}
	if len(anywhere) > 0 {
		// May read on into the stored country ("IN KA BANGALORE ‖ India").
		branches = append(branches, `[^;|/]*\m(?:`+strings.Join(anywhere, "|")+`)\M`)
	}
	if len(lastSegment) > 0 {
		branches = append(branches, `[^;|/`+countrySep+`]*,\s*(?:`+strings.Join(lastSegment, "|")+`)\s*(?:$|[,;|/(`+countrySep+`])`)
	}
	switch {
	case allowBare && len(countryLong) > 0:
		branches = append(branches, bareCityTail+`|\s*`+countrySep+`\s*(?:`+strings.Join(countryLong, "|")+`)\M`)
	case allowBare:
		branches = append(branches, bareCityTail+`|\s*`+countrySep)
	}
	if len(branches) == 0 {
		return head
	}
	return head + `(?:` + strings.Join(branches, "|") + `)`
}

func withWordEnd(terms ...string) []string {
	out := make([]string, 0, len(terms))
	for _, term := range terms {
		if term != "" {
			out = append(out, term+`\M`)
		}
	}
	return out
}

// locationFilterContext resolves both the Postgres `~*` regex pattern and
// canonical country metadata for a free-text or autocompleted location pick:
//   - isCountryExact is true when the whole input names a country (so SQL can also
//     match normalized j.country directly even if city text omits the country).
//   - country carries the resolved country for city/state/country picks so remote
//     inclusion keeps remote roles eligible for that country (and worldwide roles).
func locationFilterContext(raw string) (pattern, country string, isCountryExact bool) {
	text := strings.Join(strings.Fields(raw), " ")
	text = strings.Trim(text, " ,")
	if text == "" {
		return "", "", false
	}
	// "Remote, US", "Remote - EMEA", "US Remote", "Remote (Texas)": the place
	// a remote role is open to. The caller limits these to remote roles.
	if remote, rest := remoteScope(text); remote && rest != "" {
		if wr := lookupWorldRegion(rest); wr != nil {
			return wr.pattern(), "", false
		}
		if name, code := resolveUSState(rest); code != "" {
			return usStatePattern(name, code), "United States", false
		}
		if c := resolveCountryName(rest); c != "" {
			return countryPattern(c), c, true
		}
	}
	if !strings.Contains(text, ",") {
		return singleSegmentContext(text)
	}
	return multiSegmentContext(text)
}

func singleSegmentContext(text string) (pattern, country string, isCountryExact bool) {
	switch locationKey(text) {
	case "nyc", "new york city":
		return `\m(?:nyc|new[\s-]+york)\M|` + boroughPattern, "United States", false
	}
	if m := lookupMetroArea(text); m != nil {
		return m.pattern, m.country, false
	}
	if name, code := resolveUSState(text); code != "" {
		return usStatePattern(name, code), "United States", false
	}
	if c := resolveCountryName(text); c != "" {
		return countryPattern(c), c, true
	}
	if _, ok := regionCodes[strings.ToLower(text)]; ok {
		name, code, c, _ := resolveRegion(text)
		return regionPattern(name, code), c, false
	}
	if wr := lookupWorldRegion(text); wr != nil {
		return wr.pattern(), "", false
	}
	// "Greater Austin", "Austin metro area", "Boston area" search the city.
	if core, ok := metroCore(text); ok {
		return locationFilterContext(core)
	}
	// "Austin TX", "London UK", "Remote US": a trailing state or country
	// without the comma reads the same as the comma form.
	if words := strings.Fields(text); len(words) > 1 {
		for k := min(3, len(words)-1); k >= 1; k-- {
			head := strings.Join(words[:len(words)-k], " ")
			// "New Britain", "Northern Ireland", "West Virginia Beach": a lone
			// leading word like this is part of the name, not a city.
			if placeNamePrefixes[strings.ToLower(head)] {
				continue
			}
			tail := strings.Join(words[len(words)-k:], " ")
			if _, code := resolveUSState(tail); code != "" || resolveCountryName(tail) != "" {
				return multiSegmentContext(head + ", " + tail)
			}
			if _, ok := regionCodes[strings.ToLower(tail)]; ok {
				return multiSegmentContext(head + ", " + tail)
			}
		}
	}
	// Free text: a prefix match from a word start, so partial typing ("San
	// Fr") still narrows the board while known aliases widen it.
	body := placeAlternatives(text)
	if first := []rune(text)[0]; unicode.IsLetter(first) || unicode.IsDigit(first) {
		body = `\m(?:` + body + `)`
	}
	return body, ingest.ResolveCountry(text), false
}

// placeNamePrefixes start multi-word place names; a trailing state or
// country after one of them alone is part of the name.
var placeNamePrefixes = map[string]bool{
	"new": true, "north": true, "northern": true, "south": true, "southern": true, "east": true,
	"eastern": true, "west": true, "western": true, "great": true, "greater": true, "upper": true,
	"lower": true, "central": true, "little": true, "port": true, "san": true, "santa": true,
}

// boroughPattern keeps "Brooklyn, NY" and "Manhattan" in New York searches
// without "Manhattan Beach, CA" or "Brooklyn Park, MN".
const boroughPattern = `\m(?:manhattan|brooklyn)\M(?:[\s,]+(?:ny|new[\s-]+york)\M|\s*(?:$|[;|/(‖]))`

func multiSegmentContext(text string) (pattern, country string, isCountryExact bool) {
	rawParts := strings.Split(text, ",")
	parts := make([]string, 0, len(rawParts))
	for _, p := range rawParts {
		if trimmed := strings.TrimSpace(p); trimmed != "" {
			parts = append(parts, trimmed)
		}
	}
	if len(parts) == 1 {
		return singleSegmentContext(parts[0])
	}

	city := parts[0]
	if m := lookupMetroArea(city); m != nil {
		return m.pattern, m.country, false
	}
	// A segment that names a country wins over a guess from the whole text:
	// "Sydney, New South Wales, Australia" must not read "Wales" as the UK.
	for i := len(parts) - 1; i >= 1 && country == ""; i-- {
		country = resolveCountryName(parts[i])
	}
	if country == "" {
		country = ingest.ResolveCountry(text)
	}
	// "Cape Town, Western Cape, South Africa": the autocomplete writes the
	// country last even when the alias tables do not know it.
	if country == "" && len(parts) >= 3 {
		if _, code := resolveUSState(parts[len(parts)-1]); code == "" {
			country = parts[len(parts)-1]
		}
	}
	var stateName, stateCode, region string
	for _, seg := range parts[1:] {
		if c := resolveCountryName(seg); c != "" || strings.EqualFold(seg, country) {
			continue
		}
		if n, c := resolveUSState(seg); c != "" && stateCode == "" {
			// A 2-letter US state code collides with other countries' codes
			// when a clear non-US country follows ("Berlin, DE, Germany").
			if country != "" && country != "United States" {
				continue
			}
			stateName, stateCode = n, c
			country = "United States"
			continue
		}
		if region == "" {
			region = seg
		}
	}

	// "Remote, US" / "Remote, UK": remote roles for that country.
	if locationNamesRemote(city) && country != "" {
		return countryPattern(country), country, true
	}

	// "Texas, USA" / "Ontario, Canada": a whole state or province picked with
	// its country.
	if stateCode == "" && region == "" {
		if n, c := resolveUSState(city); c != "" && (country == "" || country == "United States") {
			return usStatePattern(n, c), "United States", false
		}
		if r, ok := regionCodes[strings.ToLower(city)]; ok && (country == "" || country == r.country) {
			return regionPattern(city, r.code), r.country, false
		}
		if c := resolveCountryName(city); c != "" && (country == "" || country == c) {
			return countryPattern(c), c, true
		}
	}

	if stateCode != "" {
		stateTerm := placeTerm(stateName)
		immediate := withWordEnd(stateCode, stateTerm)
		if stateCode == "DC" {
			immediate = append(immediate, `d\.?\s?c\M`)
		}
		_, cityAsState := resolveUSState(city)
		// A two-letter city ("LA, CA") is an abbreviation, not another state.
		cityIsOtherState := cityAsState != "" && cityAsState != stateCode && len(city) != 2
		anywhere := []string{stateTerm}
		if cityIsOtherState {
			// Only an explicit qualifier tells Washington, DC from the state.
			anywhere = nil
		} else {
			us := countryAliasTerms["United States"]
			immediate = append(immediate, withWordEnd(append(append([]string{}, us.long...), us.short...)...)...)
		}
		// "Austin, Travis County, TX": the state code as a later segment.
		out := qualifiedCityPattern(city, immediate, anywhere, []string{stateCode}, !cityIsOtherState, countryAliasTerms["United States"].long)
		if foldAccents(city) == "new york" || foldAccents(city) == "new york city" || strings.EqualFold(city, "nyc") {
			out += "|" + boroughPattern
		}
		return out, "United States", false
	}

	var immediate, anywhere, lastSegment []string
	if region != "" {
		if name, code, c, ok := resolveRegion(region); ok && (country == "" || country == c) {
			region = name
			if code != "" {
				immediate = append(immediate, code+`\M`)
			}
			if country == "" {
				country = c
			}
		}
		regionTerm := placeTerm(region)
		immediate = append(immediate, regionTerm+`\M`)
		anywhere = append(anywhere, regionTerm)
	}
	if country != "" {
		terms := countryTermsFor(country)
		immediate = append(immediate, withWordEnd(append(append([]string{}, terms.long...), terms.short...)...)...)
		anywhere = append(anywhere, terms.long...)
		lastSegment = append(lastSegment, terms.short...)
	}
	var countryLong []string
	if country != "" {
		countryLong = countryTermsFor(country).long
	}
	return qualifiedCityPattern(city, immediate, anywhere, lastSegment, true, countryLong), country, false
}
