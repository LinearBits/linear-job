package resume

import (
	"encoding/json"
	"testing"
)

func TestGroundMappingFlagsOnlyLinesMissingFromTheFile(t *testing.T) {
	raw := "Jane Doe\n" +
		"github.com/jane · jane@example.com\n" +
		"PROFESSIONAL EXPERIENCE\n" +
		"Senior Engineer — Acme Corp\n" +
		"• Led the cross-\nfunctional migration of billing to Go, cutting\n" +
		"   latency by 40%\n" +
		"• Built “self-serve” onboarding efﬁciently\n" +
		"• Owned the develop-\nment of the payments API\n"
	mapping, err := json.Marshal(Mapping{
		Contact: Contact{Name: "JANE DOE", Email: "jane@example.com", Links: []string{"https://www.github.com/jane/"}},
		Skills:  []Skill{{Name: "Go", Category: "parsed"}},
		Experience: []Experience{{
			Role:    "Senior Engineer",
			Company: "Acme Corp",
			Bullets: []Bullet{
				{Text: "Led the cross-functional migration of billing to Go, cutting latency by 40%"},
				{Text: `Built "self-serve" onboarding efficiently`},
				{Text: "Owned the development of the payments API"},
				{Text: "Mentored six engineers"},
			},
		}},
		Education: []Education{{School: "MIT", Start: "2015-09"}},
	})
	if err != nil {
		t.Fatal(err)
	}

	got := groundMapping(mapping, raw)
	want := map[string]string{
		"experience.0.bullets.3": "Mentored six engineers",
		"education.0.school":     "MIT",
		"education.0.start":      "2015-09",
	}
	if len(got) != len(want) {
		t.Fatalf("ungrounded = %+v, want exactly %v", got, want)
	}
	for _, line := range got {
		if want[line.Path] != line.Text {
			t.Fatalf("unexpected flag %+v (all: %+v)", line, got)
		}
	}
}

func TestGroundMappingSkipsWithoutSourceText(t *testing.T) {
	if got := groundMapping(json.RawMessage(`{"summary":"Anything"}`), "   "); got != nil {
		t.Fatalf("ungrounded = %+v, want nil without source text", got)
	}
}

func TestGroundMappingMatchesWholeWordsOnly(t *testing.T) {
	raw := "J A N E   D O E\n" +
		"José Alvarez reference\n" +
		"Skills: JavaScript, PostgreSQL, C++\n" +
		"Presented at GopherCon 2019\n" +
		"github.com/janedoe\n" +
		"Built a good team"
	mapping, err := json.Marshal(Mapping{
		Contact: Contact{Name: "Jane Doe", Links: []string{"github.com/jane"}},
		Summary: "José Alvarez",
		Skills: []Skill{
			{Name: "JavaScript"}, {Name: "C++"},
			{Name: "Java"}, {Name: "SQL"}, {Name: "Go"},
		},
		Experience: []Experience{{Role: "Speaker", End: "Present"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	flagged := map[string]string{}
	for _, line := range groundMapping(mapping, raw) {
		flagged[line.Path] = line.Text
	}
	want := map[string]string{
		"contact.links.0":   "github.com/jane", // only a prefix of the printed link
		"skills.2":          "Java",            // inside "JavaScript"
		"skills.3":          "SQL",             // inside "PostgreSQL"
		"skills.4":          "Go",              // inside "good", "GopherCon"
		"experience.0.role": "Speaker",
		"experience.0.end":  "Present", // inside "Presented"
	}
	if len(flagged) != len(want) {
		t.Fatalf("flagged = %v, want %v", flagged, want)
	}
	for path, text := range want {
		if flagged[path] != text {
			t.Fatalf("flagged = %v, want %s = %q", flagged, path, text)
		}
	}
}
