package jobs

import (
	"regexp"
	"strings"
)

// The wordings employers really use for facts the vault already holds. Each
// rule matches a whole question or its opening, so a longer question that
// asks something more stays with the candidate.
var (
	sponsorshipQuestionRe = regexp.MustCompile(`^(?:will|do|would|are) you.{0,50}\b(?:require|need) (?:[a-z]+ ){0,5}sponsor(?:ship)?\b|^(?:will|do|would) you need (?:your |an? )?employer to sponsor you\b`)

	// moreThanSponsorshipRe is a second need asked in the same breath.
	moreThanSponsorshipRe = regexp.MustCompile(`\b(?:relocat\w*|accommodation\w*|information|housing)\b`)

	workAuthorizationQuestionRe = regexp.MustCompile(`^(?:are|were) you (?:(?:currently|legally|lawfully|work) ){0,3}(?:authorized|authorised|eligible|entitled|permitted) to (?:legally |lawfully )?work\b|^can you legally work\b|^do you have (?:the )?(?:legal )?right to work\b`)

	residenceCountryRe = regexp.MustCompile(`^(?:(?:what|which) (?:is the )?|(?:please )?select (?:the |your )?|in (?:what|which) )country (?:where |in which )?(?:(?:do|are) )?you (?:currently )?(?:live|reside|living|residing|based|located)(?: in)?$`)
	residenceStateRe   = regexp.MustCompile(`^(?:in )?(?:what|which) (?:u s |us )?(?:state|province|state or province|state province|state or canadian province) (?:do|are) you (?:currently )?(?:live|reside|living|residing|based|located)(?: in)?$`)
	residenceCityRe    = regexp.MustCompile(`^(?:in )?(?:what|which) city (?:do|are) you (?:currently )?(?:live|reside|living|residing|based|located)(?: in)?$`)
	residencePlaceRe   = regexp.MustCompile(`^(?:in )?(?:what|which) city and state (?:do|are) you (?:currently )?(?:live|reside|living|residing|based|located)(?: in)?$`)
	residencePostalRe  = regexp.MustCompile(`^(?:the )?(?:zip|postal|zip postal) code (?:of|for) (?:your )?(?:primary |current )?residence$`)

	// heardAboutRe is one question whatever company it names.
	heardAboutRe = regexp.MustCompile(`^(how|where) (?:did|have) you (?:first |originally )?(?:hear|heard|learn|learned|find out|found out) (?:of|about)\b`)

	// residenceFactRe marks where the candidate lives or will work: a fact the
	// AI must not make up.
	residenceFactRe = regexp.MustCompile(`(?i)\b(?:zip|post(?:al)?)[ -]?codes?\b|\baddress line\b|\bstreet address\b|^\s*(?:state|province|county|region)\b|\b(?:province|county|region) ?/ ?state\b|\breside(?:nce)?\b|\bintend to work\b|\b(?:city|state|country)\b.{0,30}\byou\b.{0,20}\b(?:live|located|based)\b|\bchosen name\b`)
)

func asksAboutSponsorship(label string) bool {
	return !moreThanSponsorshipRe.MatchString(sponsorshipQuestionRe.FindString(label)) && sponsorshipQuestionRe.MatchString(label)
}

// savedQuestionKey is the key a saved answer is stored and found under. "How
// did you hear about Acme?" and "... about this role?" share one answer.
func savedQuestionKey(question string) string {
	key := normalizeQuestion(question)
	if m := heardAboutRe.FindStringSubmatch(key); m != nil {
		return m[1] + " did you hear about this job"
	}
	return key
}

// answerResidence answers where the candidate lives from the vault.
func answerResidence(label string, vault *ApplicantProfile) (answer string, handled bool) {
	switch {
	case profileFieldLabel(label, "current country of residence", "country you live in", "country you reside in") || residenceCountryRe.MatchString(label):
		return vault.Country, true
	case profileFieldLabel(label, "state of residence", "current state of residence", "province state") || residenceStateRe.MatchString(label):
		return vault.Region, true
	case residenceCityRe.MatchString(label):
		return vault.City, true
	case residencePlaceRe.MatchString(label):
		if vault.City != "" && vault.Region != "" {
			return vault.City + ", " + vault.Region, true
		}
		return "", true
	case residencePostalRe.MatchString(profileFieldPrefixRe.ReplaceAllString(label, "")):
		return vault.PostalCode, true
	}
	return "", false
}

// pickPlaceOption matches one country or U.S. state written two ways: "United
// States" and "USA", "TX" and "Texas".
func pickPlaceOption(answer string, options []string) string {
	same := func(key func(string) string) string {
		want := key(answer)
		if want == "" {
			return ""
		}
		match, hits := "", 0
		for _, option := range options {
			if key(option) == want {
				match = option
				hits++
			}
		}
		if hits != 1 {
			return ""
		}
		return match
	}
	// States first: "CA" is California before it is Canada.
	if picked := same(usStateCode); picked != "" {
		return picked
	}
	return same(knownCountryCode)
}

func knownCountryCode(raw string) string {
	if code := countryKey(raw); len(code) == 2 && strings.ToUpper(code) == code {
		return code
	}
	return ""
}

func usStateCode(raw string) string {
	name := strings.TrimSpace(raw)
	if _, ok := usStateNameByCode[strings.ToUpper(name)]; ok {
		return strings.ToUpper(name)
	}
	return usStates[strings.ToLower(name)]
}
