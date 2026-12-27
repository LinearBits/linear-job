package resume

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"encoding/xml"
	"errors"
	"io"
	"strings"
	"testing"
)

func readZipEntry(t *testing.T, data []byte, name string) string {
	t.Helper()
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatalf("open zip: %v", err)
	}
	for _, f := range zr.File {
		if f.Name == name {
			rc, err := f.Open()
			if err != nil {
				t.Fatalf("open %s: %v", name, err)
			}
			defer rc.Close()
			b, _ := io.ReadAll(rc)
			return string(b)
		}
	}
	t.Fatalf("zip entry %q not found", name)
	return ""
}

func TestBuildResumeDocx(t *testing.T) {
	mapping := Mapping{
		Contact: Contact{Name: "Sam <Rivera> & Co", Email: "s@example.com", Location: "Remote"},
		Summary: "Backend engineer building Go services.",
		Skills:  []Skill{{Name: "Go"}, {Name: "PostgreSQL"}},
		Experience: []Experience{{
			Company: "Acme", Role: "Engineer", Start: "2020", End: "2024",
			Bullets: []Bullet{{Text: "Shipped R&D features"}},
		}},
		Certifications: []Certification{{Name: "AWS Certified", Issuer: "Amazon", Date: "2024"}},
	}
	raw, _ := json.Marshal(mapping)

	data, err := BuildResumeDocx(raw)
	if err != nil {
		t.Fatalf("BuildResumeDocx: %v", err)
	}

	// Must be a valid zip with the three required OOXML parts, each well-formed XML
	// (malformed XML is exactly what makes Word refuse to open a .docx).
	for _, part := range []string{"[Content_Types].xml", "_rels/.rels", "word/document.xml"} {
		content := readZipEntry(t, data, part)
		if content == "" {
			t.Fatalf("missing/empty part %q", part)
		}
		dec := xml.NewDecoder(strings.NewReader(content))
		for {
			_, err := dec.Token()
			if errors.Is(err, io.EOF) {
				break
			}
			if err != nil {
				t.Fatalf("part %q is not well-formed XML: %v", part, err)
			}
		}
	}

	doc := readZipEntry(t, data, "word/document.xml")
	for _, want := range []string{"Go", "PostgreSQL", "Backend engineer", "Engineer", "Acme", "AWS Certified"} {
		if !strings.Contains(doc, want) {
			t.Errorf("document.xml missing %q", want)
		}
	}
	// XML special characters in user text must be escaped, not emitted raw.
	if strings.Contains(doc, "Sam <Rivera>") {
		t.Error("unescaped angle brackets in document.xml")
	}
	if !strings.Contains(doc, "Sam &lt;Rivera&gt; &amp; Co") {
		t.Error("expected escaped name in document.xml")
	}
	if !strings.Contains(doc, "Shipped R&amp;D features") {
		t.Error("expected escaped ampersand in bullet text")
	}
}

func TestBuildResumeDocxAppliesPresentation(t *testing.T) {
	mapping := Mapping{
		TemplateID: "modern",
		Contact: Contact{
			Name:  "Sam Rivera",
			Email: "sam@example.com",
			Links: []string{"sam.dev"},
		},
		Summary:    "Summary text",
		Skills:     []Skill{{Name: "Go"}},
		Experience: []Experience{{Role: "Engineer", Company: "Acme"}},
		Presentation: &ResumePresentation{
			AccentColor:     "#7c3aed",
			TextColor:       "#202020",
			HeaderAlignment: "right",
			SectionOrder:    []string{"skills", "summary"},
			SectionAlignments: map[string]string{
				"skills":  "center",
				"summary": "right",
			},
		},
	}
	doc := readZipEntry(t, buildDocxDocument(t, mapping), "word/document.xml")

	for _, want := range []string{
		`<w:spacing w:after="40"/><w:jc w:val="right"/>`,                  // the header
		`<w:color w:val="7C3AED"/>`,                                       // accent name and headings
		`<w:color w:val="202020"/>`,                                       // text
		`<w:left w:val="single" w:sz="24" w:space="6" w:color="7C3AED"/>`, // Modern's accent bar
		`w:after="80"/><w:jc w:val="center"/>`,
		`w:after="80"/><w:jc w:val="right"/>`,
	} {
		if !strings.Contains(doc, want) {
			t.Errorf("document.xml missing presentation markup %q", want)
		}
	}
	skillsAt := strings.Index(doc, ">Skills<")
	summaryAt := strings.Index(doc, ">Summary<")
	if skillsAt < 0 || summaryAt < 0 || skillsAt >= summaryAt {
		t.Fatalf("section order not applied: skills=%d summary=%d", skillsAt, summaryAt)
	}
}

