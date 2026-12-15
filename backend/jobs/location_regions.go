package jobs

import (
	"strings"
	"unicode"
)

// worldRegion is a multi-country area boards name instead of a place
// ("Remote - EMEA", "LATAM"). It matches its own names, the names of the
// areas around it, and every member country; the board query also sees each
// job's stored country, so "Berlin" counts as Europe.
type worldRegion struct {
	label     string
	names     []string
	countries []string
}

var (
	westernEurope = []string{
		"United Kingdom", "Ireland", "Germany", "France", "Netherlands", "Belgium", "Luxembourg",
		"Spain", "Portugal", "Italy", "Switzerland", "Austria", "Malta", "Monaco",
	}
	nordicCountries = []string{"Sweden", "Norway", "Denmark", "Finland", "Iceland"}
	easternEurope   = []string{
		"Poland", "Czechia", "Slovakia", "Hungary", "Romania", "Bulgaria", "Greece", "Croatia",
		"Slovenia", "Serbia", "Bosnia and Herzegovina", "North Macedonia", "Albania", "Montenegro",
		"Estonia", "Latvia", "Lithuania", "Ukraine", "Moldova", "Cyprus",
	}
	europeCountries     = concatCountries(westernEurope, nordicCountries, easternEurope)
	middleEastCountries = []string{
		"United Arab Emirates", "Saudi Arabia", "Qatar", "Bahrain", "Kuwait", "Oman", "Israel",
		"Jordan", "Lebanon", "Turkey", "Türkiye", "Egypt",
	}
	africaCountries = []string{
		"South Africa", "Nigeria", "Kenya", "Egypt", "Morocco", "Ghana", "Rwanda", "Ethiopia",
		"Tunisia", "Uganda", "Tanzania", "Senegal", "Algeria",
	}
	southeastAsia = []string{
		"Singapore", "Malaysia", "Indonesia", "Philippines", "Thailand", "Vietnam", "Cambodia", "Myanmar",
	}
	asiaCountries = concatCountries([]string{
		"India", "Japan", "China", "Hong Kong", "Taiwan", "South Korea", "Pakistan", "Bangladesh",
		"Sri Lanka", "Nepal",
	}, southeastAsia)
	oceaniaCountries = []string{"Australia", "New Zealand"}
	latamCountries   = []string{
		"Mexico", "Brazil", "Argentina", "Colombia", "Chile", "Peru", "Uruguay", "Paraguay",
		"Bolivia", "Ecuador", "Venezuela", "Costa Rica", "Panama", "Guatemala", "Honduras",
		"El Salvador", "Nicaragua", "Dominican Republic", "Puerto Rico",
	}
	northAmerica = []string{"United States", "Canada", "Mexico"}
)

func concatCountries(groups ...[]string) []string {
	var out []string
	for _, group := range groups {
		out = append(out, group...)
	}
	return out
}

var (
	europeNames = []string{"europe", "european union", "eu", "emea", "dach", "nordics", "benelux", "cee", "baltics"}
	apacNames   = []string{"apac", "asia pacific", "asia", "southeast asia", "anz", "oceania"}
)

var worldRegionList = []struct {
	keys   []string
	region worldRegion
}{
	{[]string{"europe", "eu", "european union", "eea"}, worldRegion{"Europe", europeNames, europeCountries}},
	{[]string{"emea"}, worldRegion{"EMEA", append(append([]string{}, europeNames...), "middle east", "mena", "africa", "gcc"), concatCountries(europeCountries, middleEastCountries, africaCountries)}},
	{[]string{"western europe"}, worldRegion{"Western Europe", []string{"western europe", "europe", "emea", "dach", "benelux"}, westernEurope}},
	{[]string{"eastern europe", "central europe", "central and eastern europe", "cee"}, worldRegion{"Eastern Europe", []string{"eastern europe", "central europe", "cee", "europe", "emea", "baltics"}, easternEurope}},
	{[]string{"dach"}, worldRegion{"DACH", []string{"dach", "europe", "emea"}, []string{"Germany", "Austria", "Switzerland"}}},
	{[]string{"nordics", "nordic", "scandinavia", "nordic countries"}, worldRegion{"Nordics", []string{"nordics", "nordic", "scandinavia", "europe", "emea"}, nordicCountries}},
	{[]string{"benelux"}, worldRegion{"Benelux", []string{"benelux", "europe", "emea"}, []string{"Belgium", "Netherlands", "Luxembourg"}}},
	{[]string{"baltics", "baltic states"}, worldRegion{"Baltics", []string{"baltics", "baltic", "europe", "emea"}, []string{"Estonia", "Latvia", "Lithuania"}}},
	{[]string{"uk ireland", "uk and ireland", "uki", "uk i", "british isles"}, worldRegion{"UK & Ireland", []string{"uki", "europe", "emea"}, []string{"United Kingdom", "Ireland"}}},
	{[]string{"middle east", "mena", "gcc", "gulf"}, worldRegion{"Middle East", []string{"middle east", "mena", "gcc", "emea"}, middleEastCountries}},
	{[]string{"africa"}, worldRegion{"Africa", []string{"africa", "mena", "emea"}, africaCountries}},
	{[]string{"apac", "asia pacific", "asiapac"}, worldRegion{"APAC", apacNames, concatCountries(asiaCountries, oceaniaCountries)}},
	{[]string{"asia"}, worldRegion{"Asia", []string{"asia", "apac", "asia pacific", "southeast asia"}, asiaCountries}},
	{[]string{"southeast asia", "south east asia", "sea region", "asean"}, worldRegion{"Southeast Asia", []string{"southeast asia", "south east asia", "asean", "asia", "apac"}, southeastAsia}},
	{[]string{"anz", "oceania", "australia and new zealand", "australasia"}, worldRegion{"ANZ", []string{"anz", "oceania", "australasia", "apac"}, oceaniaCountries}},
	{[]string{"latam", "latin america", "south america", "central america", "lat am"}, worldRegion{"Latin America", []string{"latam", "latin america", "south america", "central america", "americas", "amer"}, latamCountries}},
	{[]string{"north america", "noram", "namer"}, worldRegion{"North America", []string{"north america", "noram", "namer", "americas", "amer"}, northAmerica}},
	{[]string{"americas", "the americas", "amer"}, worldRegion{"Americas", []string{"americas", "amer", "north america", "latam", "latin america", "south america"}, concatCountries([]string{"United States", "Canada"}, latamCountries)}},
}

