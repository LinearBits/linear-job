package resume

import (
	"encoding/json"
	"testing"
)

// A PDF of a typical one-page résumé: a contact line split by middots, each
// role's dates and city on the line under its header, education on one line.
const zoeResumeText = `Zoë Ångström-Núñez
Senior Backend Engineer · München, Germany · zoe.angstrom@example.com · +49 151 2345 6789 ·
linkedin.com/in/zoe-example
Summary
Backend engineer with 9 years building distributed APIs in Go and Java. Led a 6-person team that cut p99
latency by 43% across a payments platform serving 12M requests/day.
Experience
Staff Software Engineer — Fintech Example GmbH
Jan 2021 – Present · Berlin
Designed an event-sourced ledger in Go handling 4,000 TPS with exactly-once settlement.
Reduced p99 latency from 820ms to 465ms by introducing read replicas and request coalescing.
Senior Software Engineer — Logistics Example AG
Mar 2017 – Dec 2020 · Hamburg
Migrated 40 services from VMs to Kubernetes with zero downtime.
Education
M.Sc. Computer Science — Technische Universität München, 2016
Skills
Go, Java, Kotlin, PostgreSQL`

func TestBasicMappingReadsAPdfStyleResume(t *testing.T) {
	raw, err := BasicMappingFromText(zoeResumeText, "zoe")
	if err != nil {
		t.Fatal(err)
	}
	var m Mapping
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	c := m.Contact
	if c.Name != "Zoë Ångström-Núñez" || c.Headline != "Senior Backend Engineer" {
		t.Fatalf("name/headline = %q / %q", c.Name, c.Headline)
	}
	if c.Phone != "+49 151 2345 6789" {
		t.Fatalf("phone = %q", c.Phone)
	}
	if c.Location != "München, Germany" {
		t.Fatalf("location = %q", c.Location)
	}
	if len(m.Experience) != 2 {
		t.Fatalf("experience = %d entries, want 2: %+v", len(m.Experience), m.Experience)
	}
	first := m.Experience[0]
	if first.Role != "Staff Software Engineer" || first.Company != "Fintech Example GmbH" ||
		first.Start != "Jan 2021" || first.End != "Present" || first.Location != "Berlin" || len(first.Bullets) != 2 {
		t.Fatalf("first entry = %+v", first)
	}
	if m.Experience[1].Location != "Hamburg" || m.Experience[1].Start != "Mar 2017" {
		t.Fatalf("second entry = %+v", m.Experience[1])
	}
	if len(m.Education) != 1 {
		t.Fatalf("education = %+v", m.Education)
	}
	edu := m.Education[0]
	if edu.Degree != "M.Sc. Computer Science" || edu.School != "Technische Universität München" || edu.End != "2016" {
		t.Fatalf("education = %+v", edu)
	}
	want := "Backend engineer with 9 years building distributed APIs in Go and Java. Led a 6-person team that cut p99 latency by 43% across a payments platform serving 12M requests/day."
	if m.Summary != want {
		t.Fatalf("summary = %q", m.Summary)
	}
}

func TestPickLocationIgnoresListsAndRoles(t *testing.T) {
	cases := map[string]string{
		"Jane Doe\nAustin, TX":                           "Austin, TX",
		"Jane Doe\nGo, Java, SQL":                        "",
		"Jane Doe\nStaff Engineer, Platform":             "",
		"Jane Doe\nRemote · jane@example.com":            "Remote",
		"Jane Doe\njane@example.com | São Paulo, Brazil": "São Paulo, Brazil",
	}
	for header, want := range cases {
		if got := pickLocation(header, "Jane Doe"); got != want {
			t.Errorf("pickLocation(%q) = %q, want %q", header, got, want)
		}
	}
}

