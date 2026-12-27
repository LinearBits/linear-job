package jobs

import "testing"

func TestCommonEmployerWordings(t *testing.T) {
	home := func() ApplicantProfile {
		return ApplicantProfile{
			FullName: "Jordan Rivera", Location: "Austin, TX", City: "Austin", Region: "TX", Country: "United States",
			PostalCode: "78701", WorkAuthorized: boolValue(true), NeedsSponsorship: boolValue(false),
		}
	}
	yesNoOptions := []string{"Yes", "No"}
	cases := []struct {
		label   string
		options []string
		want    string
	}{
		{"Will you now or in the future require immigration sponsorship to work for Acme?", yesNoOptions, "No"},
		{"Will you now or in the future require Acme to commence (“sponsor”) an immigration case in order to employ you?", yesNoOptions, "No"},
		{"Do you now or in the future require immigration support or visa sponsorship to continue working in the United States?", yesNoOptions, "No"},
		{"Will you require Acme to sponsor you for a work permit for working in Ireland?", yesNoOptions, ""},
		{"Will you now or in the future require sponsorship to work in Canada?", yesNoOptions, ""},
		{"Do you need relocation or visa sponsorship?", yesNoOptions, ""},
		{"Are you legally work authorized to work in the US?", yesNoOptions, "Yes"},
		{"Are you legally entitled to work in Canada?", yesNoOptions, ""},
		{"Are you authorized to work in the stated location of this role?", yesNoOptions, "Yes"},
		{"What country are you based in?", []string{"Brazil", "Canada", "USA", "Other"}, "USA"},
		{"What is your current country of residence?", []string{"United Kingdom", "United States of America"}, "United States of America"},
		{"Please select the country where you currently reside.", []string{"UK", "US"}, "US"},
		{"What U.S State do you currently reside in?", []string{"California", "Texas"}, "Texas"},
		{"What city and state are you located in?", nil, "Austin, TX"},
		{"Please provide the zip code of your primary residence.", nil, "78701"},
		{"What is your legal first name?", nil, "Jordan"},
	}
	for _, c := range cases {
		vault := home()
		got, ok := answerFromProfile(aiQuestion{Label: c.label, Options: c.options}, &vault, "")
		if ok {
			got = pickOption(got, c.options)
		}
		if got != c.want {
			t.Errorf("%q = %q, want %q", c.label, got, c.want)
		}
	}
}

func TestStateBeforeCountryInOptions(t *testing.T) {
	if got := pickOption("CA", []string{"Canada", "California"}); got != "California" {
		t.Errorf("CA = %q", got)
	}
	if got := pickOption("Texas", []string{"Utah", "Vermont"}); got != "" {
		t.Errorf("a missing state picked %q", got)
	}
}

func TestResidenceIsNeverDrafted(t *testing.T) {
	for _, label := range []string{"Zip Code of Residence:", "Address Line 1", "Province/State", "From where do you intend to work?",
		"What city and state are you located in?", "If located in the US, in what city and state do you reside?", "Chosen Name"} {
		if canDraftAIApplyQuestion(aiQuestion{Label: label, Type: "text"}) {
			t.Errorf("%q would be written by the AI", label)
		}
	}
	for _, label := range []string{"How do you address technical debt?", "Describe a state machine you built", "Why do you want to join Acme?"} {
		if !canDraftAIApplyQuestion(aiQuestion{Label: label, Type: "textarea"}) {
			t.Errorf("%q should still be drafted", label)
		}
	}
}

func TestOneSavedAnswerForHowDidYouHear(t *testing.T) {
	saved := []Answer{{Question: "How did you hear about this opportunity?", Answer: "LinkedIn"}}
	index, library := indexExactAnswers(saved), indexAnswerLibrary(saved)
	for _, label := range []string{"How did you hear about Acme?", "How did you first learn about Acme as an employer?"} {
		q := aiQuestion{Label: label}
		if got, ok := exactAnswerFromIndex(q, index); !ok || got != "LinkedIn" {
			t.Errorf("%q = %q, %v", label, got, ok)
		}
		if got, ok := library.lookup(q); !ok || got != "LinkedIn" {
			t.Errorf("library %q = %q, %v", label, got, ok)
		}
	}
	for _, label := range []string{"How did you hear that the project was late?", "Where did you hear about this job?"} {
		if _, ok := exactAnswerFromIndex(aiQuestion{Label: label}, index); ok {
			t.Errorf("%q took the saved answer", label)
		}
	}
}