var worldRegionIndex = func() map[string]*worldRegion {
	out := map[string]*worldRegion{}
	for i := range worldRegionList {
		for _, key := range worldRegionList[i].keys {
			out[locationKey(key)] = &worldRegionList[i].region
		}
	}
	return out
}()

// locationKey folds text to lower-case letter words ("UK & Ireland" →
// "uk ireland"), the shape region and metro lookups use.
func locationKey(s string) string {
	words := strings.FieldsFunc(foldAccents(s), func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) })
	return strings.Join(words, " ")
}

func lookupWorldRegion(raw string) *worldRegion {
	return worldRegionIndex[locationKey(raw)]
}

func (w *worldRegion) pattern() string {
	terms := make([]string, 0, len(w.names)+len(w.countries)*2)
	seen := map[string]bool{}
	add := func(term string) {
		if term != "" && !seen[term] {
			seen[term] = true
			terms = append(terms, term)
		}
	}
	for _, name := range w.names {
		add(placeTerm(name))
	}
	for _, country := range w.countries {
		for _, term := range countryTermsFor(country).long {
			add(term)
		}
	}
	return `\m(?:` + strings.Join(terms, "|") + `)\M`
}

// metroArea is a metro nickname boards and seekers use for a cluster of
// cities ("DFW", "Research Triangle", "GTA").
type metroArea struct {
	pattern string
	country string
}

