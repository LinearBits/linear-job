package jobs

import (
	"bytes"
	"encoding/json"
	"errors"
	"math"
	"strings"
	"time"
)

// Vocabularies for the migration 405 fields. Experience levels and job types
// are the catalog's own seniority and employment-type values, so matching can
// compare them directly.
var (
	experienceLevelValues = []string{"intern", "entry", "junior", "mid", "senior", "lead", "manager", "staff", "principal", "director", "executive"}
	jobTypeValues         = []string{"full_time", "part_time", "contract", "temporary", "internship"}
	contractTypeValues    = []string{"w2", "c2c", "1099", "contract_to_hire", "freelance", "fractional"}
	workModeValues        = []string{"remote", "hybrid", "on_site"}
	employmentStatuses    = map[string]bool{"": true, "employed": true, "unemployed": true, "student": true, "freelance": true}
	startModes            = map[string]bool{"": true, "asap": true, "date": true}
	payCurrencies         = map[string]bool{"USD": true, "GBP": true, "EUR": true, "CAD": true, "AUD": true, "INR": true, "NZD": true, "SGD": true, "CHF": true, "SEK": true}
)

const (
	maxLocationPrefs        = 10
	maxIndustries           = 10
	maxAuthorizedCountries  = 20
	maxSalaryValue          = 10_000_000
	minRadiusKm, maxRadiusK = 10, 200
	minBirthYear            = 1900
	minApplicantAgeYears    = 14
)

var errInvalidProfileField = errors.New("invalid profile field")

type fieldError struct{ msg string }

func (e fieldError) Error() string { return e.msg }
func (e fieldError) Unwrap() error { return errInvalidProfileField }

// Keys added by migration 405, by JSON name. A PUT that omits one keeps the
// stored value, so an older client cannot blank fields it does not know.
var profileExtraKeys = []string{
	"employmentStatus", "startMode", "startDate", "dateOfBirth", "addressLine2", "city", "region",
	"postalCode", "country", "nationality", "raceEthnicity", "sexualOrientation", "transgender",
	"authorizedCountries", "securityClearance", "driversLicense", "compCurrency", "currentSalary",
	"expectedBonus", "wantsEquity", "gpa", "gpaScale",
}

var preferenceExtraKeys = []string{
	"experienceLevels", "jobTypes", "contractTypes", "industries", "locationPrefs", "radiusKm", "minSalary", "minHourlyRate", "salaryCurrency", "weeklyGoal",
}

func missingAny(sent map[string]json.RawMessage, keys []string) bool {
	for _, key := range keys {
		if _, ok := sent[key]; !ok {
			return true
		}
	}
	return false
}

// keepOmittedProfileFields copies each migration 405 field the request did not
// send from the stored profile.
func keepOmittedProfileFields(body *ApplicantProfile, stored *ApplicantProfile, sent map[string]json.RawMessage) {
	if stored == nil {
		return
	}
	for _, key := range profileExtraKeys {
		if _, ok := sent[key]; ok {
			continue
		}
		switch key {
		case "employmentStatus":
			body.EmploymentStatus = stored.EmploymentStatus
		case "startMode":
			body.StartMode = stored.StartMode
		case "startDate":
			body.StartDate = stored.StartDate
		case "dateOfBirth":
			body.DateOfBirth = stored.DateOfBirth
		case "addressLine2":
			body.AddressLine2 = stored.AddressLine2
		case "city":
			body.City = stored.City
		case "region":
			body.Region = stored.Region
		case "postalCode":
			body.PostalCode = stored.PostalCode
		case "country":
			body.Country = stored.Country
		case "nationality":
			body.Nationality = stored.Nationality
		case "raceEthnicity":
			body.RaceEthnicity = stored.RaceEthnicity
		case "sexualOrientation":
			body.SexualOrientation = stored.SexualOrientation
		case "transgender":
			body.Transgender = stored.Transgender
		case "authorizedCountries":
			body.AuthorizedCountries = stored.AuthorizedCountries
		case "securityClearance":
			body.SecurityClearance = stored.SecurityClearance
		case "driversLicense":
			body.DriversLicense = stored.DriversLicense
		case "compCurrency":
			body.CompCurrency = stored.CompCurrency
		case "currentSalary":
			body.CurrentSalary = stored.CurrentSalary
		case "expectedBonus":
			body.ExpectedBonus = stored.ExpectedBonus
		case "wantsEquity":
			body.WantsEquity = stored.WantsEquity
		case "gpa":
			body.GPA = stored.GPA
		case "gpaScale":
			body.GPAScale = stored.GPAScale
		}
	}
}

