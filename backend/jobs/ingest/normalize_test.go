package ingest

import "testing"

func TestDeriveWorkMode(t *testing.T) {
	cases := []struct {
		name        string
		hint        string
		remote      bool
		location    string
		title       string
		description string
		want        string
	}{
		{name: "remote in location", remote: true, location: "Austin, TX; REMOTE (US)", want: "remote"},
		{name: "negated remote role", description: "This position is not a remote role.", want: ""},
		{name: "not a fully remote company", description: "We are not a fully remote company.", want: ""},
		{name: "onsite suffix", location: "Tempe, AZ, USA; ON-SITE", want: "on_site"},
		{name: "five days onsite", location: "San Francisco, CA; ONSITE (5 days/week)", want: "on_site"},
		{name: "part week onsite is hybrid", location: "Los Angeles, CA (Marina del Rey); On-site 2-3x per week", want: "hybrid"},
		{name: "remote considered", remote: true, location: "Detroit preferred; remote considered, United States", want: "remote"},
		{name: "temporary remote then onsite", remote: true, location: "Miami, FL; REMOTE (US) until Jan 2027, then ONSITE", want: "on_site"},
		{name: "hybrid days in office", location: "New York, NY; HYBRID (2 days/week in office)", want: "hybrid"},
		{name: "hybrid or remote offers remote", remote: true, location: "San Francisco HYBRID (3 days/wk) or REMOTE (US)", want: "remote"},
		{name: "hybrid parenthetical", location: "NYC (HYBRID), United States", want: "hybrid"},
		{name: "onsite parenthetical", location: "San Francisco (Onsite), United States", want: "on_site"},
		{name: "remote flag alone", remote: true, location: "USA Only", want: "remote"},
		{name: "negated remote", location: "Boston, MA (not remote)", want: ""},
		{name: "title qualifier", title: "Senior Salesforce Developer (Remote - US)", location: "United States", want: "remote"},
		{name: "remote sensing is a field", title: "Senior Engineer, Remote Sensing", location: "Denver, CO", want: ""},
		{name: "hybrid cloud is a field", title: "Hybrid Cloud Engineer", location: "Denver, CO", want: ""},
		{name: "description hybrid", location: "Denver, CO", description: "This is a hybrid role based in Denver.", want: "hybrid"},
		{name: "description onsite", location: "Denver, CO", description: "This role is on-site at our lab.", want: "on_site"},
		{name: "description remote", location: "United States", description: "This is a fully remote position.", want: "remote"},
		{name: "remote-first culture is not a role arrangement", location: "Denver, CO", description: "We are a remote-first company.", want: ""},
		{name: "ats hint wins", hint: "Hybrid", remote: true, location: "Remote", want: "hybrid"},
		{name: "ashby onsite", hint: "OnSite", location: "Seattle, WA", want: "on_site"},
		{name: "oracle code", hint: "ORA_ON_SITE", location: "Austin, TX", want: "on_site"},
		{name: "lever unspecified falls through", hint: "unspecified", location: "Chicago, IL", want: ""},
		{name: "no evidence", location: "Chicago, IL", title: "Software Engineer", want: ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := DeriveWorkMode(tc.hint, tc.remote, tc.location, tc.title, tc.description); got != tc.want {
				t.Fatalf("DeriveWorkMode(%q, %v, %q, %q) = %q, want %q", tc.hint, tc.remote, tc.location, tc.title, got, tc.want)
			}
		})
	}
}