func TestExtractPhoneReadsInternationalGroupings(t *testing.T) {
	cases := map[string]string{
		"call +44 20 7946 0958 today": "+44 20 7946 0958",
		"+1 (555) 123-4567":           "+1 (555) 123-4567",
		"2015 - 2019":                 "",
		"+49 12":                      "",
	}
	for in, want := range cases {
		if got := extractPhone(in); got != want {
			t.Errorf("extractPhone(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestPickLocationSkipsNamesCredentialsAndNonRegions(t *testing.T) {
	cases := []struct{ header, name, want string }{
		{"Jane Doe, MBA\njane@example.com", "Jane Doe, MBA", ""},
		{"John Smith, CPA\nAustin, TX", "John Smith, CPA", "Austin, TX"},
		{"Jane Doe, MD\nBaltimore, Maryland", "Jane Doe, MD", "Baltimore, Maryland"},
		{"Ana Lima\nRegistered Nurse, ICU", "Ana Lima", ""},
		{"Ana Lima\nRegistered Nurse · São Paulo, Brazil", "Ana Lima", "São Paulo, Brazil"},
		{"Ana Lima\nToronto, Ontario", "Ana Lima", "Toronto, Ontario"},
		{"Ana Lima\nBuilt things, Shipped", "Ana Lima", ""},
	}
	for _, c := range cases {
		if got := pickLocation(c.header, c.name); got != c.want {
			t.Errorf("pickLocation(%q) = %q, want %q", c.header, got, c.want)
		}
	}
}

func TestEducationTrailingDatesKeepTheDegreeWhole(t *testing.T) {
	cases := []struct{ line, degree, school, end string }{
		{"B.S. Nursing, May 2018 — University of Texas", "B.S. Nursing", "University of Texas", "May 2018"},
		{"University of Texas — B.S. Nursing (Expected May 2025)", "B.S. Nursing", "University of Texas", "May 2025"},
		{"M.Sc. Computer Science — TU München, Class of 2016", "M.Sc. Computer Science", "TU München", "2016"},
		{"M.Sc. Computer Science — Technische Universität München, 2016", "M.Sc. Computer Science", "Technische Universität München", "2016"},
	}
	for _, c := range cases {
		got := parseEducationSection(c.line)
		if len(got) != 1 {
			t.Fatalf("%q: %d entries", c.line, len(got))
		}
		e := got[0]
		if e.Degree != c.degree || e.School != c.school || e.End != c.end {
			t.Errorf("%q: degree=%q school=%q end=%q, want %q / %q / %q", c.line, e.Degree, e.School, e.End, c.degree, c.school, c.end)
		}
	}
}

func TestExperienceLocationIsAPlaceNotAnEmploymentTypeOrPhrase(t *testing.T) {
	cases := []struct{ block, location string }{
		{"Software Engineer | Google | Full-time\n- Built search", ""},
		{"Software Engineer | Google | Zürich\n- Built search", "Zürich"},
		{"Software Engineer — Google\nJan 2020 – Present · San Francisco, CA\n- Built search", "San Francisco, CA"},
		{"Software Engineer — Google\n• Led migration 2019 – 2021\n- Built search", ""},
		{"Software Engineer — Google\nJan 2020 – Present · Contract\n- Built search", ""},
		{"Software Engineer — Google\nJan 2020 – Present · Rio de Janeiro\n- Built search", "Rio de Janeiro"},
	}
	for _, c := range cases {
		exp, ok := parseExperienceBlock(c.block)
		if !ok {
			t.Fatalf("%q: not parsed", c.block)
		}
		if exp.Location != c.location {
			t.Errorf("%q: location = %q, want %q", c.block, exp.Location, c.location)
		}
	}
	// A bullet that mentions dates stays a bullet.
	exp, _ := parseExperienceBlock("Software Engineer — Google\n• Led migration 2019 – 2021\n• Built search")
	if len(exp.Bullets) != 2 || exp.Bullets[0].Text != "Led migration 2019 – 2021" {
		t.Errorf("bullets = %+v", exp.Bullets)
	}
}