// normalizeProfileFieldsKeeping is normalizeProfileFields for a save over a
// stored profile: an unchanged start date is not range-checked again, so a
// date that has aged past the window never blocks saving another field.
func normalizeProfileFieldsKeeping(p *ApplicantProfile, now time.Time, storedStartDate string) error {
	short := func(s string) string { return clampLen(strings.TrimSpace(s), maxShortFieldLen) }
	p.EmploymentStatus = strings.TrimSpace(p.EmploymentStatus)
	if !employmentStatuses[p.EmploymentStatus] {
		return fieldError{"Pick an employment status from the list."}
	}
	p.StartMode = strings.TrimSpace(p.StartMode)
	if !startModes[p.StartMode] {
		return fieldError{"Pick when you can start from the list."}
	}
	p.StartDate = strings.TrimSpace(p.StartDate)
	if p.StartMode != "date" {
		p.StartDate = ""
	} else {
		d, err := time.Parse(time.DateOnly, p.StartDate)
		if err != nil {
			return fieldError{"Enter the date you can start."}
		}
		unchanged := storedStartDate != "" && p.StartDate == strings.TrimSpace(storedStartDate)
		// Whole days, on the UTC calendar the form's date picker bounds use, so
		// the earliest date it offers is never refused for the time of day.
		utc := now.UTC()
		today := time.Date(utc.Year(), utc.Month(), utc.Day(), 0, 0, 0, 0, time.UTC)
		if !unchanged && (d.Before(today.AddDate(-1, 0, 0)) || d.After(today.AddDate(3, 0, 0))) {
			return fieldError{"Pick a start date between a year ago and three years from now."}
		}
	}
	p.DateOfBirth = strings.TrimSpace(p.DateOfBirth)
	if p.DateOfBirth != "" {
		d, err := time.Parse(time.DateOnly, p.DateOfBirth)
		if err != nil {
			return fieldError{"Enter your date of birth as a date."}
		}
		if d.Year() < minBirthYear || d.After(now.AddDate(-minApplicantAgeYears, 0, 0)) {
			return fieldError{"Check your date of birth: it must be after 1900, and you must be at least 14."}
		}
	}
	p.AddressLine2 = short(p.AddressLine2)
	p.City = short(p.City)
	p.Region = short(p.Region)
	p.PostalCode = clampLen(strings.TrimSpace(p.PostalCode), 20)
	p.Country = short(p.Country)
	p.Nationality = short(p.Nationality)
	p.RaceEthnicity = short(p.RaceEthnicity)
	p.SexualOrientation = short(p.SexualOrientation)
	p.Transgender = short(p.Transgender)
	p.SecurityClearance = short(p.SecurityClearance)
	p.AuthorizedCountries = dedupeFold(clampSlice(p.AuthorizedCountries, maxAuthorizedCountries, 60))
	p.CompCurrency = strings.ToUpper(strings.TrimSpace(p.CompCurrency))
	if p.CompCurrency == "" {
		p.CompCurrency = "USD"
	}
	if !payCurrencies[p.CompCurrency] {
		return fieldError{"Pick a currency from the list."}
	}
	for _, v := range []*int{p.CurrentSalary, p.ExpectedBonus} {
		if v != nil && (*v < 0 || *v > maxSalaryValue) {
			return fieldError{"Enter a pay amount between 0 and 10,000,000."}
		}
	}
	if p.GPA != nil {
		if p.GPAScale == nil {
			scale := 4.0
			if *p.GPA > 4 {
				scale = 10
				if *p.GPA > 10 {
					scale = 100
				}
			}
			p.GPAScale = &scale
		}
		gpa, scale := round2(*p.GPA), round2(*p.GPAScale)
		if scale < 1 || scale > 100 || gpa < 0 || gpa > scale {
			return fieldError{"Enter a GPA between 0 and its scale."}
		}
		p.GPA, p.GPAScale = &gpa, &scale
	} else if p.GPAScale != nil {
		p.GPAScale = nil
	}
	return nil
}

