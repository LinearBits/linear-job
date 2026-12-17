package jobs

import "strings"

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
	{"taipei", "taipei city", "new taipei"},
	{"sao paulo", "são paulo"},
	{"seoul", "seoul special city"},
	{"tokyo", "tokyo-to"},
	{"singapore", "singapore city"},
	{"hong kong", "hong kong sar"},
	{"kuala lumpur", "kl"},
	{"bucharest", "bucurești", "bucuresti"},
	{"wroclaw", "wrocław"},
	{"brno", "brünn"},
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
	'a': "[aáàâäãåāă]", 'e': "[eéèêëē]", 'i': "[iíìîïī]", 'o': "[oóòôöõøō]",
	'u': "[uúùûüū]", 'c': "[cçć]", 'l': "[lł]", 'n': "[nñń]", 's': "[sśș]", 't': "[tț]", 'z': "[zźż]",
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
