package resume

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/LinearBits/linear-job/internal/resumefocus"
)

func TestTranslationGetsTemplateDesignAndCurrentBack(t *testing.T) {
	original := json.RawMessage(`{"templateId":"classic-serif","presentation":{"accentColor":"#123456","sectionTitles":{"experience":"Work"}},
		"summary":"Builds things.","experience":[{"company":"Acme","role":"Engineer","current":true,"bullets":[]},{"company":"Old","role":"Dev","bullets":[]}]}`)
	translated := json.RawMessage(`{"summary":"Construye cosas.","experience":[{"company":"Acme","role":"Ingeniera","bullets":[]},{"company":"Old","role":"Dev","bullets":[]}]}`)
	merged := restoreTranslatedMetadata(original, resumefocus.PreservePresentationMetadata(original, translated))
	var m Mapping
	if err := json.Unmarshal(merged, &m); err != nil {
		t.Fatal(err)
	}
	if m.TemplateID != "classic-serif" || m.Presentation == nil || m.Presentation.AccentColor != "#123456" ||
		m.Presentation.SectionTitles["experience"] != "Work" {
		t.Fatalf("design lost: %s", merged)
	}
	if !m.Experience[0].Current || m.Experience[1].Current || m.Experience[0].Role != "Ingeniera" || m.Summary != "Construye cosas." {
		t.Fatalf("experience = %+v", m.Experience)
	}
}

// A share link shows what every rendered copy shows: hidden sections and
// keys stored beside the mapping stay private.
func TestPublicShareMappingLeavesHiddenSectionsAndExtraKeysOut(t *testing.T) {
	raw := []byte(`{"contact":{"name":"Ada"},"summary":"secret summary","skills":[{"name":"Go","category":"","tags":[],"weight":1}],
		"projects":[{"name":"Hidden project","bullets":[]}],"presentation":{"hiddenSections":["summary","projects"]},"privateNotes":"do not share"}`)
	out := string(publicShareMapping(raw))
	for _, leak := range []string{"secret summary", "Hidden project", "privateNotes", "do not share"} {
		if strings.Contains(out, leak) {
			t.Fatalf("share link leaks %q: %s", leak, out)
		}
	}
	if !strings.Contains(out, `"Go"`) || !strings.Contains(out, `"Ada"`) {
		t.Fatalf("visible content lost: %s", out)
	}
	if string(publicShareMapping([]byte(`not json`))) != `{}` {
		t.Fatal("invalid mapping not emptied")
	}
}

// Re-parsing a stored résumé keeps the user's renamed headings and order;
// parsed headings only fill sections the user never named.
func TestReparseKeepsTheUsersSectionTitlesAndOrder(t *testing.T) {
	current := json.RawMessage(`{"presentation":{"sectionTitles":{"experience":"Where I Worked"},"sectionOrder":["skills","experience","summary"]}}`)
	parsed := json.RawMessage(`{"summary":"x","sectionTitles":{"experience":"Professional Experience","awards":"Honors & Awards"},"sectionOrder":["summary","experience","skills"]}`)
	var m Mapping
	if err := json.Unmarshal(resumefocus.PreservePresentationMetadata(current, adoptParsedSectionTitlesOver(current, parsed)), &m); err != nil {
		t.Fatal(err)
	}
	if m.Presentation == nil {
		t.Fatal("no presentation")
	}
	if got := m.Presentation.SectionTitles["experience"]; got != "Where I Worked" {
		t.Fatalf("experience title = %q", got)
	}
	if got := m.Presentation.SectionTitles["awards"]; got != "Honors & Awards" {
		t.Fatalf("awards title = %q", got)
	}
	if strings.Join(m.Presentation.SectionOrder, ",") != "skills,experience,summary" {
		t.Fatalf("order = %v", m.Presentation.SectionOrder)
	}
}

func TestPublicResumeRouteIsTheOnlyPublicOne(t *testing.T) {
	if !IsPublicRoute("GET /api/public/resumes/{slug}") || IsPublicRoute("GET /api/resumes/{id}") {
		t.Fatal("public route set is wrong")
	}
}
