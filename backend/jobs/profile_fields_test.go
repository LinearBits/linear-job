package jobs

import (
	"encoding/json"
	"errors"
	"testing"
	"time"
)

func intPtr(v int) *int           { return &v }
func floatPtr(v float64) *float64 { return &v }
func boolValue(v bool) *bool      { return &v }
func sentKeys(raw string) map[string]json.RawMessage {
	var m map[string]json.RawMessage
	_ = json.Unmarshal([]byte(raw), &m)
	return m
}

var fieldNow = time.Date(2026, 11, 15, 12, 0, 0, 0, time.UTC)

func TestNormalizeProfileFields(t *testing.T) {
	p := ApplicantProfile{
		EmploymentStatus: "employed", StartMode: "date", StartDate: "2027-01-04",
		DateOfBirth: "1990-05-01", PostalCode: "  94107  ", CompCurrency: "eur",
		AuthorizedCountries: []string{"UK", "uk", "", "Canada"}, GPA: floatPtr(3.856),
	}
	if err := normalizeProfileFields(&p, fieldNow); err != nil {
		t.Fatal(err)
	}
	if p.PostalCode != "94107" || p.CompCurrency != "EUR" || *p.GPA != 3.86 || *p.GPAScale != 4 {
		t.Fatalf("normalized = %+v", p)
	}
	if len(p.AuthorizedCountries) != 2 {
		t.Fatalf("countries = %v", p.AuthorizedCountries)
	}

	asap := ApplicantProfile{StartMode: "asap", StartDate: "2027-01-04", GPAScale: floatPtr(4)}
	if err := normalizeProfileFields(&asap, fieldNow); err != nil || asap.StartDate != "" || asap.GPAScale != nil {
		t.Fatalf("asap = %+v, %v", asap, err)
	}

	bad := []ApplicantProfile{
		{EmploymentStatus: "retired"},
		{StartMode: "later"},
		{StartMode: "date", StartDate: "soon"},
		{StartMode: "date", StartDate: "2031-01-01"},
		{DateOfBirth: "2020-01-01"},
		{DateOfBirth: "1850-01-01"},
		{CompCurrency: "BTC"},
		{CurrentSalary: intPtr(-1)},
		{GPA: floatPtr(4.5), GPAScale: floatPtr(4)},
	}
	for i, b := range bad {
		if err := normalizeProfileFields(&b, fieldNow); !errors.Is(err, errInvalidProfileField) {
			t.Errorf("case %d: err = %v, want invalid field", i, err)
		}
	}
}

func TestStartDateWindowCountsWholeDays(t *testing.T) {
	// Mid-afternoon: the earliest date the form offers (a year ago today) was
	// refused when the bound kept the time of day.
	afternoon := time.Date(2026, 11, 18, 15, 30, 0, 0, time.UTC)
	// Evening in Los Angeles is already tomorrow on the UTC calendar the form uses.
	losAngeles := time.FixedZone("PST", -8*60*60)
	evening := time.Date(2026, 11, 18, 20, 0, 0, 0, losAngeles)
	for _, tc := range []struct {
		now   time.Time
		start string
		ok    bool
	}{
		{afternoon, "2025-11-18", true},
		{afternoon, "2025-11-17", false},
		{afternoon, "2029-11-18", true},
		{afternoon, "2029-11-19", false},
		{evening, "2025-11-19", true},
		{evening, "2025-11-18", false},
		{evening, "2029-11-19", true},
	} {
		p := ApplicantProfile{StartMode: "date", StartDate: tc.start}
		err := normalizeProfileFields(&p, tc.now)
		if (err == nil) != tc.ok {
			t.Errorf("now %s, start %s: err = %v, want ok=%v", tc.now.Format(time.RFC3339), tc.start, err, tc.ok)
		}
	}
}

