package resume

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestAdoptParsedSectionTitlesMovesHeadingsIntoPresentation(t *testing.T) {
	raw := json.RawMessage(`{"summary":"x","sectionTitles":{"summary":"Professional Summary","skills":"Skills","experience":"","projects":"Selected  Product Development","education":"Education","certifications":""},"presentation":{"sectionTitles":{"summary":"My Profile"}}}`)
	var out map[string]json.RawMessage
	if err := json.Unmarshal(adoptParsedSectionTitlesOver(nil, raw), &out); err != nil {
		t.Fatal(err)
	}
	if _, left := out["sectionTitles"]; left {
		t.Fatal("sectionTitles should not stay at the top level of the mapping")
	}
	var presentation struct {
		SectionTitles map[string]string `json:"sectionTitles"`
	}
	if err := json.Unmarshal(out["presentation"], &presentation); err != nil {
		t.Fatal(err)
	}
	want := map[string]string{"summary": "My Profile", "projects": "Selected Product Development"}
	if len(presentation.SectionTitles) != len(want) {
		t.Fatalf("titles = %v, want %v", presentation.SectionTitles, want)
	}
	for key, value := range want {
		if presentation.SectionTitles[key] != value {
			t.Fatalf("title %s = %q, want %q", key, presentation.SectionTitles[key], value)
		}
	}
}

func TestAdoptParsedSectionTitlesLeavesOtherMappingsAlone(t *testing.T) {
	raw := json.RawMessage(`{"summary":"x"}`)
	if got := string(adoptParsedSectionTitlesOver(nil, raw)); got != `{"summary":"x"}` {
		t.Fatalf("mapping without titles changed: %s", got)
	}
}

func TestAdoptParsedSectionOrderKeepsTheResumesOwnOrder(t *testing.T) {
	raw := json.RawMessage(`{"summary":"x","sectionOrder":["summary","projects","experience","skills","education","bogus","projects"]}`)
	var out struct {
		Presentation struct {
			SectionOrder []string `json:"sectionOrder"`
		} `json:"presentation"`
		Leftover json.RawMessage `json:"sectionOrder"`
	}
	if err := json.Unmarshal(adoptParsedSectionTitlesOver(nil, raw), &out); err != nil {
		t.Fatal(err)
	}
	if len(out.Leftover) != 0 {
		t.Fatal("sectionOrder should not stay at the top level")
	}
	want := []string{"summary", "projects", "experience", "skills", "education"}
	if strings.Join(out.Presentation.SectionOrder, ",") != strings.Join(want, ",") {
		t.Fatalf("order = %v, want %v", out.Presentation.SectionOrder, want)
	}
	// An order the user already chose wins.
	mine := json.RawMessage(`{"sectionOrder":["summary","skills"],"presentation":{"sectionOrder":["skills","summary"]}}`)
	if got := string(adoptParsedSectionTitlesOver(nil, mine)); !strings.Contains(got, `"sectionOrder":["skills","summary"]`) {
		t.Fatalf("user order replaced: %s", got)
	}
}
