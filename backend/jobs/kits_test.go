package jobs

import (
	"strings"
	"testing"
	"time"
)

func TestHeuristicJobHeader(t *testing.T) {
	cases := []struct{ text, title, company, location string }{
		{"Senior Backend Engineer at Acme Corp\nWe build payments.", "Senior Backend Engineer", "Acme Corp", ""},
		{"Job Title: Data Analyst\nCompany: Globex\nLocation: Austin, TX\n\nAbout the role…", "Data Analyst", "Globex", "Austin, TX"},
		{"Staff Engineer\n\nJoin Initech as we grow the platform team.", "Staff Engineer", "Initech", ""},
		{"We are looking for someone who loves clean code and fast feedback loops in a small team.", "", "", ""},
		// LinkedIn pastes open with a section heading; "About Us" and "Join our
		// team" name no company.
		{"About the job\nWe're hiring a platform engineer.", "", "", ""},
		{"Platform Engineer\nAbout Us: we build tools.\nJoin our team as a lead.", "Platform Engineer", "", ""},
		{"Platform Engineer\nAbout Us: we build tools.\nJoin Hooli as a lead.", "Platform Engineer", "Hooli", ""},
	}
	for _, c := range cases {
		got := heuristicJobHeader(c.text)
		if got.Title != c.title || got.Company != c.company || got.Location != c.location {
			t.Errorf("%q → %+v; want %q/%q/%q", c.text[:20], got, c.title, c.company, c.location)
		}
	}
}

func TestPastedJobProblem(t *testing.T) {
	if pastedJobProblem("too short") == "" {
		t.Error("short posting accepted")
	}
	if pastedJobProblem(strings.Repeat("x", maxPastedJobChars+1)) == "" {
		t.Error("huge posting accepted")
	}
	if msg := pastedJobProblem(strings.Repeat("word ", 30)); msg != "" {
		t.Errorf("valid posting rejected: %s", msg)
	}
}

func TestTemplateFollowUp(t *testing.T) {
	applied := time.Date(2026, 11, 3, 0, 0, 0, 0, time.UTC)
	draft := templateFollowUp("Ada King", "Data Analyst", "Globex", &applied)
	if draft.Subject != "Following up on my application for Data Analyst" || draft.UsedAI {
		t.Fatalf("subject = %q", draft.Subject)
	}
	for _, want := range []string{"Hello Globex team,", "on November 3", "Ada King"} {
		if !strings.Contains(draft.Body, want) {
			t.Errorf("body misses %q:\n%s", want, draft.Body)
		}
	}
	if hasUnresolvedTemplateFields(draft.Body) {
		t.Error("template left placeholders")
	}
}

func TestFallbackCoverLetterSpellsSkillsAndSigns(t *testing.T) {
	mapping := []byte(`{"contact":{"name":"Test One"},"skills":[{"name":"PostgreSQL"},{"name":"Kafka"},{"name":"Go"}]}`)
	letter := fallbackExtensionCoverLetter(nil, mapping, "Backend Engineer", "Globex",
		"We need PostgreSQL and Kafka experience to build streaming payments services.", "professional")
	if !strings.Contains(letter, "PostgreSQL") || strings.Contains(letter, "postgresql") || !strings.Contains(letter, " and ") {
		t.Fatalf("skills not spelled as the résumé writes them:\n%s", letter)
	}
	if !strings.HasSuffix(letter, "Sincerely,\nTest One") {
		t.Fatalf("letter not signed with the résumé's name:\n%s", letter)
	}
	// A posting's alias resolves to the résumé's own spelling.
	if got := resumeSkillSpellings([]byte(`{"skills":[{"name":"Postgres"},{"name":"K8s"}]}`), []string{"postgresql", "kubernetes"}); got[0] != "Postgres" {
		t.Fatalf("alias spelling = %q", got)
	}
	if got := joinEnglish([]string{"a", "b", "c"}); got != "a, b and c" {
		t.Fatalf("joinEnglish = %q", got)
	}
}
