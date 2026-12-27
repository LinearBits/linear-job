package jobs

import (
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/internal/jobparse"
)

// Only "do you hold a licence": "clean" or "full" asks more than the vault knows.
var driversLicenseQuestionRe = regexp.MustCompile(`^(?:(?:do|does) you (?:currently )?(?:have|hold|possess) )?(?:an? )?(?:valid )?(?:driver s|drivers|driver|driving) licen[cs]e$`)
var clearanceQuestionRe = regexp.MustCompile(`^(?:do|does) you (?:currently )?(?:have|hold|possess) (?:an? )?(?:active |current |valid )?(?:us |u s |government )?security clearance$`)
var employedQuestionRe = regexp.MustCompile(`^are you currently employed$`)
var startDateQuestionRe = regexp.MustCompile(`^(?:start date|earliest start date|available start date|desired start date|availability to start|when can you start|when could you start|when are you available to start|when would you be available to start)$`)

// answerSavedFact answers the migration 405 vault facts. handled is false when
// the question is not one of them, so answerFromProfile's own rules continue.
// Each rule matches a whole field label, never a phrase inside a longer
// question, because these topics also carry attestations.
func answerSavedFact(q aiQuestion, label string, vault *ApplicantProfile) (answer string, ok bool, handled bool) {
	field := profileFieldPrefixRe.ReplaceAllString(label, "")
	isDate := q.Type == "date"
	switch {
	case profileFieldLabel(label, "date of birth", "birth date", "birthdate", "dob"):
		if vault.DateOfBirth == "" {
			return "", false, true
		}
		return formatFactDate(vault.DateOfBirth, isDate), true, true
	case profileFieldLabel(label, "security clearance", "clearance", "clearance level", "security clearance level",
		"current security clearance", "active security clearance", "security clearance status"):
		v := strings.TrimSpace(vault.SecurityClearance)
		return v, v != "", true
	case clearanceQuestionRe.MatchString(label):
		switch clearanceHeld(vault.SecurityClearance) {
		case "yes":
			return "Yes", true, true
		case "no":
			return "No", true, true
		}
		return "", false, true
	case profileFieldLabel(label, "citizenship", "country of citizenship", "citizenship country"):
		v := strings.TrimSpace(vault.Nationality)
		return v, v != "", true
	case driversLicenseQuestionRe.MatchString(field):
		a, ok := yesNo(vault.DriversLicense)
		return a, ok, true
	case profileFieldLabel(label, "employment status", "current employment status"):
		v := employmentStatusText[vault.EmploymentStatus]
		return v, v != "", true
	case employedQuestionRe.MatchString(label):
		switch vault.EmploymentStatus {
		case "employed", "freelance":
			return "Yes", true, true
		case "unemployed", "student":
			return "No", true, true
		}
		return "", false, true
	case startDateQuestionRe.MatchString(field):
		switch vault.StartMode {
		case "asap":
			if isDate {
				return time.Now().UTC().Format(time.DateOnly), true, true
			}
			return "Immediately", true, true
		case "date":
			// A start date that has passed says nothing about today.
			if d, err := time.Parse(time.DateOnly, vault.StartDate); err != nil || d.Before(time.Now().UTC().Truncate(24*time.Hour)) {
				return "", false, true
			}
			return formatFactDate(vault.StartDate, isDate), true, true
		}
		return "", false, true
	case profileFieldLabel(label, "current salary", "current base salary", "current annual salary", "current base",
		"current compensation", "current base compensation", "present salary"):
		if vault.CurrentSalary == nil {
			return "", false, true
		}
		return formatFactAmount(*vault.CurrentSalary, vault.CompCurrency, q.Type == "number"), true, true
	case profileFieldLabel(label, "expected bonus", "bonus expectation", "bonus expectations", "target bonus", "desired bonus"):
		if vault.ExpectedBonus == nil {
			return "", false, true
		}
		return formatFactAmount(*vault.ExpectedBonus, vault.CompCurrency, q.Type == "number"), true, true
	case profileFieldLabel(label, "equity", "equity expectation", "equity expectations", "do you expect equity",
		"are you expecting equity", "are you looking for equity"):
		a, ok := yesNo(vault.WantsEquity)
		return a, ok, true
	case profileFieldLabel(label, "gpa", "cumulative gpa", "overall gpa", "grade point average", "undergraduate gpa", "gpa if applicable"):
		if vault.GPA == nil {
			return "", false, true
		}
		return strconv.FormatFloat(*vault.GPA, 'f', -1, 64), true, true
	case profileFieldLabel(label, "gpa scale", "gpa out of", "gpa maximum", "maximum gpa"):
		if vault.GPAScale == nil || vault.GPA == nil {
			return "", false, true
		}
		return strconv.FormatFloat(*vault.GPAScale, 'f', -1, 64), true, true
	}
	return "", false, false
}

// clearanceHeld reads a saved clearance as "yes" (a real clearance level),
// "no" (the candidate said none) or "" (anything else, such as Public Trust,
// "eligible" or "expired", which a yes/no question must not guess from).
func clearanceHeld(saved string) string {
	v := normalizeQuestion(saved)
	switch v {
	case "":
		return ""
	case "none", "no", "n a", "na", "no clearance", "not applicable":
		return "no"
	}
	for _, level := range []string{"confidential", "secret", "top secret", "ts sci", "ts", "q clearance", "l clearance", "dv", "sc", "nv1", "nv2", "baseline"} {
		if v == level || v == level+" clearance" || strings.HasPrefix(v, "active "+level) {
			return "yes"
		}
	}
	return ""
}

