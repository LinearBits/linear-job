package ingest

import "testing"

func TestDeriveContractType(t *testing.T) {
	cases := []struct {
		name        string
		hint        string
		title       string
		description string
		want        string
	}{
		{name: "w2 contract", hint: "", title: "Senior Go Engineer (W2 Contract)", description: "", want: "w2"},
		{name: "c2c corp to corp", hint: "", title: "Staff Backend Consultant", description: "Open to corp-to-corp (C2C) engagement", want: "c2c"},
		{name: "1099 independent", hint: "", title: "React Contractor", description: "1099 independent contractor billing hourly", want: "1099"},
		{name: "contract to hire", hint: "", title: "Platform Engineer", description: "6-month contract-to-hire opportunity", want: "contract_to_hire"},
		{name: "fractional", hint: "", title: "Fractional CTO / Staff Architect", description: "15 hrs/week", want: "fractional"},
		{name: "freelance", hint: "", title: "Freelance TypeScript Developer", description: "Flexible project work", want: "freelance"},
		{name: "standard full time", hint: "Full-time", title: "Software Engineer", description: "Full benefits, 401k", want: ""},
		{name: "product mentions 1099", hint: "Full-time", title: "Backend Engineer, Tax", description: "We automate 1099 filing for small businesses.", want: ""},
		{name: "c2c marketplace", hint: "", title: "Senior Product Engineer", description: "Build our C2C marketplace and freelancer payouts.", want: ""},
		{name: "c2c in title", hint: "", title: "Java Developer (C2C)", description: "Long-term engagement", want: "c2c"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := DeriveContractType(tc.hint, tc.title, tc.description); got != tc.want {
				t.Fatalf("DeriveContractType(%q, %q, %q) = %q, want %q", tc.hint, tc.title, tc.description, got, tc.want)
			}
		})
	}
}

func TestDeriveEmploymentTypeFractional(t *testing.T) {
	if got := DeriveEmploymentType("", "Fractional Engineering Lead", "10-15 hours per week"); got != "contract" {
		t.Fatalf("expected contract for fractional role, got %q", got)
	}
}