func round2(f float64) float64 { return math.Round(f*100) / 100 }

func dedupeFold(items []string) []string {
	out := make([]string, 0, len(items))
	seen := map[string]bool{}
	for _, item := range items {
		key := strings.ToLower(item)
		if item == "" || seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, item)
	}
	return out
}

func onlyValues(items []string, allowed []string) []string {
	out := make([]string, 0, len(items))
	for _, item := range items {
		item = strings.ToLower(strings.TrimSpace(item))
		for _, v := range allowed {
			if item == v && !containsFold(out, v) {
				out = append(out, v)
			}
		}
	}
	return out
}

// keepOmittedPreferenceFields mirrors keepOmittedProfileFields for apply
// preferences.
func keepOmittedPreferenceFields(body *ApplyPreferences, stored ApplyPreferences, sent map[string]json.RawMessage) {
	for _, key := range preferenceExtraKeys {
		if _, ok := sent[key]; ok {
			continue
		}
		switch key {
		case "experienceLevels":
			body.ExperienceLevels = stored.ExperienceLevels
		case "jobTypes":
			body.JobTypes = stored.JobTypes
		case "contractTypes":
			body.ContractTypes = stored.ContractTypes
		case "industries":
			body.Industries = stored.Industries
		case "radiusKm":
			body.RadiusKm = stored.RadiusKm
		case "minSalary":
			body.MinSalary = stored.MinSalary
		case "minHourlyRate":
			body.MinHourlyRate = stored.MinHourlyRate
		case "salaryCurrency":
			body.SalaryCurrency = stored.SalaryCurrency
		case "weeklyGoal":
			body.WeeklyGoal = stored.WeeklyGoal
		case "locationPrefs":
			body.LocationPrefs = stored.LocationPrefs
		}
	}
}

// normalizePreferenceFields bounds the migration 405 preferences and mirrors
// the place names into the legacy locations list.
func normalizePreferenceFields(p *ApplyPreferences) error {
	p.ExperienceLevels = onlyValues(p.ExperienceLevels, experienceLevelValues)
	p.JobTypes = onlyValues(p.JobTypes, jobTypeValues)
	p.ContractTypes = onlyValues(p.ContractTypes, contractTypeValues)
	p.Industries = dedupeFold(clampSlice(p.Industries, maxIndustries, 60))
	places := make([]LocationPref, 0, len(p.LocationPrefs))
	seen := map[string]bool{}
	for _, place := range p.LocationPrefs {
		place.Name = clampLen(strings.TrimSpace(place.Name), maxPrefItemLen)
		key := strings.ToLower(place.Name)
		if place.Name == "" || seen[key] {
			continue
		}
		seen[key] = true
		place.Modes = onlyValues(place.Modes, workModeValues)
		if place.Lat == nil || place.Lng == nil || math.Abs(*place.Lat) > 90 || math.Abs(*place.Lng) > 180 {
			place.Lat, place.Lng = nil, nil
		}
		places = append(places, place)
		if len(places) == maxLocationPrefs {
			break
		}
	}
	p.LocationPrefs = places
	p.Locations = make([]string, len(places))
	for i, place := range places {
		p.Locations[i] = place.Name
	}
	if p.RadiusKm != nil {
		r := min(max(*p.RadiusKm, minRadiusKm), maxRadiusK)
		p.RadiusKm = &r
	}
	if p.MinSalary != nil && (*p.MinSalary < 0 || *p.MinSalary > maxSalaryValue) {
		return fieldError{"Enter a minimum salary between 0 and 10,000,000."}
	}
	if p.MinHourlyRate != nil && (*p.MinHourlyRate < 0 || *p.MinHourlyRate > 10_000) {
		return fieldError{"Enter a minimum hourly rate between 0 and 10,000."}
	}
	if p.WeeklyGoal <= 0 {
		p.WeeklyGoal = 10
	} else if p.WeeklyGoal > 200 {
		p.WeeklyGoal = 200
	}
	p.SalaryCurrency = strings.ToUpper(strings.TrimSpace(p.SalaryCurrency))
	if p.SalaryCurrency == "" {
		p.SalaryCurrency = "USD"
	}
	if !payCurrencies[p.SalaryCurrency] {
		return fieldError{"Pick a currency from the list."}
	}
	fillPreferenceDefaults(p)
	return nil
}