func TestDeriveSeniority(t *testing.T) {
	cases := []struct {
		title, hint, want string
	}{
		{"Software Engineering Intern", "", "intern"},
		{"Member of Technical Staff", "entry", "entry"},
		{"Member of Technical Staff", "", ""},
		{"Staff Accountant", "", ""},
		{"Staff Software Engineer", "", "staff"},
		{"Product Manager Intern - Summer 2027", "", "intern"},
		{"Software Engineer, New Grad", "", "entry"},
		{"Entry Level Data Analyst", "", "entry"},
		{"Software Engineer", "entry", "entry"},
		{"Software Engineer", "", ""},
		{"Junior Frontend Developer", "", "junior"},
		{"Software Engineer I", "", "junior"},
		{"Software Engineer II", "", "mid"},
		{"Mid-Level Backend Engineer", "", "mid"},
		{"Senior Salesforce Developer (Remote - US)", "", "senior"},
		{"Sr. Data Engineer", "", "senior"},
		{"Senior Software Engineer", "entry", "senior"},
		{"Staff Software Engineer", "", "staff"},
		{"Senior/Staff Platform Engineer, Infrastructure & Security", "", "staff"},
		{"Principal Engineer", "", "principal"},
		{"Tech Lead, Payments", "", "lead"},
		{"Engineering Manager, Platform", "", "manager"},
		{"Product Manager", "", ""},
		{"Director of IT and Workplace", "", "director"},
		{"Head of Engineering", "", "director"},
		{"VP of Engineering", "", "executive"},
		{"Associate Software Engineer", "", "entry"},
		{"Internal Tools Engineer", "", ""},
	}
	for _, tc := range cases {
		if got := DeriveSeniority(tc.title, tc.hint); got != tc.want {
			t.Errorf("DeriveSeniority(%q, %q) = %q, want %q", tc.title, tc.hint, got, tc.want)
		}
	}
}

func TestDeriveEmploymentType(t *testing.T) {
	cases := []struct {
		name, hint, title, description, want string
	}{
		{name: "ashby full time", hint: "FullTime", title: "Engineer", want: "full_time"},
		{name: "lever commitment", hint: "Part-time", title: "Engineer", want: "part_time"},
		{name: "recruitee code", hint: "fulltime_permanent", title: "Engineer", want: "full_time"},
		{name: "ashby intern", hint: "Intern", title: "Engineer", want: "internship"},
		{name: "simplify list hint", hint: "internship", title: "Software Engineer", want: "internship"},
		{name: "intern title", title: "Software Engineering Intern", want: "internship"},
		{name: "contract title", title: "Freelance AI Trainer", want: "contract"},
		{name: "contract manager is a job", title: "Contract Manager", want: ""},
		{name: "government contract analyst", title: "Government Contract Analyst", want: ""},
		{name: "negated contract role", title: "Engineer", description: "This is not a contract role.", want: ""},
		{name: "independent contractor", title: "Photographer – AI Image Quality Evaluation (Remote, U.S.)", description: "Engagement: Independent contractor.", want: "contract"},
		{name: "part time description", title: "Tutor", description: "This is a part-time role, 20 hours a week.", want: "part_time"},
		{name: "full time description", title: "Backend Engineer", description: "Full-time | Remote | $150k-$180k", want: "full_time"},
		{name: "full time label", title: "Backend Engineer", description: "Employment type: Full-time\nBuild APIs.", want: "full_time"},
		{name: "full time in passing is not evidence", title: "Senior Angular Developer", description: "Direct hire: some clients hire engineers full-time, and we support you through the process.", want: ""},
		{name: "no evidence is not full time", title: "Backend Engineer", description: "Build APIs in Go.", want: ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := DeriveEmploymentType(tc.hint, tc.title, tc.description); got != tc.want {
				t.Fatalf("DeriveEmploymentType(%q, %q) = %q, want %q", tc.hint, tc.title, got, tc.want)
			}
		})
	}
}

func TestCleanJobTitle(t *testing.T) {
	cases := []struct{ in, want string }{
		{"Senior Engineer &amp; Architect", "Senior Engineer & Architect"},
		{"  Data   Engineer \n", "Data Engineer"},
		{"Software Engineer (R12345)", "Software Engineer"},
		{"Software Engineer - REQ-2231", "Software Engineer"},
		{"Platform Engineer [JR104455]", "Platform Engineer"},
		{"Site Reliability Engineer | Req #5521", "Site Reliability Engineer"},
		{"Senior Salesforce Developer (Remote - US)", "Senior Salesforce Developer (Remote - US)"},
		{"Engineer II", "Engineer II"},
		{"Software Engineer 2026", "Software Engineer 2026"},
	}
	for _, tc := range cases {
		if got := CleanJobTitle(tc.in); got != tc.want {
			t.Errorf("CleanJobTitle(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestDimensionsForRawJobUsesSourceHints(t *testing.T) {
	got := dimensionsForRawJob(RawJob{
		Title:          "Software Engineer",
		Location:       "Seattle, WA; NYC",
		Seniority:      "intern",
		EmploymentType: employmentInternship,
	})
	want := postingDimensions{WorkMode: "", EmploymentType: "internship", Seniority: "intern"}
	if got != want {
		t.Fatalf("dimensions = %+v, want %+v", got, want)
	}
}