var metroAreaList = []struct {
	keys  []string
	metro metroArea
}{
	{[]string{"bay area", "sf bay area", "sf bay", "silicon valley", "san francisco bay area"}, metroArea{`\m(?:san[\s-]+francisco|bay[\s-]+area|silicon[\s-]+valley|san[\s-]+jos[eé]|palo[\s-]+alto|mountain[\s-]+view|menlo[\s-]+park|sunnyvale|santa[\s-]+clara|cupertino|oakland|redwood[\s-]+city|san[\s-]+mateo|south[\s-]+san[\s-]+francisco|sf)\M`, "United States"}},
	{[]string{"south bay"}, metroArea{`\m(?:san[\s-]+jos[eé]|sunnyvale|santa[\s-]+clara|cupertino|mountain[\s-]+view|milpitas|campbell|los[\s-]+gatos)\M`, "United States"}},
	{[]string{"east bay"}, metroArea{`\m(?:oakland|berkeley|emeryville|fremont|pleasanton|walnut[\s-]+creek|san[\s-]+ramon|hayward)\M`, "United States"}},
	{[]string{"sf"}, metroArea{`\m(?:san[\s-]+francisco|sf)\M`, "United States"}},
	{[]string{"nyc metro", "new york metro", "tri state", "tristate", "new york city metro"}, metroArea{`\m(?:nyc|new[\s-]+york|jersey[\s-]+city|hoboken|stamford|white[\s-]+plains)\M|` + boroughPattern, "United States"}},
	{[]string{"dfw", "dallas fort worth", "north texas", "metroplex"}, metroArea{`\m(?:dallas|(?:fort|ft\.?)[\s-]+worth|irving|plano|frisco|richardson|addison|dfw)\M|\marlington,?\s*(?:tx|texas)\M`, "United States"}},
	{[]string{"research triangle", "rtp", "the triangle", "raleigh durham"}, metroArea{`\m(?:raleigh|durham|research[\s-]+triangle|rtp|chapel[\s-]+hill|cary|morrisville)\M`, "United States"}},
	{[]string{"dmv", "dc metro", "dc area", "washington dc metro", "northern virginia", "nova"}, metroArea{`\mwashington,?\s*d\.?\s?c\M|\m(?:district[\s-]+of[\s-]+columbia|reston|mclean|herndon|tysons|bethesda|rockville|chantilly|fairfax)\M|\m(?:arlington|alexandria),?\s*(?:va|virginia)\M`, "United States"}},
	{[]string{"twin cities", "minneapolis st paul", "msp"}, metroArea{`\m(?:minneapolis|(?:st\.?|saint)[\s-]+paul|eden[\s-]+prairie)\M|\mbloomington,?\s*(?:mn|minnesota)\M`, "United States"}},
	{[]string{"socal", "southern california", "la metro", "greater los angeles"}, metroArea{`\m(?:los[\s-]+angeles|san[\s-]+diego|irvine|santa[\s-]+monica|pasadena|orange[\s-]+county|long[\s-]+beach|burbank|culver[\s-]+city|el[\s-]+segundo)\M`, "United States"}},
	{[]string{"puget sound", "seattle metro"}, metroArea{`\m(?:seattle|bellevue|redmond|kirkland|tacoma|everett|bothell)\M`, "United States"}},
	{[]string{"chicagoland"}, metroArea{`\m(?:chicago|evanston|naperville|schaumburg|oak[\s-]+brook)\M`, "United States"}},
	{[]string{"greater boston"}, metroArea{`\m(?:boston|somerville|waltham)\M|\m(?:cambridge|burlington),?\s*(?:ma|massachusetts)\M`, "United States"}},
	{[]string{"phoenix metro", "valley of the sun"}, metroArea{`\m(?:phoenix|scottsdale|tempe|chandler|mesa|gilbert)\M`, "United States"}},
	{[]string{"denver metro", "front range"}, metroArea{`\m(?:denver|boulder|broomfield|golden|englewood|lakewood|aurora,?\s*(?:co|colorado))\M`, "United States"}},
	{[]string{"silicon slopes", "wasatch front", "salt lake area"}, metroArea{`\m(?:salt[\s-]+lake|lehi|provo|draper|orem|south[\s-]+jordan)\M`, "United States"}},
	{[]string{"gta", "greater toronto area", "greater toronto"}, metroArea{`\m(?:toronto|mississauga|markham|brampton|vaughan|oakville|richmond[\s-]+hill)\M`, "Canada"}},
	{[]string{"ncr", "delhi ncr", "national capital region"}, metroArea{`\m(?:new[\s-]+delhi|delhi|gurugram|gurgaon|noida|ghaziabad|faridabad)\M`, "India"}},
}

var metroAreaIndex = func() map[string]*metroArea {
	out := map[string]*metroArea{}
	for i := range metroAreaList {
		for _, key := range metroAreaList[i].keys {
			out[locationKey(key)] = &metroAreaList[i].metro
		}
	}
	return out
}()

func lookupMetroArea(raw string) *metroArea {
	return metroAreaIndex[locationKey(raw)]
}

// metroCore strips "Greater …", "… area" and "… metro" so "Greater Austin"
// and "Austin metro area" search Austin.
func metroCore(raw string) (string, bool) {
	key := locationKey(raw)
	core := strings.TrimPrefix(key, "greater ")
	for _, suffix := range []string{" metropolitan area", " metro area", " metro", " area", " region"} {
		core = strings.TrimSuffix(core, suffix)
	}
	if core == key || core == "" {
		return "", false
	}
	return core, true
}

// remoteMarkers name remote work itself; remoteFillers only pad the phrase
// ("Fully remote", "Remote-first", "Work from home", "Remote based in").
var (
	remoteMarkers = map[string]bool{"remote": true, "anywhere": true, "worldwide": true, "wfh": true}
	remoteFillers = map[string]bool{"fully": true, "first": true, "only": true, "based": true, "in": true}
)

// remoteScope reads a remote location pick: remote reports whether the text
// names remote work, and rest is what remains ("Remote - EMEA" → "emea").
func remoteScope(raw string) (remote bool, rest string) {
	key := locationKey(raw)
	if strings.Contains(" "+key+" ", " work from home ") {
		remote = true
		key = strings.ReplaceAll(key, "work from home", " ")
	}
	var kept []string
	for _, word := range strings.Fields(key) {
		switch {
		case remoteMarkers[word]:
			remote = true
		case remoteFillers[word]:
		default:
			kept = append(kept, word)
		}
	}
	return remote, strings.Join(kept, " ")
}

// locationAsksRemoteOnly reports whether the location is a remote scope —
// "Remote", "Remote, US", "Remote - EMEA", "Remote Texas" — which asks for
// remote roles there, not every job in that area.
func locationAsksRemoteOnly(raw string) bool {
	remote, rest := remoteScope(raw)
	if !remote {
		return false
	}
	if rest == "" || lookupWorldRegion(rest) != nil || resolveCountryName(rest) != "" {
		return true
	}
	_, code := resolveUSState(rest)
	return code != ""
}

// locationNamesWorldRegion reports whether the location is a multi-country
// area, whose pattern already covers its remote roles.
func locationNamesWorldRegion(raw string) bool {
	_, rest := remoteScope(raw)
	return rest != "" && lookupWorldRegion(rest) != nil
}