// extensionExtraKeys are the vault's server/extension-owned extra keys (the Job
// Companion's active résumé choice and Parse-Once resume enrichment metadata).
// The web panel sends back the extra object it loaded, so a save from a tab
// opened earlier would undo newer server/extension updates; stored values win.
var extensionExtraKeys = []string{"activeResumeId", "activeResumeVariantId", resumeEnrichmentExtraKey}

// validProfileExtra accepts an omitted or null extra, or a JSON object; the
// vault merges extension keys into it, so a string or array would be dropped.
func validProfileExtra(raw json.RawMessage) bool {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || string(trimmed) == "null" {
		return true
	}
	var object map[string]json.RawMessage
	return trimmed[0] == '{' && json.Unmarshal(trimmed, &object) == nil
}

func keepExtensionExtra(body, stored *ApplicantProfile) {
	var storedExtra map[string]json.RawMessage
	if stored != nil && len(stored.Extra) > 0 {
		_ = json.Unmarshal(stored.Extra, &storedExtra)
	}
	var extra map[string]json.RawMessage
	if len(body.Extra) > 0 {
		if json.Unmarshal(body.Extra, &extra) != nil {
			return
		}
	}
	changed := false
	for _, key := range extensionExtraKeys {
		storedValue, kept := storedExtra[key]
		sentValue, sent := extra[key]
		switch {
		case kept && (!sent || string(sentValue) != string(storedValue)):
			if extra == nil {
				extra = map[string]json.RawMessage{}
			}
			extra[key] = storedValue
			changed = true
		case !kept && sent:
			delete(extra, key)
			changed = true
		}
	}
	if !changed {
		return
	}
	if encoded, err := json.Marshal(extra); err == nil {
		body.Extra = encoded
	}
}

func industryMatches(wanted []string, industry string) bool {
	industry = strings.ToLower(strings.TrimSpace(industry))
	for _, w := range wanted {
		w = strings.ToLower(strings.TrimSpace(w))
		if w != "" && (strings.Contains(industry, w) || strings.Contains(w, industry)) {
			return true
		}
	}
	return false
}

func matchesHourlyAndContractPrefs(job JobSummary, prefs ApplyPreferences) bool {
	if len(prefs.ContractTypes) > 0 && job.ContractType != "" && !containsFold(prefs.ContractTypes, job.ContractType) {
		return false
	}
	if prefs.MinHourlyRate != nil && *prefs.MinHourlyRate > 0 && strings.EqualFold(job.SalaryCurrency, prefs.SalaryCurrency) {
		if job.CompUnit == "hour" && job.CompMax != nil && *job.CompMax < *prefs.MinHourlyRate {
			return false
		}
		if job.CompUnit != "hour" && job.SalaryMax != nil && *job.SalaryMax < (*prefs.MinHourlyRate*annualWorkHours) {
			return false
		}
	}
	return true
}

type createRoleRequest struct {
	Name          string   `json:"name"`
	Titles        []string `json:"titles"`
	JobTypes      []string `json:"jobTypes"`
	ContractTypes []string `json:"contractTypes"`
	RemotePref    string   `json:"remotePref"`
	MinSalary     *int     `json:"minSalary"`
	MinHourlyRate *int     `json:"minHourlyRate"`
	ResumeID      string   `json:"resumeId"`
	CopyFrom      string   `json:"copyFrom"`
	Copy          []string `json:"copy"`
}

func applyCreateRoleOverrides(t *RoleTargeting, titles, jobTypes, contractTypes []string, remotePref string, minSalary, minHourlyRate *int) {
	if len(titles) > 0 {
		t.Titles = titles
	}
	if len(jobTypes) > 0 {
		t.JobTypes = jobTypes
	}
	if len(contractTypes) > 0 {
		t.ContractTypes = contractTypes
	}
	if remotePref != "" {
		t.RemotePref = remotePref
	}
	if minSalary != nil {
		t.MinSalary = minSalary
	}
	if minHourlyRate != nil {
		t.MinHourlyRate = minHourlyRate
	}
}
