package jobs

import (
	"regexp"
	"strings"

	"github.com/LinearBits/linear-job/internal/jobparse"
)

// remoteAnywhereRe is a remote location that names no single country.
var remoteAnywhereRe = regexp.MustCompile(`(?i)\b(?:anywhere|worldwide|world-wide|global(?:ly)?|international)\b`)

var euCountryCodes = []string{"AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE",
	"IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE"}

// countryKey is the ISO code for a country name, alias or code ("USA",
// "United States", "us" → "US"), or the folded name when it is none known.
func countryKey(raw string) string {
	name := strings.Join(strings.Fields(raw), " ")
	if name == "" {
		return ""
	}
	if code := jobparse.CountryCodeFor(name); code != "" {
		return code
	}
	if code := jobparse.CountryCodeFor(jobparse.CountryNameForCode(name)); code != "" {
		return code
	}
	return strings.ToLower(name)
}

// authorizedCountryKeys reads the candidate's "countries you can work in
// without sponsorship"; "EU" and "EEA" stand for their member states.
func authorizedCountryKeys(countries []string) map[string]bool {
	out := map[string]bool{}
	for _, raw := range countries {
		switch strings.ToLower(strings.TrimSpace(raw)) {
		case "eu", "e.u.", "european union":
			for _, code := range euCountryCodes {
				out[code] = true
			}
		case "eea", "european economic area":
			for _, code := range append(append([]string{}, euCountryCodes...), "IS", "LI", "NO") {
				out[code] = true
			}
		default:
			if key := countryKey(raw); key != "" {
				out[key] = true
			}
		}
	}
	return out
}
