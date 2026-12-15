package jobs

import (
	"strings"
	"unicode"
)

// Pay-transparency flags (JobSummary.PayTransparency) and facet values.
const (
	payTransparencyDisclosed   = "disclosed"
	payTransparencyMissing     = "missing"
	payTransparencyUndisclosed = "undisclosed"
)

// payTransparencyUSStates are US jurisdictions whose laws require a pay range
// in job postings (state names and postal codes, lower case).
var payTransparencyUSStates = map[string]bool{
	"california": true, "ca": true, "colorado": true, "co": true,
	"washington": true, "wa": true, "new york": true, "ny": true,
	"illinois": true, "il": true, "maryland": true, "md": true,
	"hawaii": true, "hi": true, "minnesota": true, "mn": true,
	"vermont": true, "vt": true, "massachusetts": true, "ma": true,
	"new jersey": true, "nj": true, "district of columbia": true, "dc": true,
	"washington dc": true, "washington d c": true,
}

// payTransparencyCAProvinces are Canadian provinces whose laws require pay in
// postings.
var payTransparencyCAProvinces = map[string]bool{
	"british columbia": true, "bc": true, "prince edward island": true, "pe": true, "pei": true,
	"ontario": true, "on": true,
}

// payTransparencyFlag is "disclosed" when the posting states pay, "missing"
// when a pay-transparency law covers it and it states none, else "".
func payTransparencyFlag(job JobSummary) string {
	if job.SalaryMin != nil || job.SalaryMax != nil || job.CompMin != nil || job.CompMax != nil {
		return payTransparencyDisclosed
	}
	if payTransparencyRequired(job.Country, job.Location, jobWorkMode(job) == "remote") {
		return payTransparencyMissing
	}
	return ""
}

// payTransparencyRequired reports whether a pay-transparency law covers a
// posting in country (a stored country name) at location. A US remote role
// can be done from a covering state, so the laws there reach it.
func payTransparencyRequired(country, location string, remote bool) bool {
	parts := locationParts(location)
	switch strings.ToLower(strings.TrimSpace(country)) {
	case "united states":
		if remote {
			return true
		}
		return anyPart(parts, payTransparencyUSStates)
	case "canada":
		return anyPart(parts, payTransparencyCAProvinces)
	case "":
		return anyPart(parts, map[string]bool{"british columbia": true, "ontario": true, "prince edward island": true}) ||
			anyPart(parts, payTransparencyUSStateNames)
	}
	return false
}

// payTransparencyUSStateNames are the full names only: with no country, a
// two-letter code ("CA", "ON") is too ambiguous to read as a state.
var payTransparencyUSStateNames = func() map[string]bool {
	out := map[string]bool{}
	for name := range payTransparencyUSStates {
		if len(name) > 2 {
			out[name] = true
		}
	}
	return out
}()

// locationParts splits "Austin, TX / Remote" into normalized comma, slash or
// semicolon separated parts ("austin", "tx", "remote").
func locationParts(location string) []string {
	raw := strings.FieldsFunc(strings.ToLower(location), func(r rune) bool {
		return r == ',' || r == '/' || r == ';' || r == '|' || r == '(' || r == ')' || r == '·' || r == '-'
	})
	out := make([]string, 0, len(raw))
	for _, part := range raw {
		words := strings.FieldsFunc(part, func(r rune) bool { return !unicode.IsLetter(r) })
		if len(words) > 0 {
			out = append(out, strings.Join(words, " "))
		}
	}
	return out
}

func anyPart(parts []string, set map[string]bool) bool {
	for _, part := range parts {
		if set[part] {
			return true
		}
	}
	return false
}
