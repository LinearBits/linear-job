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

func TestTypstSourcePreservesRichFieldsFontAndRTL(t *testing.T) {
	raw, _ := json.Marshal(Mapping{
		TemplateID: "classic",
		Contact: Contact{
			Name:     "سارة علي",
			Headline: "Systems Architect",
			Email:    "sara@example.com",
		},
		Skills: []Skill{
			{Name: "Go", Category: "Systems"},
			{Name: "Postgres", Category: "Systems"},
		},
		Experience: []Experience{{
			Company: "LinearBits",
			Role:    "Principal Engineer",
			Start:   "2023-01",
			End:     "",
			Current: true,
		}},
		Projects: []Project{{
			Name: "LedgerCore",
			Role: "Author",
			Link: "https://github.com/linearbits/ledger",
			Tags: []string{"Go", "PostgreSQL"},
		}},
		Education: []Education{{
			School:   "MIT",
			Degree:   "M.S. CS",
			Location: "Cambridge, MA",
			Start:    "2016",
			End:      "2018",
		}},
		Certifications: []Certification{{
			Name:   "CKA",
			Issuer: "CNCF",
			Date:   "2024",
			URL:    "https://training.linuxfoundation.org/cert/cka",
		}},
		Presentation: &ResumePresentation{
			FontFamily: "JetBrains Mono",
		},
	})
	src, err := TypstSource(raw)
	if err != nil {
		t.Fatalf("TypstSource: %v", err)
	}
	for _, want := range []string{
		`\"rtl\":true`,
		`\"bodyFontClass\":\"mono\"`,
		`"Present"`,
		`\"category\":\"Systems\"`,
		"https://github.com/linearbits/ledger",
		"Cambridge, MA",
		"https://training.linuxfoundation.org/cert/cka",
		"dir: body-dir",
		"font: body-fonts",
	} {
		if !strings.Contains(src, want) {
			t.Errorf("TypstSource missing %q", want)
		}
	}
	if TypstAvailable() {
		pdf, err := BuildResumePDFTypst(raw)
		if err != nil {
			t.Fatalf("BuildResumePDFTypst(rich RTL mono): %v", err)
		}
		if !bytes.HasPrefix(pdf, []byte("%PDF-")) {
			t.Fatalf("expected PDF header, got %q", pdf[:min(16, len(pdf))])
		}
	}
}

func TestRenderResumeDocumentUsesBuildResumePDFSelection(t *testing.T) {
	raw, _ := json.Marshal(Mapping{
		TemplateID: "sidebar",
		Contact:    Contact{Name: "Ada Lovelace", Email: "ada@example.com"},
		Summary:    "Analytical engines.",
		Experience: []Experience{{Company: "Analytical Co", Role: "Mathematician", Start: "1842"}},
	})
	t.Setenv("LINEAR_RESUME_PDF_ENGINE", "")
	got, contentType, err := renderResumeDocument(raw, "pdf")
	if err != nil {
		t.Fatalf("renderResumeDocument(pdf): %v", err)
	}
	if contentType != "application/pdf" {
		t.Fatalf("contentType = %q", contentType)
	}
	wantHandSet, err := buildHandSetPDFFromMapping(raw)
	if err != nil {
		t.Fatalf("buildHandSetPDFFromMapping: %v", err)
	}
	if !bytes.Equal(got, wantHandSet) {
		t.Fatalf("Latin PDF export diverged from BuildResumePDF hand-set layout even without LINEAR_RESUME_PDF_ENGINE=typst")
	}
	if TypstAvailable() {
		t.Setenv("LINEAR_RESUME_PDF_ENGINE", "typst")
		typstPDF, _, err := renderResumeDocument(raw, "pdf")
		if err != nil {
			t.Fatalf("renderResumeDocument(typst override): %v", err)
		}
		if bytes.Equal(typstPDF, wantHandSet) {
			t.Fatal("expected LINEAR_RESUME_PDF_ENGINE=typst to invoke Typst engine")
		}
	}
}
