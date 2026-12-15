package roles

import (
	"strings"
	"testing"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

func TestClassifyMirrorsTheBoardTaxonomy(t *testing.T) {
	cases := []struct {
		title string
		want  Category
	}{
		{"Software Architect", Architect},
		{"Principal Cloud Architect", Architect},
		{"Solutions Architect", Architect},
		{"Enterprise Architecture Lead", Architect},
		{"Senior Machine Learning Engineer", AI},
		{"AI Engineer", AI},
		{"Applied Scientist, NLP", AI},
		{"Data Scientist", AI},
		{"Research Engineer (LLMs)", AI},
		{"MLOps Engineer", AI},
		{"Application Security Engineer", Security},
		{"Senior Security Engineer", Security},
		{"Site Reliability Engineer", DevOps},
		{"Platform Engineer", DevOps},
		{"DevOps Engineer", DevOps},
		{"Cloud Infrastructure Engineer", DevOps},
		{"Director, Recruiting, Digital Infrastructure", Other},
		{"Recruitment Manager, Cloud Infrastructure", Other},
		{"Data Platform Engineer", Data},
		{"Data Engineer — Metrics", Data},
		{"Analytics Engineer", Data},
		{"Senior iOS Engineer", Mobile},
		{"Android Developer (Kotlin)", Mobile},
		{"Kotlin Engineer", Mobile},
		{"Swift Developer", Mobile},
		{"Frontend Engineer", Frontend},
		{"Senior Front-End Developer", Frontend},
		{"Backend Engineer", Backend},
		{"Backend Engineer (Kotlin)", Backend},
		{"Senior Swift Server Engineer", Backend},
		{"Full-Stack Software Engineer", Fullstack},
		{"Full-Stack Engineer (Kotlin)", Fullstack},
		{"Software Engineer", Software},
		{"Product Engineer", Software},
		{"Staff Engineer", Software},
		{"Sales Engineer", Other},
		{"Solutions Engineer", Other},
		{"Developer Advocate", Other},
		{"Technical Recruiter", Other},
		{"Product Manager", Other},
		{"AI Product Manager", Other},
		{"Product Designer", Other},
		{"Account Executive", Other},
		{"Customer Support Engineer", Other},
		{"Senior Software Engineer, People Ops and AI Tools", AI},
		{"Senior Software Engineer, People Ops", Software},
		{"Staff Backend Engineer - Marketing Platform", Backend},
		{"Frontend Engineer - Growth & SEO", Frontend},
		{"Senior Data Engineer, Recruiting Systems", Data},
		{"Engineering Recruiter", Other},
		{"Marketing Software Specialist", Other},
		{"", Other},
		{"   ", Other},
	}
	for _, tc := range cases {
		if got := Classify(tc.title, ""); got != tc.want {
			t.Errorf("Classify(%q) = %q, want %q", tc.title, got, tc.want)
		}
	}
}

func TestClassifyCoversTheRestOfIT(t *testing.T) {
	cases := []struct {
		title string
		want  Category
	}{
		{"QA Engineer", QA},
		{"SDET", QA},
		{"Senior Test Automation Engineer", QA},
		{"Quality Assurance Analyst", QA},
		{"IT Support Specialist", ITOps},
		{"Help Desk Technician", ITOps},
		{"Service Desk Analyst", ITOps},
		{"Systems Administrator", ITOps},
		{"Network Engineer", ITOps},
		{"Database Administrator", ITOps},
		{"Senior DBA", ITOps},
		{"Technical Support Engineer", ITOps},
		{"Engineering Manager", Leadership},
		{"Director of Engineering", Leadership},
		{"VP, Engineering", Leadership},
		{"Head of IT", Leadership},
		{"Chief Technology Officer", Leadership},
		{"CTO", Leadership},
		{"Web Developer", Frontend},
	}
	for _, tc := range cases {
		if got := Classify(tc.title, ""); got != tc.want {
			t.Errorf("Classify(%q) = %q, want %q", tc.title, got, tc.want)
		}
	}
}

func TestClassifyKeepsPhysicalEngineeringOut(t *testing.T) {
	for _, title := range []string{
		"Mechanical Engineer",
		"Civil Engineer II",
		"Senior Electrical Design Engineer",
		"Chemical Engineer",
		"Manufacturing Engineer",
		"HVAC Engineer",
		"Hardware Engineer",
		"Project Engineer",
		"Registered Nurse",
		"Warehouse Associate",
		"Account Manager",
		"Financial Analyst",
	} {
		if IsIT(title, "") {
			t.Errorf("IsIT(%q) = true, want false (%s)", title, Classify(title, ""))
		}
	}
}

func TestDepartmentOnlyRefinesAnEngineeringTitle(t *testing.T) {
	if got := Classify("Engineer II", "Engineering"); got != Software {
		t.Fatalf("Engineer II in Engineering = %q, want software", got)
	}
	if got := Classify("Engineer II", "Data Platform"); got != Data {
		t.Fatalf("Engineer II in Data Platform = %q, want data", got)
	}
	if got := Classify("Coordinator", "Engineering"); got != Other {
		t.Fatalf("Coordinator in Engineering = %q, want other", got)
	}
	if got := Classify("Recruiter", "Engineering"); got != Other {
		t.Fatalf("Recruiter in Engineering = %q, want other", got)
	}
	if got := Classify("Principal Architect", "Engineering"); got != Architect {
		t.Fatalf("Principal Architect in Engineering = %q, want architect", got)
	}
	if got := Classify("Principal Architect", "Design Studio"); got != Other {
		t.Fatalf("Principal Architect in Design Studio = %q, want other", got)
	}
}

func TestClassifyRejectsLookalikeTitles(t *testing.T) {
	for _, title := range []string{
		"Architect",
		"Landscape Architect",
		"Project Architect - Healthcare Buildings",
		"Security Guard",
		"Security Officer",
		"Unarmed Security Officer",
		"Loss Prevention Security Associate",
		"Mobile Crane Operator",
		"Mobile Phlebotomist",
		"Mobile Mechanic",
		"Aerospace Systems Engineer",
		"Spacecraft Systems Engineer",
		"Avionics Systems Engineer",
		"Civil Infrastructure Engineer",
		"Water Infrastructure Engineer",
		"Plant Reliability Engineer",
		"QA Technician",
		"Food Safety QA Specialist",
		"Quality Assurance Inspector",
		"Supplier Quality Engineer",
		"Manufacturing Quality Engineer",
		"Hardware Test Engineer",
		"Hardware Systems Architect",
	} {
		if got := Classify(title, ""); got != Other {
			t.Errorf("Classify(%q) = %q, want other", title, got)
		}
	}
}

func TestClassifyKeepsTheTechVersionsOfThoseTitles(t *testing.T) {
	cases := []struct {
		title string
		want  Category
	}{
		{"Solutions Architect", Architect},
		{"Data Architect", Architect},
		{"Salesforce Architect", Architect},
		{"Sr Architect - Emerging Technologies", Architect},
		{"Cloud Hardware Architect", Architect},
		{"Information Security Officer", Security},
		{"Security Operations Analyst", Security},
		{"Cloud Security Engineer", Security},
		{"Mobile Engineer", Mobile},
		{"Mobile App Developer", Mobile},
		{"iOS Developer", Mobile},
		{"Systems Engineer", DevOps},
		{"Infrastructure Engineer", DevOps},
		{"Cloud Infrastructure Engineer", DevOps},
		{"Site Reliability Engineer", DevOps},
		{"QA Engineer", QA},
		{"QA Automation Engineer", QA},
		{"Software Quality Assurance Analyst", QA},
		{"Quality Engineer", QA},
	}
	for _, tc := range cases {
		if got := Classify(tc.title, ""); got != tc.want {
			t.Errorf("Classify(%q) = %q, want %q", tc.title, got, tc.want)
		}
	}
}

func TestParseAcceptsOnlyITCategories(t *testing.T) {
	for _, category := range ITCategories {
		if got, ok := Parse(" " + strings.ToUpper(string(category)) + " "); !ok || got != category {
			t.Errorf("Parse(%q) = %q, %v", category, got, ok)
		}
	}
	for _, value := range []string{"", "other", "nurse"} {
		if _, ok := Parse(value); ok {
			t.Errorf("Parse(%q) accepted a non-IT category", value)
		}
	}
}

func TestClassifyKeepsExpertAIGradingGigsOff(t *testing.T) {
	for _, title := range []string{
		"Physician, NP or PA: Paid 2-Hour AI Evaluation Task (Remote, $75-$90/hr)",
		"Remote Nutrition Expert / Dietitian, AI Evaluation ($25/hr)",
		"Remote QuickBooks Online Accounting Expert, AI Evaluation (USD 12/hr)",
		"Doctor, NP or PA in India: Paid 2-Hour AI Evaluation Task (Remote, USD 21-22/hr)",
		"Licensed Attorney, AI Training (Contract)",
		"AI Trainer - Registered Nurse (Remote)",
	} {
		if got := Classify(title, ""); got != Other {
			t.Errorf("Classify(%q) = %q, want other", title, got)
		}
	}
	for _, title := range []string{
		"Software Engineer, Physician Experience",
		"Machine Learning Engineer, Clinical Notes for Doctors",
		"AI Security Engineer, LLM Red Teaming (Remote Contract, USD 22/hr)",
		"Doctoral Research Scientist, Machine Learning",
		"Machine Learning Scientist, Nurse Scheduling",
		"Data Scientist, Therapist Matching",
		"Senior Data Engineer, Physician Network",
		"Security Analyst, Attorney Workflows",
		"Applied Scientist, Doctor Recommendations",
	} {
		if got := Classify(title, ""); got == Other {
			t.Errorf("Classify(%q) = other, want a tech category", title)
		}
	}
}

// The host's Jobs site config accepts exactly the board's IT categories, in
// board order; web/src/lib/siteConfig.ts in the host names the same 13.
func TestRegistersTheBoardCategoriesWithTheHost(t *testing.T) {
	got := jobcontract.RoleCategories()
	if len(got) != 13 || len(got) != len(ITCategories) {
		t.Fatalf("registered %d categories, want the board's 13: %v", len(got), got)
	}
	for i, category := range ITCategories {
		if got[i] != string(category) || !jobcontract.IsRoleCategory(string(category)) {
			t.Fatalf("category %d = %q, want %q", i, got[i], category)
		}
	}
	if jobcontract.IsRoleCategory(string(Other)) {
		t.Fatal("other is not an IT category")
	}
}
