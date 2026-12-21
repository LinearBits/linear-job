package resume

import "testing"

func TestSectionHeadingsReadEveryLanguage(t *testing.T) {
	cases := []struct {
		line string
		want sectionKind
	}{
		{"WORK EXPERIENCE:", sectionExp},
		{"  Technical   Skills ", sectionSkills},
		{"Experiencia profesional", sectionExp},
		{"COMPÉTENCES", sectionSkills},
		{"Berufserfahrung", sectionExp},
		{"Formação acadêmica", sectionEdu},
		{"Profilo professionale", sectionSummary},
		{"Opleidingen", sectionEdu},
		{"المهارات", sectionSkills},
		{"Zertifikate", sectionCerts},
		{"Projets", sectionProjects},
	}
	for _, tc := range cases {
		if got, ok := classifySectionHeader(tc.line); !ok || got != tc.want {
			t.Errorf("classifySectionHeader(%q) = %q, %v, want %q", tc.line, got, ok, tc.want)
		}
	}
	for _, line := range []string{"", "Experience with Go", "Led the projects team across three offices in Berlin"} {
		if looksLikeSectionHeader(line) {
			t.Errorf("%q read as a section heading", line)
		}
	}
}