func TestBuildResumeDocxRejectsInvalidPresentationColors(t *testing.T) {
	mapping := Mapping{
		Contact: Contact{Name: "Sam Rivera"},
		Summary: "Summary text",
		Presentation: &ResumePresentation{
			AccentColor: "#nothex",
			TextColor:   "#12345",
		},
	}
	doc := readZipEntry(t, buildDocxDocument(t, mapping), "word/document.xml")
	if strings.Contains(doc, "nothex") || strings.Contains(doc, "12345") {
		t.Fatalf("invalid color leaked into document.xml: %s", doc)
	}
	if !strings.Contains(doc, `w:color="1F2937"`) {
		t.Fatal("Classic's own rule colour missing")
	}
}

func TestBuildResumeDocxAppliesAdvancedPresentation(t *testing.T) {
	scale := 1.5
	mapping := Mapping{
		Contact: Contact{Name: "Sam Rivera", Email: "sam@example.com"},
		Summary: "This section is intentionally hidden.",
		Experience: []Experience{{
			Role: "Platform Engineer", Company: "Acme",
			Bullets: []Bullet{{Text: "Built resilient systems"}},
		}},
		Presentation: &ResumePresentation{
			AccentColor:    "#7c3aed",
			FontFamily:     "sans",
			FontScale:      &scale,
			LineHeight:     "relaxed",
			PageMargin:     "wide",
			SectionSpacing: "airy",
			HeadingStyle:   "accent",
			HiddenSections: []string{"summary"},
			SectionTitles:  map[string]string{"experience": "Career impact"},
			LockedTargets:  []string{"section:experience"},
		},
	}
	doc := readZipEntry(t, buildDocxDocument(t, mapping), "word/document.xml")

	for _, want := range []string{
		`>Career impact<`,
		`<w:caps/>`,
		`w:ascii="Arial"`,                // a sans family replaces Classic's Georgia
		`<w:sz w:val="53"/>`,             // 22pt name × 1.2 (the clamped scale)
		`w:line="338" w:lineRule="auto"`, // relaxed
		`w:before="284"`,                 // airy
		`<w:shd w:val="clear"`,           // accent headings draw a tinted box
		`w:top="1296" w:right="1296" w:bottom="1296" w:left="1296"`,
	} {
		if !strings.Contains(doc, want) {
			t.Errorf("document.xml missing advanced presentation markup %q", want)
		}
	}
	for _, unwanted := range []string{"intentionally hidden", ">Summary<", `w:val="single" w:sz="6"`, "section:experience", "Georgia"} {
		if strings.Contains(doc, unwanted) {
			t.Errorf("document.xml contains ignored or hidden value %q", unwanted)
		}
	}
}

func TestBuildResumeDocxClampsScaleAndSupportsMonoPlainLayout(t *testing.T) {
	scale := 0.1
	mapping := Mapping{
		Contact: Contact{Name: "Mono Resume"},
		Skills:  []Skill{{Name: "Go"}},
		Presentation: &ResumePresentation{
			FontFamily:     "mono",
			FontScale:      &scale,
			LineHeight:     "compact",
			PageMargin:     "narrow",
			SectionSpacing: "tight",
			HeadingStyle:   "plain",
		},
	}
	doc := readZipEntry(t, buildDocxDocument(t, mapping), "word/document.xml")

	for _, want := range []string{
		`w:ascii="Courier New"`,
		`<w:sz w:val="18"/>`, // 10.5pt × 0.85
		`w:line="259" w:lineRule="auto"`,
		`w:before="120"`,
		`w:top="605" w:right="605" w:bottom="605" w:left="605"`,
	} {
		if !strings.Contains(doc, want) {
			t.Errorf("document.xml missing compact presentation markup %q", want)
		}
	}
	if strings.Contains(doc, "<w:pBdr>") || strings.Contains(doc, "<w:shd ") {
		t.Fatal("plain heading should not render rule or box decoration")
	}
}