func TestKeepOmittedProfileFields(t *testing.T) {
	stored := &ApplicantProfile{City: "Austin", DateOfBirth: "1990-05-01", DriversLicense: boolValue(true), GPA: floatPtr(3.5)}
	body := ApplicantProfile{City: "Dallas"}
	keepOmittedProfileFields(&body, stored, sentKeys(`{"city":"Dallas","fullName":"A"}`))
	if body.City != "Dallas" || body.DateOfBirth != "1990-05-01" || body.DriversLicense == nil || body.GPA == nil {
		t.Fatalf("merged = %+v", body)
	}
	cleared := ApplicantProfile{}
	keepOmittedProfileFields(&cleared, stored, sentKeys(`{"dateOfBirth":"","driversLicense":null}`))
	if cleared.DateOfBirth != "" || cleared.DriversLicense != nil || cleared.City != "Austin" {
		t.Fatalf("explicit clears = %+v", cleared)
	}
}

func TestNormalizePreferenceFields(t *testing.T) {
	p := ApplyPreferences{
		ExperienceLevels: []string{"Senior", "senior", "wizard"},
		JobTypes:         []string{"full_time", "gig"},
		LocationPrefs: []LocationPref{
			{Name: " London ", Modes: []string{"hybrid", "on_site", "moon"}, Lat: floatPtr(51.5), Lng: floatPtr(-0.12)},
			{Name: "london"},
			{Name: "Remote UK", Modes: []string{"remote"}, Lat: floatPtr(200), Lng: floatPtr(0)},
			{Name: ""},
		},
		RadiusKm: intPtr(500), SalaryCurrency: "gbp",
	}
	if err := normalizePreferenceFields(&p); err != nil {
		t.Fatal(err)
	}
	if len(p.ExperienceLevels) != 1 || p.ExperienceLevels[0] != "senior" || len(p.JobTypes) != 1 {
		t.Fatalf("levels/types = %v %v", p.ExperienceLevels, p.JobTypes)
	}
	if len(p.LocationPrefs) != 2 || p.LocationPrefs[0].Name != "London" || len(p.LocationPrefs[0].Modes) != 2 {
		t.Fatalf("places = %+v", p.LocationPrefs)
	}
	if p.LocationPrefs[1].Lat != nil {
		t.Fatal("out-of-range coordinates should be dropped")
	}
	if len(p.Locations) != 2 || p.Locations[1] != "Remote UK" || *p.RadiusKm != 200 || p.SalaryCurrency != "GBP" {
		t.Fatalf("mirror/radius/currency = %v %d %s", p.Locations, *p.RadiusKm, p.SalaryCurrency)
	}
	if err := normalizePreferenceFields(&ApplyPreferences{SalaryCurrency: "XYZ"}); err == nil {
		t.Fatal("unknown currency accepted")
	}
}

func TestKeepOmittedPreferenceFieldsKeepsStoredPlaces(t *testing.T) {
	stored := ApplyPreferences{
		JobTypes:      []string{"contract"},
		LocationPrefs: []LocationPref{{Name: "Berlin", Modes: []string{"on_site"}}, {Name: "Paris"}},
	}
	body := ApplyPreferences{Locations: []string{"Madrid"}}
	keepOmittedPreferenceFields(&body, stored, sentKeys(`{"locations":["Madrid"]}`))
	if len(body.JobTypes) != 1 || len(body.LocationPrefs) != 2 || body.LocationPrefs[0].Name != "Berlin" {
		t.Fatalf("merged = %+v", body)
	}
}

