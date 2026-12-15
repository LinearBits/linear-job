package resume

import (
	"encoding/json"
	"testing"

	"github.com/LinearBits/linear-job/internal/resumefocus"
)

// Legacy résumés stored certifications as bare strings. They must keep loading
// after the structured upgrade, and re-marshal in the structured form.
func TestCertificationUnmarshalLegacyStrings(t *testing.T) {
	var m Mapping
	legacy := `{"certifications":["AWS Certified","CKA"]}`
	if err := json.Unmarshal([]byte(legacy), &m); err != nil {
		t.Fatalf("legacy unmarshal: %v", err)
	}
	if len(m.Certifications) != 2 {
		t.Fatalf("got %d certs, want 2", len(m.Certifications))
	}
	if m.Certifications[0].Name != "AWS Certified" || m.Certifications[1].Name != "CKA" {
		t.Fatalf("legacy names not mapped: %+v", m.Certifications)
	}

	// Re-marshal upgrades the shape in place.
	raw, err := json.Marshal(m)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	var back Mapping
	if err := json.Unmarshal(raw, &back); err != nil {
		t.Fatalf("round-trip: %v", err)
	}
	if back.Certifications[0].Name != "AWS Certified" {
		t.Fatalf("round-trip lost name: %+v", back.Certifications)
	}
}

func TestCertificationUnmarshalStructured(t *testing.T) {
	var m Mapping
	modern := `{"certifications":[{"name":"CKA","issuer":"CNCF","date":"2024","url":"https://x.io/c"}]}`
	if err := json.Unmarshal([]byte(modern), &m); err != nil {
		t.Fatalf("structured unmarshal: %v", err)
	}
	c := m.Certifications[0]
	if c.Name != "CKA" || c.Issuer != "CNCF" || c.Date != "2024" || c.URL != "https://x.io/c" {
		t.Fatalf("structured cert mismatch: %+v", c)
	}
}

func TestCertificationUnmarshalRejectsGarbage(t *testing.T) {
	var c Certification
	if err := c.UnmarshalJSON([]byte(`12345`)); err == nil {
		t.Fatal("expected an error for a non-string, non-object certification")
	}
}

