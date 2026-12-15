package resume

import "testing"

// A one-line entry splits into degree and school only when one side is the
// school; a degree with its field, grade or year stays one degree.
func TestEducationLineSplitsOnlyAroundASchool(t *testing.T) {
	cases := []struct{ line, degree, school, details, end string }{
		{"Bachelor of Science - Computer Science", "Bachelor of Science - Computer Science", "", "", ""},
		{"B.S. Computer Science | GPA: 3.8", "B.S. Computer Science", "", "GPA: 3.8", ""},
		{"MBA - Finance, 2019", "MBA - Finance", "", "", "2019"},
		{"Stanford University — Master's in Computer Science", "Master's in Computer Science", "Stanford University", "", ""},
		{"Bachelor's in Economics — University of Lagos, 2014", "Bachelor's in Economics", "University of Lagos", "", "2014"},
		{"Masters in Data Science — Columbia University — 2021", "Masters in Data Science", "Columbia University", "", "2021"},
		{"Columbia University, New York, NY — M.S. Data Science, May 2021", "M.S. Data Science", "Columbia University, New York, NY", "", "May 2021"},
		{"M.Sc. Computer Science — TU München, Class of 2016", "M.Sc. Computer Science", "TU München", "", "2016"},
		{"Delhi University | B.Com | 2015 - 2018", "B.Com", "Delhi University", "", "2018"},
		{"Stanford University", "", "Stanford University", "", ""},
	}
	for _, c := range cases {
		got := parseEducationSection(c.line)
		if len(got) != 1 {
			t.Fatalf("%q: %d entries", c.line, len(got))
		}
		e := got[0]
		if e.Degree != c.degree || e.School != c.school || e.Details != c.details || e.End != c.end {
			t.Errorf("%q:\n got degree=%q school=%q details=%q end=%q\nwant degree=%q school=%q details=%q end=%q",
				c.line, e.Degree, e.School, e.Details, e.End, c.degree, c.school, c.details, c.end)
		}
	}
}

// A word that starts like a month ("Marketing", "Decoder") is not a date.
func TestMonthWordsAreNotMonths(t *testing.T) {
	edu := parseEducationSection("B.S. Marketing 2020")
	if len(edu) != 1 || edu[0].Degree != "B.S. Marketing" || edu[0].End != "2020" {
		t.Fatalf("education = %+v", edu)
	}
	m := dateRangeRe.FindStringSubmatch("Marketing 2019 – 2020")
	if len(m) != 3 || m[1] != "2019" || m[2] != "2020" {
		t.Fatalf("date range = %q", m)
	}
	for in, start := range map[string]string{
		"Mar 2019 – Present":   "Mar 2019",
		"Mar. 2019 – Present":  "Mar. 2019",
		"March 2019 – Present": "March 2019",
		"Sept 2019 – Present":  "Sept 2019",
		"Dec 2019 to Jan 2021": "Dec 2019",
	} {
		if m := dateRangeRe.FindStringSubmatch(in); len(m) != 3 || m[1] != start {
			t.Errorf("%q: start = %q, want %q", in, m, start)
		}
	}
	if m := trailYearRe.FindStringSubmatch("B.S. Nursing, May 2018"); len(m) != 2 || m[1] != "May 2018" {
		t.Errorf("trailing date = %q", m)
	}
}

// The line under a header keeps the entry's dates when it also says how the
// job was held or how long it lasted.
func TestDateLineWithEmploymentTypeOrDurationStaysWithItsHeader(t *testing.T) {
	cases := []struct{ body, location string }{
		{"Staff Engineer — Acme\nJan 2021 – Present · Full-time\n- Built the platform", ""},
		{"Staff Engineer — Acme\nJan 2021 – Present (2 yrs)\n- Built the platform", ""},
		{"Staff Engineer — Acme\nJan 2021 – Present · Hybrid\n- Built the platform", ""},
		{"Staff Engineer — Acme\nJan 2021 – Present · 3 yrs 2 mos · Berlin\n- Built the platform", "Berlin"},
	}
	for _, c := range cases {
		exps := parseExperienceSection(c.body)
		if len(exps) != 1 {
			t.Fatalf("%q: %d entries: %+v", c.body, len(exps), exps)
		}
		e := exps[0]
		if e.Company != "Acme" || e.Role != "Staff Engineer" || e.Start != "Jan 2021" || e.End != "Present" ||
			e.Location != c.location || len(e.Bullets) != 1 || e.Bullets[0].Text != "Built the platform" {
			t.Errorf("%q: %+v", c.body, e)
		}
	}
	// A line that only mentions dates in a sentence is still not a date line.
	if _, ok := dateLineRest("Jan 2021 – Present · led the platform team"); ok {
		t.Error("a sentence beside the dates was taken for the entry's date line")
	}
}