func TestBuildResumeDocxHonorsTemplateID(t *testing.T) {
	tests := []struct {
		templateID string
		required   []string
		forbidden  []string
	}{
		{
			templateID: "classic",
			required: []string{
				`w:ascii="Georgia"`,
				`<w:jc w:val="center"/>`,
				`w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"`,
				`<w:bottom w:val="single" w:sz="6"`,
			},
		},
		{
			templateID: "executive",
			required:   []string{`w:ascii="Book Antiqua"`, `<w:bottom w:val="double"`, `<w:color w:val="1E2A44"/>`},
		},
		{
			templateID: "modern",
			required:   []string{`w:ascii="Calibri"`, `<w:left w:val="single" w:sz="24"`, `<w:color w:val="4338CA"/>`},
		},
		{
			templateID: "minimal",
			required:   []string{`w:ascii="Helvetica Neue"`, `w:top="1296"`},
			forbidden:  []string{`<w:pBdr>`, `<w:shd `},
		},
		{
			templateID: "unknown-template",
			required:   []string{`w:ascii="Georgia"`},
		},
	}
	for _, tc := range tests {
		t.Run(tc.templateID, func(t *testing.T) {
			document := readZipEntry(t, buildDocxDocument(t, Mapping{
				TemplateID: tc.templateID,
				Contact:    Contact{Name: "Template Resume"},
				Summary:    "Template body.",
			}), "word/document.xml")
			for _, required := range tc.required {
				if !strings.Contains(document, required) {
					t.Errorf("document.xml missing template marker %q", required)
				}
			}
			for _, forbidden := range tc.forbidden {
				if strings.Contains(document, forbidden) {
					t.Errorf("document.xml contains forbidden template marker %q", forbidden)
				}
			}
		})
	}
}

// Regression: XML 1.0 forbids C0 control characters other than tab/newline/CR.
// They routinely ride along in text pasted out of a PDF, and emitting one makes
// word/document.xml non-well-formed — which is exactly what makes Word refuse to
// open a .docx.
func TestBuildResumeDocxStripsXMLIllegalControlChars(t *testing.T) {
	m := Mapping{
		Contact: Contact{Name: "Sam\x0b Rivera"},
		Summary: "Led\x0c the platform\x00 team\x1f end to end",
		Experience: []Experience{{
			Company: "Acme", Role: "Engineer",
			Bullets: []Bullet{{Text: "Shipped\x08 a thing"}},
		}},
	}
	raw, err := json.Marshal(m)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	data, err := BuildResumeDocx(raw)
	if err != nil {
		t.Fatalf("BuildResumeDocx: %v", err)
	}
	doc := readZipEntry(t, data, "word/document.xml")

	dec := xml.NewDecoder(strings.NewReader(doc))
	for {
		_, err := dec.Token()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			t.Fatalf("document.xml not well-formed once control chars are present: %v", err)
		}
	}
	for _, bad := range []string{"\x0b", "\x0c", "\x00", "\x1f", "\x08"} {
		if strings.Contains(doc, bad) {
			t.Errorf("control char %q leaked into document.xml", bad)
		}
	}
	// Only the control characters are removed — the surrounding text survives.
	if !strings.Contains(doc, "Sam Rivera") {
		t.Errorf("name mangled beyond the control char:\n%s", doc)
	}
}

func TestBuildResumeDocxInvalidMapping(t *testing.T) {
	if _, err := BuildResumeDocx(json.RawMessage(`[1,2,3]`)); err == nil {
		t.Fatal("expected error for non-object mapping")
	}
}

func TestSanitizeExportFilename(t *testing.T) {
	cases := map[string]string{
		"Sam Rivera — Backend": "Sam_Rivera_Backend",
		"  ":                   "resume",
		"résumé/v2":            "resumev2",
		"Søren Łuczak Weiß":    "Soren_Luczak_Weiss",
		"a.b*c":                "abc",
	}
	for in, want := range cases {
		if got := sanitizeExportFilename(in); got != want {
			t.Errorf("sanitizeExportFilename(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestItoaLargeAndNegative(t *testing.T) {
	if got := itoa(12345); got != "12345" {
		t.Fatalf("itoa(12345) = %q, want 12345", got)
	}
	if got := itoa(-7); got != "-7" {
		t.Fatalf("itoa(-7) = %q, want -7", got)
	}
}

func TestExportDispositionKeepsLettersInAnyScript(t *testing.T) {
	if got := exportDisposition("Sam Rivera — Backend", "pdf"); got != `attachment; filename="Sam_Rivera_Backend.pdf"` {
		t.Fatalf("ascii title = %s", got)
	}
	got := exportDisposition(`Zoë Ångström — "lead"`, "docx")
	want := `attachment; filename="Zoe_Angstrom_lead.docx"; filename*=UTF-8''Zo%C3%AB_%C3%85ngstr%C3%B6m_lead.docx`
	if got != want {
		t.Fatalf("unicode title = %s, want %s", got, want)
	}
	if got := unicodeExportFilename("  ***  "); got != "resume" {
		t.Fatalf("empty title = %q", got)
	}
}
