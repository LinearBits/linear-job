package resume

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestBasicMappingFromText_sections(t *testing.T) {
	raw := `Morgan Example
morgan@example.com | +1 (202) 555-0147 | linkedin.com/in/morgan-example
Austin, TX

SUMMARY
Senior Software Engineer | Go, Distributed Systems & Data Engineering

SKILLS
Go, PostgreSQL, Kafka, AWS, Docker, Kubernetes

EXPERIENCE
Senior Software Engineer — LinearBits | Jan 2022 - Present
• Built distributed job pipeline in Go
• Reduced apply latency by 40%

Software Engineer — Acme Corp | Mar 2019 - Dec 2021
• Owned payments microservice

EDUCATION
University of Example
B.S. Computer Science | 2015 - 2019
`

	rawJSON, err := BasicMappingFromText(raw, "Ahmed_Abdelmaaboud_Go")
	if err != nil {
		t.Fatal(err)
	}
	var m Mapping
	if err := json.Unmarshal(rawJSON, &m); err != nil {
		t.Fatal(err)
	}
	if m.Contact.Name != "Morgan Example" {
		t.Fatalf("name = %q", m.Contact.Name)
	}
	if m.Contact.Email != "morgan@example.com" {
		t.Fatalf("email = %q", m.Contact.Email)
	}
	if m.Contact.Phone == "" {
		t.Fatal("expected phone")
	}
	if strings.Contains(m.Contact.Phone, "2015") {
		t.Fatalf("phone captured education years: %q", m.Contact.Phone)
	}
	if len(m.Contact.Links) == 0 {
		t.Fatal("expected links")
	}
	if !containsSkill(m.Skills, "Go") || !containsSkill(m.Skills, "Kafka") {
		t.Fatalf("skills = %+v", m.Skills)
	}
	for _, skill := range m.Skills {
		if len(skill.Tags) != 0 {
			t.Fatalf("expected empty skill tags (no lowercase-name clone), got %+v", skill)
		}
	}
	if len(m.Experience) < 2 {
		t.Fatalf("experience count = %d", len(m.Experience))
	}
	if m.Experience[0].Role == "" || m.Experience[0].Company == "" {
		t.Fatalf("first exp = %+v", m.Experience[0])
	}
	if len(m.Experience[0].Bullets) == 0 {
		t.Fatal("expected bullets")
	}
	if len(m.Education) == 0 || m.Education[0].School == "" {
		t.Fatalf("education = %+v", m.Education)
	}
	if m.Summary == "" {
		t.Fatal("expected summary")
	}
}

func TestBasicMappingFromText_phoneFalsePositives(t *testing.T) {
	raw := `Jane Doe
jane@example.com

EDUCATION
State University
B.S. Computer Science | 2015 - 2019

EXPERIENCE
Engineer — Acme
• Scaled to 1000000 users
• Employee #1045823
• Shipments via 78701-1234 warehouse
`
	rawJSON, err := BasicMappingFromText(raw, "Jane_Doe")
	if err != nil {
		t.Fatal(err)
	}
	var m Mapping
	if err := json.Unmarshal(rawJSON, &m); err != nil {
		t.Fatal(err)
	}
	if m.Contact.Phone != "" {
		t.Fatalf("expected no phone, got %q", m.Contact.Phone)
	}
}

func TestBasicMappingFromText_emptyStillValid(t *testing.T) {
	rawJSON, err := BasicMappingFromText("just some notes", "My Resume")
	if err != nil {
		t.Fatal(err)
	}
	var m Mapping
	if err := json.Unmarshal(rawJSON, &m); err != nil {
		t.Fatal(err)
	}
	if m.Skills == nil || m.Experience == nil {
		t.Fatal("expected empty slices, not nil")
	}
}

func TestTruncateRunes(t *testing.T) {
	got := truncateRunes("résumé"+strings.Repeat("x", 20), 6)
	if got != "résumé" {
		t.Fatalf("got %q", got)
	}
}

func containsSkill(skills []Skill, name string) bool {
	for _, s := range skills {
		if s.Name == name {
			return true
		}
	}
	return false
}

func TestParseExperienceBlockDropsTheBracketsAroundADateRange(t *testing.T) {
	cases := map[string]struct{ role, company, start, end string }{
		"Senior Software Engineer — Northwind Payments (2021 – Present)": {
			"Senior Software Engineer", "Northwind Payments", "2021", "Present",
		},
		"Software Engineer — Contoso Cloud [2018 - 2021]": {
			"Software Engineer", "Contoso Cloud", "2018", "2021",
		},
		"Backend Engineer @ Fabrikam (Remote), 2016 – 2018": {
			"Backend Engineer", "Fabrikam (Remote)", "2016", "2018",
		},
	}
	for header, want := range cases {
		exp, ok := parseExperienceBlock(header + "\n- Shipped things.")
		if !ok {
			t.Fatalf("%q: not parsed", header)
		}
		if exp.Role != want.role || exp.Company != want.company {
			t.Errorf("%q: role=%q company=%q, want %q / %q", header, exp.Role, exp.Company, want.role, want.company)
		}
		if exp.Start != want.start || exp.End != want.end {
			t.Errorf("%q: dates %q–%q, want %q–%q", header, exp.Start, exp.End, want.start, want.end)
		}
	}
}

func TestBasicMappingKeepsHyphenatedRoleWordsTogether(t *testing.T) {
	text := "Morgan Example\nmorgan@example.com\nEXPERIENCE\nSenior Software Engineer (Freelance / Project-Based) 2026 – Present\n- Built a Go platform\nStaff Engineer — Acme Payments | Jan 2021 – Present\n- Led migrations"
	raw, err := BasicMappingFromText(text, "Resume")
	if err != nil {
		t.Fatalf("BasicMappingFromText: %v", err)
	}
	var m struct {
		Experience []struct {
			Role    string `json:"role"`
			Title   string `json:"title"`
			Company string `json:"company"`
		} `json:"experience"`
	}
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	for _, e := range m.Experience {
		if e.Company == "Based)" || strings.HasSuffix(e.Role+e.Title, "(Freelance / Project") {
			t.Fatalf("hyphenated role split into role/company: %+v", m.Experience)
		}
	}
	found := false
	for _, e := range m.Experience {
		if e.Company == "Acme Payments" {
			found = true
		}
	}
	if !found {
		t.Fatalf("spaced em dash should still split role and company: %+v", m.Experience)
	}
}