func TestAnswerSavedFacts(t *testing.T) {
	vault := &ApplicantProfile{
		DateOfBirth: "1990-05-01", SecurityClearance: "Secret", Nationality: "Canadian",
		DriversLicense: boolValue(true), EmploymentStatus: "freelance", StartMode: "date", StartDate: "2027-01-04",
		CurrentSalary: intPtr(120000), CompCurrency: "USD", WantsEquity: boolValue(false),
		GPA: floatPtr(3.8), GPAScale: floatPtr(4), City: "Toronto", Location: "Toronto, ON",
		Region: "Ontario", PostalCode: "M5V 2T6", Country: "Canada", AddressLine2: "Unit 4",
		RaceEthnicity: "Asian", SexualOrientation: "Prefer not to say", Transgender: "No",
		AuthorizedCountries: []string{"Canada", "UK"}, WorkAuthorized: boolValue(true),
	}
	cases := []struct {
		label, typ, want string
	}{
		{"Date of birth", "date", "1990-05-01"},
		{"Date of birth", "text", "May 1, 1990"},
		{"Security clearance level", "text", "Secret"},
		{"Do you have an active security clearance?", "radio", "Yes"},
		{"Country of citizenship", "text", "Canadian"},
		{"Do you have a valid driver's license?", "radio", "Yes"},
		{"Are you currently employed?", "radio", "Yes"},
		{"Employment status", "select", "Self-employed"},
		{"When can you start?", "text", "January 4, 2027"},
		{"Earliest start date", "date", "2027-01-04"},
		{"Current salary", "text", "120,000 USD"},
		{"Current base salary", "number", "120000"},
		{"Do you expect equity?", "radio", "No"},
		{"GPA", "text", "3.8"},
		{"GPA scale", "text", "4"},
		{"City", "text", "Toronto"},
		{"State/Province", "text", "Ontario"},
		{"ZIP / Postal code", "text", "M5V 2T6"},
		{"Country", "select", "Canada"},
		{"Address line 2", "text", "Unit 4"},
		{"Race/Ethnicity", "select", "Asian"},
		{"Sexual orientation", "select", "Prefer not to say"},
		{"Are you transgender?", "radio", "No"},
		{"Are you authorized to work in the United Kingdom?", "radio", "Yes"},
		{"Are you legally authorized to work in Canada?", "radio", "Yes"},
	}
	for _, c := range cases {
		got, ok := answerFromProfile(aiQuestion{Label: c.label, Type: c.typ}, vault, "")
		if !ok || got != c.want {
			t.Errorf("%q (%s) = %q, %v; want %q", c.label, c.typ, got, ok, c.want)
		}
	}
	for _, label := range []string{
		"Are you authorized to work in the United States?", // not on the list: left for the candidate
		"Do you certify you hold a security clearance and understand misrepresentation…",
		"What is your date of birth and place of birth?",
	} {
		if got, ok := answerFromProfile(aiQuestion{Label: label, Type: "text"}, vault, ""); ok {
			t.Errorf("%q answered %q; want it left for the candidate", label, got)
		}
	}
	empty := &ApplicantProfile{}
	for _, label := range []string{"Date of birth", "Security clearance", "GPA", "When can you start?"} {
		if got, ok := answerFromProfile(aiQuestion{Label: label, Type: "text"}, empty, ""); ok {
			t.Errorf("%q answered %q from an empty vault", label, got)
		}
	}
}

func TestSniffPhotoType(t *testing.T) {
	png := []byte("\x89PNG\r\n\x1a\n0000000000")
	jpeg := []byte("\xff\xd8\xff\xe0000000000000")
	webp := []byte("RIFF\x00\x00\x00\x00WEBPVP8 ")
	for _, data := range [][]byte{png, jpeg, webp} {
		if _, ok := sniffPhotoType(data); !ok {
			t.Errorf("rejected %q", data[:4])
		}
	}
	if _, ok := sniffPhotoType([]byte("<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>")); ok {
		t.Error("accepted SVG")
	}
}

