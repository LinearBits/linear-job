package resume

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
)

func TestTypstSourceEscapesInjectedMarkup(t *testing.T) {
	raw, _ := json.Marshal(Mapping{
		Contact: Contact{Name: `أحمد #eval("boom")`, Email: "a@example.com"},
		Summary: `Senior engineer "quote" \ slash #read("/etc/passwd")`,
	})
	src, err := TypstSource(raw)
	if err != nil {
		t.Fatalf("TypstSource: %v", err)
	}
	if !strings.HasPrefix(src, `#let cfg = json(bytes("`) {
		t.Fatalf("unexpected source header: %.40s", src)
	}
	if strings.Contains(src, `#eval("boom")`) {
		t.Fatalf("unescaped injection leaked into typst source")
	}
}

func TestBuildResumePDFTypstCompilesUnicode(t *testing.T) {
	if !TypstAvailable() {
		t.Skip("typst CLI not installed on PATH")
	}
	raw, _ := json.Marshal(Mapping{
		Contact: Contact{
			Name:     "أحمد عبد المعبود / Łukasz Kowalski",
			Headline: "Staff Systems Engineer",
			Email:    "staff@example.com",
			Location: "Cairo / Warsaw",
		},
		Summary:    "Distributed systems and Postgres engines.",
		Skills:     []Skill{{Name: "Go"}, {Name: "Typst"}, {Name: "PostgreSQL"}},
		Experience: []Experience{{Company: "LinearBits", Role: "Architect", Start: "2023", End: "Present", Bullets: []Bullet{{Text: "Built UTF-8 PDF pipeline"}}}},
		Education:  []Education{{School: "Cairo University", Degree: "B.Sc. CS", End: "2018"}},
		Languages:  []string{"Arabic (Native)", "English (Fluent)"},
	})
	pdf, err := BuildResumePDFTypst(raw)
	if err != nil {
		t.Fatalf("BuildResumePDFTypst: %v", err)
	}
	if !bytes.HasPrefix(pdf, []byte("%PDF-")) {
		t.Fatalf("expected PDF header, got %q", pdf[:min(16, len(pdf))])
	}
}