var employmentStatusText = map[string]string{
	"employed":   "Employed",
	"unemployed": "Not currently employed",
	"student":    "Student",
	"freelance":  "Self-employed",
}

// formatFactDate keeps ISO for date inputs and spells the date out in text.
func formatFactDate(iso string, dateInput bool) string {
	d, err := time.Parse(time.DateOnly, iso)
	if err != nil || dateInput {
		return iso
	}
	return d.Format("January 2, 2006")
}

// formatFactAmount writes digits for a number input and "120,000 USD" in text.
func formatFactAmount(amount int, currency string, numberInput bool) string {
	digits := strconv.Itoa(amount)
	if numberInput {
		return digits
	}
	var b strings.Builder
	for i, r := range digits {
		if i > 0 && (len(digits)-i)%3 == 0 {
			b.WriteByte(',')
		}
		b.WriteRune(r)
	}
	if currency == "" {
		currency = "USD"
	}
	return b.String() + " " + currency
}

// countryAliases maps the spellings a normalized question uses to one name.
var countryAliases = map[string]string{
	"united states": "united states", "u s": "united states", "usa": "united states", "u s a": "united states",
	"united states of america": "united states",
	"united kingdom":           "united kingdom", "uk": "united kingdom", "u k": "united kingdom",
	"great britain": "united kingdom", "britain": "united kingdom", "england": "united kingdom",
	"canada": "canada", "australia": "australia", "new zealand": "new zealand", "ireland": "ireland",
	"germany": "germany", "france": "france", "netherlands": "netherlands", "the netherlands": "netherlands",
	"spain": "spain", "portugal": "portugal", "italy": "italy", "poland": "poland", "sweden": "sweden",
	"norway": "norway", "denmark": "denmark", "finland": "finland", "switzerland": "switzerland",
	"austria": "austria", "belgium": "belgium", "india": "india", "singapore": "singapore", "japan": "japan",
	"israel": "israel", "mexico": "mexico", "brazil": "brazil", "united arab emirates": "united arab emirates",
	"uae": "united arab emirates", "egypt": "egypt", "south africa": "south africa",
	"european union": "european union", "eu": "european union",
}

// countriesNamedIn lists the distinct countries a normalized question names.
// Aliases inside a longer alias ("u s" in "u s a") are not counted twice.
func countriesNamedIn(label string) []string {
	padded := " " + label + " "
	seen := map[string]bool{}
	var out []string
	for alias, country := range countryAliases {
		if !strings.Contains(padded, " "+alias+" ") || seen[country] {
			continue
		}
		seen[country] = true
		out = append(out, country)
	}
	return out
}

// placeAskedRe catches "work in <place>", so a place this table does not know
// still counts as named.
var placeAskedRe = regexp.MustCompile(`\b(?:work|working|employment|employed|live|reside)\s+(?:in|within|inside)\s+(?:the\s+)?([a-z][a-z ]{1,40}?)(?:\s+(?:and|or|without|with|for|as|if|on)\b|$)`)

// genericPlaceRe is a "place" that is no place: "this country", "the role".
var genericPlaceRe = regexp.MustCompile(`^(?:this|that|stated|specified|listed|posted|our|your|the|a|an|any|which|where|country|countries|location|role|position|job|office|company|team|person|area|region|job location)\b`)

// placeOnlyAliases are spellings that mean a country only right after
// "work in": elsewhere "us" is a pronoun and "america" a continent.
var placeOnlyAliases = map[string]string{"us": "united states", "america": "united states", "the us": "united states"}

// workAuthorizationForCountries answers a work-authorization question from the
// candidate's countries. handled is false when the question names no place,
// so the general yes/no applies. A place the table does not know, or more
// than one place, is left for the candidate; so is a named country that is
// not listed in the candidate's saved countries.
func workAuthorizationForCountries(label string, countries []string) (answer string, ok, handled bool) {
	named := countriesNamedIn(label)
	unknownPlace := false
	if m := placeAskedRe.FindStringSubmatch(label); m != nil {
		place := strings.TrimSpace(m[1])
		if !genericPlaceRe.MatchString(place) {
			country, known := countryAliases[place]
			if !known {
				country, known = placeOnlyAliases[place]
			}
			if known {
				if !containsFold(named, country) {
					named = append(named, country)
				}
			} else if len(named) == 0 {
				unknownPlace = true
			}
		}
	}
	switch {
	case unknownPlace || len(named) > 1:
		return "", false, true
	case len(named) == 0:
		return "", false, false
	case countryListed(countries, named[0]):
		return "Yes", true, true
	}
	return "", false, true
}

// workCountries are the countries a candidate can say they are authorized to
// work in: the ones they listed or, when they said they are authorized and
// listed none, the one they live in.
func workCountries(vault *ApplicantProfile) []string {
	if len(vault.AuthorizedCountries) > 0 || vault.WorkAuthorized == nil || !*vault.WorkAuthorized {
		return vault.AuthorizedCountries
	}
	if home := firstNonBlank(vault.Country, jobparse.ResolveCountry(vault.Location)); home != "" {
		return []string{home}
	}
	return nil
}

func countryListed(list []string, country string) bool {
	for _, item := range list {
		name := normalizeQuestion(item)
		if canonical, ok := countryAliases[name]; ok {
			name = canonical
		} else if canonical, ok := placeOnlyAliases[name]; ok {
			// Every item of this list is a country, so "US" is one too.
			name = canonical
		}
		if name == country {
			return true
		}
	}
	return false
}

func splitName(full string) (first, last string) {
	parts := strings.Fields(full)
	if len(parts) == 0 {
		return "", ""
	}
	if len(parts) == 1 {
		return parts[0], ""
	}
	return parts[0], strings.Join(parts[1:], " ")
}