func TestWorkAuthorizationForCountries(t *testing.T) {
	yes := boolValue(true)
	cases := []struct {
		label     string
		countries []string
		want      string
		ok        bool
	}{
		{"Are you authorized to work in the US?", nil, "", false},
		{"Are you authorized to work in this country?", nil, "Yes", true},
		{"Are you authorized to work in the US?", []string{"United States"}, "Yes", true},
		{"Are you authorized to work in the US?", []string{"Canada"}, "", false},
		{"Are you legally eligible to work for us?", []string{"Canada"}, "Yes", true}, // "us" is a pronoun
		{"Are you authorized to work in this country?", []string{"Canada"}, "Yes", true},
		{"Are you authorized to work in Argentina?", []string{"United States"}, "", false},
		{"Are you authorized to work in Argentina?", nil, "", false},
		{"Are you authorized to work in Latin America?", nil, "", false},
		{"Are you authorized to work in the US and Canada?", []string{"Canada"}, "", false},
		{"Are you authorized to work in the United Kingdom?", []string{"UK"}, "Yes", true},
	}
	for _, c := range cases {
		vault := &ApplicantProfile{WorkAuthorized: yes, AuthorizedCountries: c.countries}
		got, ok := answerFromProfile(aiQuestion{Label: c.label, Type: "radio"}, vault, "")
		if got != c.want || ok != c.ok {
			t.Errorf("%q with %v = %q, %v; want %q, %v", c.label, c.countries, got, ok, c.want, c.ok)
		}
	}
}

func TestWorkAuthorizationAtHome(t *testing.T) {
	const us = "Are you legally authorized to work in the United States?"
	cases := []struct {
		name  string
		vault ApplicantProfile
		label string
		want  string
	}{
		{"home country", ApplicantProfile{WorkAuthorized: boolValue(true), Country: "United States"}, us, "Yes"},
		{"home country code", ApplicantProfile{WorkAuthorized: boolValue(true), Country: "US"}, us, "Yes"},
		{"home from the location", ApplicantProfile{WorkAuthorized: boolValue(true), Location: "Austin, TX"}, us, "Yes"},
		{"country wins over the location", ApplicantProfile{WorkAuthorized: boolValue(true), Country: "Canada", Location: "Austin, TX"}, us, ""},
		{"another country", ApplicantProfile{WorkAuthorized: boolValue(true), Country: "United States"}, "Are you authorized to work in Canada?", ""},
		{"home unknown", ApplicantProfile{WorkAuthorized: boolValue(true), Location: "Remote"}, us, ""},
		{"listed countries win over home", ApplicantProfile{WorkAuthorized: boolValue(true), Country: "United States", AuthorizedCountries: []string{"Canada"}}, us, ""},
		{"not authorized", ApplicantProfile{WorkAuthorized: boolValue(false), Country: "United States"}, us, ""},
		{"not stated", ApplicantProfile{Country: "United States"}, us, ""},
	}
	for _, c := range cases {
		got, ok := answerFromProfile(aiQuestion{Label: c.label, Type: "radio"}, &c.vault, "")
		if got != c.want || ok != (c.want != "") {
			t.Errorf("%s: got %q, %v; want %q", c.name, got, ok, c.want)
		}
	}
}

func TestClearanceAndStartDateAnswers(t *testing.T) {
	for saved, want := range map[string]string{"Secret": "Yes", "TS/SCI": "Yes", "None": "No", "N/A": "No", "Public Trust": "", "Eligible": "", "Expired": ""} {
		got, _ := answerFromProfile(aiQuestion{Label: "Do you have an active security clearance?"}, &ApplicantProfile{SecurityClearance: saved}, "")
		if got != want {
			t.Errorf("clearance %q = %q, want %q", saved, got, want)
		}
	}
	past := &ApplicantProfile{StartMode: "date", StartDate: "2020-01-06"}
	if got, ok := answerFromProfile(aiQuestion{Label: "When can you start?"}, past, ""); ok {
		t.Errorf("past start date answered %q", got)
	}
	licensed := &ApplicantProfile{DriversLicense: boolValue(true)}
	if got, ok := answerFromProfile(aiQuestion{Label: "Do you have a clean driving licence?"}, licensed, ""); ok {
		t.Errorf("clean licence answered %q", got)
	}
}

// normalizeProfileFields trims, bounds and checks the migration 405 fields.
// It returns a fieldError naming the first value it cannot store.
func normalizeProfileFields(p *ApplicantProfile, now time.Time) error {
	return normalizeProfileFieldsKeeping(p, now, "")
}