func TestLocationReadsPostalCodesAndThreePartPlaces(t *testing.T) {
	cases := map[string]string{
		"Jane Doe\nAustin, TX 78701":                     "Austin, TX",
		"Jane Doe\nToronto, ON M5V 2T6":                  "Toronto, ON",
		"Jane Doe\nHyderabad, Telangana, India":          "Hyderabad, Telangana, India",
		"Jane Doe\nNew York, NY, USA · jane@example.com": "New York, NY, USA",
		"Jane Doe\nGo, Java, SQL":                        "",
		"Jane Doe\nPython, Go, Rust, Java":               "",
		"Jane Doe\nRegistered Nurse, ICU, Texas":         "",
		"Jane Doe\n+1 512 555 0100":                      "",
	}
	for header, want := range cases {
		if got := pickLocation(header, "Jane Doe"); got != want {
			t.Errorf("pickLocation(%q) = %q, want %q", header, got, want)
		}
	}
	exp, ok := parseExperienceBlock("Engineer | Acme | Austin, TX | Jan 2020 – Present\n- Built it")
	if !ok || exp.Location != "Austin, TX" || exp.Start != "Jan 2020" || exp.Company != "Acme" {
		t.Fatalf("experience = %+v", exp)
	}
}

// A dense section (no blank lines) keeps an entry's own date line with it.
func TestDenseSectionsKeepDateLinesWithTheirEntry(t *testing.T) {
	edu := parseEducationSection("Stanford University\nB.S. Computer Science\n2015 – 2019\nMIT\nM.S. EECS\n2019 – 2021")
	if len(edu) != 2 ||
		edu[0].School != "Stanford University" || edu[0].Degree != "B.S. Computer Science" || edu[0].Start != "2015" || edu[0].End != "2019" || edu[0].Details != "" ||
		edu[1].School != "MIT" || edu[1].Degree != "M.S. EECS" || edu[1].Start != "2019" || edu[1].End != "2021" {
		t.Fatalf("three-line education = %+v", edu)
	}
	edu = parseEducationSection("University of Michigan\nB.S. Computer Science | GPA: 3.8\nMay 2018")
	if len(edu) != 1 || edu[0].School != "University of Michigan" || edu[0].End != "May 2018" {
		t.Fatalf("school over degree with a grade = %+v", edu)
	}
	edu = parseEducationSection("2015 – 2019\nStanford University\nB.S. Computer Science\n2019 – 2021\nMIT\nM.S. EECS")
	if len(edu) != 2 || edu[0].School != "Stanford University" || edu[0].End != "2019" || edu[1].School != "MIT" || edu[1].Start != "2019" {
		t.Fatalf("dates-first education = %+v", edu)
	}
	edu = parseEducationSection("B.S. Nursing — University of Texas, 2018\nM.S. Nursing — Duke University, 2021")
	if len(edu) != 2 || edu[0].School != "University of Texas" || edu[1].School != "Duke University" || edu[1].End != "2021" {
		t.Fatalf("one-line entries = %+v", edu)
	}
	// Separated by blank lines, entries are read as they are.
	edu = parseEducationSection("Stanford University\nB.S. Computer Science\n2015 – 2019\n\nMIT\nM.S. EECS, 2021")
	if len(edu) != 2 || edu[1].Degree != "M.S. EECS" || edu[1].End != "2021" {
		t.Fatalf("blank-line education = %+v", edu)
	}

	exps := parseExperienceSection("Software Engineer, Google\nJan 2020 – Present\n- Built search\nAnalyst, Deloitte\nJun 2017 – Dec 2019\n- Audited systems")
	if len(exps) != 2 || exps[0].Start != "Jan 2020" || exps[1].Start != "Jun 2017" || len(exps[0].Bullets) != 1 || len(exps[1].Bullets) != 1 {
		t.Fatalf("role, company over dates = %+v", exps)
	}
	// Dates printed above each header still open each entry.
	exps = parseExperienceSection("Jan 2020 – Present\nSenior Engineer — Acme\n- Built X\nJan 2018 – Dec 2019\nEngineer — Beta\n- Built Y")
	for _, e := range exps {
		if e.Role == "" && e.Company == "" {
			t.Fatalf("dates-first experience made an empty entry: %+v", exps)
		}
	}
	if len(exps) < 2 || exps[len(exps)-1].Company != "Beta" {
		t.Fatalf("dates-first experience = %+v", exps)
	}
	// An entry that already has its dates does not take the next one's.
	exps = parseExperienceSection("Engineer — Acme | Jan 2020 – Present\nBuilt the platform\nJun 2017 – Dec 2019\nEngineer — Beta")
	if exps[0].Start != "Jan 2020" {
		t.Fatalf("dated entry = %+v", exps)
	}
}