func TestPreservePresentationMetadata(t *testing.T) {
	src := json.RawMessage(`{
		"summary":"x",
		"templateId":"modern",
		"presentation":{
			"accentColor":"#2563eb",
			"textColor":"#111827",
			"headerAlignment":"center",
			"sectionOrder":["summary","experience","skills"],
			"sectionAlignments":{"summary":"center","skills":"left"},
			"fontFamily":"serif",
			"fontScale":1.1,
			"lineHeight":"relaxed",
			"pageMargin":"wide",
			"sectionSpacing":"airy",
			"headingStyle":"accent",
			"hiddenSections":["projects"],
			"sectionTitles":{"experience":"Career","skills":"Capabilities"},
			"lockedTargets":["section:experience"],
			"futureLayout":{"columns":2,"density":"compact"}
		}
	}`)

	got := resumefocus.PreservePresentationMetadata(src, json.RawMessage(`{"summary":"rewritten"}`))
	var m Mapping
	if err := json.Unmarshal(got, &m); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if m.TemplateID != "modern" {
		t.Fatalf("templateId = %q, want modern", m.TemplateID)
	}
	if m.Summary != "rewritten" {
		t.Fatalf("summary = %q, want the AI output preserved", m.Summary)
	}
	if m.Presentation == nil ||
		m.Presentation.AccentColor != "#2563eb" ||
		m.Presentation.TextColor != "#111827" ||
		m.Presentation.HeaderAlignment != "center" ||
		len(m.Presentation.SectionOrder) != 3 ||
		m.Presentation.SectionAlignments["summary"] != "center" ||
		m.Presentation.SectionAlignments["skills"] != "left" ||
		m.Presentation.FontFamily != "serif" ||
		m.Presentation.FontScale == nil || *m.Presentation.FontScale != 1.1 ||
		m.Presentation.LineHeight != "relaxed" ||
		m.Presentation.PageMargin != "wide" ||
		m.Presentation.SectionSpacing != "airy" ||
		m.Presentation.HeadingStyle != "accent" ||
		len(m.Presentation.HiddenSections) != 1 ||
		m.Presentation.SectionTitles["experience"] != "Career" ||
		len(m.Presentation.LockedTargets) != 1 {
		t.Fatalf("presentation metadata not preserved: %+v", m)
	}

	got = resumefocus.PreservePresentationMetadata(src, json.RawMessage(`{
		"templateId":"minimal",
		"presentation":{
			"accentColor":"#dc2626",
			"textColor":"#fafafa",
			"headerAlignment":"left",
			"sectionOrder":[],
			"sectionAlignments":{"summary":"right"},
			"sectionTitles":{"summary":"Profile"},
			"futureLayout":{"columns":1}
		}
	}`))
	m = Mapping{}
	if err := json.Unmarshal(got, &m); err != nil {
		t.Fatalf("unmarshal explicit output: %v", err)
	}
	if m.TemplateID != "minimal" ||
		m.Presentation == nil ||
		m.Presentation.AccentColor != "#dc2626" ||
		m.Presentation.TextColor != "#fafafa" ||
		m.Presentation.HeaderAlignment != "left" ||
		len(m.Presentation.SectionOrder) != 0 ||
		m.Presentation.SectionAlignments["summary"] != "right" ||
		m.Presentation.SectionAlignments["skills"] != "left" ||
		m.Presentation.SectionTitles["summary"] != "Profile" ||
		m.Presentation.SectionTitles["experience"] != "Career" {
		t.Fatalf("explicit output metadata was overwritten: %+v", m)
	}
	var raw map[string]any
	if err := json.Unmarshal(got, &raw); err != nil {
		t.Fatalf("unmarshal raw presentation: %v", err)
	}
	future := raw["presentation"].(map[string]any)["futureLayout"].(map[string]any)
	if future["columns"] != float64(1) || future["density"] != "compact" {
		t.Fatalf("future nested metadata was not deeply merged: %+v", future)
	}

	if out := resumefocus.PreservePresentationMetadata(json.RawMessage(`{"summary":"x"}`), json.RawMessage(`{"a":1}`)); string(out) != `{"a":1}` {
		t.Fatalf("no-source case mutated output: %s", out)
	}
	if out := resumefocus.PreservePresentationMetadata(json.RawMessage(`nope`), json.RawMessage(`{"a":1}`)); string(out) != `{"a":1}` {
		t.Fatalf("bad-source case mutated output: %s", out)
	}
}

func TestPreservePresentationMetadataRecoversFromInvalidAIShape(t *testing.T) {
	source := json.RawMessage(`{
		"templateId":"modern",
		"presentation":{
			"accentColor":"#2563eb",
			"futureLayout":{"columns":2}
		}
	}`)
	for name, output := range map[string]json.RawMessage{
		"null":        json.RawMessage(`{"summary":"rewritten","templateId":null,"presentation":null}`),
		"wrong types": json.RawMessage(`{"summary":"rewritten","templateId":{},"presentation":[]}`),
	} {
		t.Run(name, func(t *testing.T) {
			var got map[string]any
			if err := json.Unmarshal(resumefocus.PreservePresentationMetadata(source, output), &got); err != nil {
				t.Fatalf("unmarshal preserved mapping: %v", err)
			}
			if got["templateId"] != "modern" {
				t.Fatalf("templateId = %#v, want modern", got["templateId"])
			}
			presentation, ok := got["presentation"].(map[string]any)
			if !ok {
				t.Fatalf("presentation = %#v, want object", got["presentation"])
			}
			if presentation["accentColor"] != "#2563eb" {
				t.Fatalf("accentColor = %#v", presentation["accentColor"])
			}
			future, ok := presentation["futureLayout"].(map[string]any)
			if !ok || future["columns"] != float64(2) {
				t.Fatalf("future presentation metadata = %#v", presentation["futureLayout"])
			}
		})
	}
}

func TestCertificationDisplay(t *testing.T) {
	cases := map[string]Certification{
		"CKA - CNCF - 2024": {Name: "CKA", Issuer: "CNCF", Date: "2024"},
		"CKA - CNCF":        {Name: "CKA", Issuer: "CNCF"},
		"CKA":               {Name: "CKA"},
		"":                  {},
	}
	for want, c := range cases {
		if got := c.Display(); got != want {
			t.Errorf("Display(%+v) = %q, want %q", c, got, want)
		}
	}
}
