package policyrules

import (
	"slices"
	"strings"
	"testing"
)

var fullScope = strings.Repeat("Build and operate payment services in Go with a small team. ", 12)

func TestHealthFlags(t *testing.T) {
	cases := []struct {
		name string
		in   HealthInput
		want []string
	}{
		{"healthy full posting", HealthInput{Description: fullScope, FullText: true, PayDisclosed: true}, nil},
		{"pay undisclosed only on full text", HealthInput{Description: fullScope, FullText: true}, []string{"pay_undisclosed"}},
		{"feed summary skips pay and thin rules", HealthInput{Description: "Short summary."}, nil},
		{"thin full posting", HealthInput{Description: "Join us. Great team.", FullText: true, PayDisclosed: true}, []string{"vague_scope"}},
		{"buzzwords", HealthInput{Description: "We want a rockstar coder.", PayDisclosed: true}, []string{"vague_scope"}},
		{"talent pool", HealthInput{Description: "Join our talent pool for future opportunities."}, []string{"evergreen_pool"}},
		{"staffing in company name", HealthInput{Company: "Acme Staffing Agency", Description: "Contract role."}, []string{"third_party_recruiter"}},
		{"reposted in the head", HealthInput{Description: "Reposted 3 days ago. " + fullScope, FullText: true, PayDisclosed: true}, []string{"reposted"}},
		{"reposted past the head is ignored", HealthInput{Description: fullScope + " reposted", FullText: true, PayDisclosed: true}, nil},
	}
	for _, tc := range cases {
		if got := HealthFlags(tc.in); !slices.Equal(got, tc.want) {
			t.Errorf("%s: HealthFlags = %v, want %v", tc.name, got, tc.want)
		}
	}
}

func TestScamFlags(t *testing.T) {
	cases := []struct {
		text string
		want []string
	}{
		{"You must pay a training fee upfront before starting.", []string{"scam_payment"}},
		{"We will mail you a check. Deposit the check and send the balance to our vendor.", []string{"scam_check"}},
		{"Offers depend on a background check and we send the contract after it clears.", nil},
		{"Please send your SSN and bank account details to apply.", []string{"scam_identity"}},
		{"The interview will be held on Telegram.", []string{"scam_chat"}},
		{"We never ask candidates to pay a fee upfront. Beware of scams.", nil},
		{"Equipment fee is required. Interview via WhatsApp.", []string{"scam_payment", "scam_chat"}},
		{"You must pay $50 to secure your interview slot.", []string{"scam_payment"}},
		{"Please purchase gift cards for the onboarding kit.", []string{"scam_payment"}},
		{"We will send you a check for $2,500 to buy your home office setup.", []string{"scam_check"}},
		{"Please send your CV and portfolio; full training provided.", nil},
		{"You will purchase lab equipment and manage vendor relationships.", nil},
		{"You will manage a $2M budget and send weekly reports.", nil},
		{"Check out our engineering blog and send us your best pull request.", nil},
		{"Please check in at reception and return your visitor badge.", nil},
		{"Engineers check code into the monorepo and transfer ownership on rotation.", nil},
		{"Cash bonus eligible; check our benefits page before you send questions.", nil},
	}
	for _, tc := range cases {
		if got := ScamFlags(tc.text); !slices.Equal(got, tc.want) {
			t.Errorf("ScamFlags(%q) = %v, want %v", tc.text, got, tc.want)
		}
	}
}

func TestScores(t *testing.T) {
	if got := FlagScore([]string{"evergreen_pool", "evergreen_pool", "scam_chat", "unknown"}); got != 49 {
		t.Errorf("FlagScore = %d, want 49 (each known flag counted once)", got)
	}
	if got := ReportScore(map[string]int{"closed": 1, "scam": 1}); got != 40 {
		t.Errorf("ReportScore = %d, want 40", got)
	}
	if got := ReportScore(map[string]int{"scam": 1}); got != 0 {
		t.Errorf("one member's report moved the score by %d", got)
	}
	if got := ReportScore(map[string]int{"ghost": ReportedFlagThreshold}); got != 15*ReportedFlagThreshold {
		t.Errorf("ReportScore at the threshold = %d", got)
	}
	if got := ReportScore(map[string]int{"scam": 5}); got != ReportScoreCap {
		t.Errorf("ReportScore is capped: got %d", got)
	}
	for _, flag := range []string{"reposted", "scam_identity", FlagUserReported} {
		if !KnownFlag(flag) {
			t.Errorf("KnownFlag(%q) = false", flag)
		}
	}
	if KnownFlag("stale_posting") {
		t.Error("age flags are not stored risk flags")
	}
}
