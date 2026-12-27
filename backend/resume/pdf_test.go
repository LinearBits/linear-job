package resume

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"strings"
	"testing"
)

func samplePDFMapping() json.RawMessage {
	m := Mapping{
		Contact: Contact{Name: "Sam Rivera", Email: "s@example.com", Location: "Remote"},
		Summary: "Backend engineer building Go services on Postgres and AWS.",
		Skills:  []Skill{{Name: "Go"}, {Name: "PostgreSQL"}},
		Experience: []Experience{{
			Company: "Acme", Role: "Backend Engineer", Start: "2020", End: "2024",
			Bullets: []Bullet{{Text: "Cut p99 latency 40% by caching hot queries"}},
		}},
		Certifications: []Certification{{Name: "AWS Certified", Issuer: "Amazon"}},
		Awards:         []string{"Employee of the Year"},
	}
	raw, _ := json.Marshal(m)
	return raw
}

func buildPDFString(t *testing.T, m Mapping) string {
	t.Helper()
	raw, err := json.Marshal(m)
	if err != nil {
		t.Fatalf("marshal mapping: %v", err)
	}
	data, err := BuildResumePDF(raw)
	if err != nil {
		t.Fatalf("BuildResumePDF: %v", err)
	}
	return string(data)
}

func pdfTextOperation(t *testing.T, document, text string) string {
	t.Helper()
	needle := "(" + pdfEscape(pdfSanitize(text)) + ") Tj"
	for _, line := range strings.Split(document, "\n") {
		if strings.Contains(line, needle) {
			return line
		}
	}
	t.Fatalf("PDF text operation missing %q", text)
	return ""
}

// pdfFaceByResource is the face behind each page font resource.
var pdfFaceByResource = map[string]pdfFace{
	"F1": {family: "sans"}, "F2": {family: "sans", bold: true}, "F7": {family: "sans", italic: true},
	"F3": {family: "serif"}, "F4": {family: "serif", bold: true}, "F8": {family: "serif", italic: true},
	"F5": {family: "mono"}, "F6": {family: "mono", bold: true}, "F9": {family: "mono", italic: true},
}

// pdfTextExtent is where a text operation starts and ends on the line.
func pdfTextExtent(t *testing.T, document, text string) (x0, x1 float64) {
	t.Helper()
	operation := pdfTextOperation(t, document, text)
	var track float64
	if at := strings.Index(operation, "BT "); at >= 0 && strings.Contains(operation, " Tc /") {
		if _, err := fmt.Sscanf(operation[at+3:], "%f", &track); err != nil {
			t.Fatalf("parse tracking from %q: %v", operation, err)
		}
	}
	var resource string
	var size, x float64
	at := strings.Index(operation, " /F")
	if _, err := fmt.Sscanf(operation[at+2:], "%s %f Tf %f", &resource, &size, &x); err != nil {
		t.Fatalf("parse %q: %v", operation, err)
	}
	run := pdfRun{face: pdfFaceByResource[resource], size: size, track: track}
	return x, x + run.width(pdfSanitize(text))
}

func pdfTextX(t *testing.T, document, text string) float64 {
	t.Helper()
	operation := pdfTextOperation(t, document, text)
	parts := strings.SplitN(operation, " Tf ", 2)
	if len(parts) != 2 {
		t.Fatalf("PDF text operation has no font marker: %q", operation)
	}
	var x float64
	if _, err := fmt.Sscanf(parts[1], "%f", &x); err != nil {
		t.Fatalf("parse x-position from %q: %v", operation, err)
	}
	return x
}

// The whole point of the server PDF is selectable, machine-readable text (an ATS
// must be able to parse it). Prove it by reading the bytes back with a real PDF
// text extractor rather than just checking the file is well-formed.
func TestBuildResumePDFTextIsExtractable(t *testing.T) {
	data, err := BuildResumePDF(samplePDFMapping())
	if err != nil {
		t.Fatalf("BuildResumePDF: %v", err)
	}
	if !bytes.HasPrefix(data, []byte("%PDF-1.4")) {
		t.Fatal("missing PDF header")
	}
	if !bytes.Contains(data, []byte("%%EOF")) {
		t.Fatal("missing EOF marker")
	}

	text, err := extractPDFText(data)
	if err != nil {
		t.Fatalf("generated PDF is not readable: %v", err)
	}

	for _, want := range []string{
		"Sam Rivera", "s@example.com", "Backend engineer", "PostgreSQL",
		"Acme", "latency", "AWS Certified", "Employee of the Year",
	} {
		// Classic sets the name in capitals.
		if !strings.Contains(strings.ToLower(text), strings.ToLower(want)) {
			t.Errorf("extracted PDF text missing %q\n--- got ---\n%s", want, text)
		}
	}
}

func TestBuildResumePDFInvalidMapping(t *testing.T) {
	if _, err := BuildResumePDF(json.RawMessage(`[1,2,3]`)); err == nil {
		t.Fatal("expected an error for a non-object mapping")
	}
}

func TestBuildResumePDFPaginates(t *testing.T) {
	// Enough bullets to overflow one page — the writer must emit multiple pages.
	bullets := make([]Bullet, 90)
	for i := range bullets {
		bullets[i] = Bullet{Text: "Shipped a meaningful improvement that moved a real metric by a measurable amount."}
	}
	m := Mapping{
		Contact:    Contact{Name: "Sam Rivera"},
		Experience: []Experience{{Company: "Acme", Role: "Engineer", Bullets: bullets}},
	}
	raw, _ := json.Marshal(m)
	data, err := BuildResumePDF(raw)
	if err != nil {
		t.Fatalf("BuildResumePDF: %v", err)
	}
	if pages := bytes.Count(data, []byte("<< /Type /Page /Parent")); pages < 2 {
		t.Fatalf("pages = %d, want >= 2 (content should paginate)", pages)
	}
}

func TestBuildResumePDFAppliesPresentationColors(t *testing.T) {
	document := buildPDFString(t, Mapping{
		TemplateID: "faang",
		Contact: Contact{
			Name:     "Sam Rivera",
			Email:    "s@example.com",
			Location: "Remote",
			Links:    []string{"portfolio.example"},
		},
		Summary: "Color-aware resume body.",
		Presentation: &ResumePresentation{
			AccentColor: "#336699",
			TextColor:   "#123456",
		},
	})

	const accentFill = "0.2000 0.4000 0.6000 rg"
	const textFill = "0.0706 0.2039 0.3373 rg"
	if operation := pdfTextOperation(t, document, "SUMMARY"); !strings.HasPrefix(operation, accentFill+" ") {
		t.Errorf("heading colour operation = %q, want the accent", operation)
	}
	for _, text := range []string{"Sam Rivera", "s@example.com", "portfolio.example", "Color-aware resume body."} {
		if operation := pdfTextOperation(t, document, text); !strings.HasPrefix(operation, textFill+" ") {
			t.Errorf("%q colour operation = %q, want the text colour", text, operation)
		}
	}
	if rule := "0.75 w 0.2000 0.4000 0.6000 RG"; !strings.Contains(document, rule) {
		t.Errorf("section rule missing the accent stroke %q", rule)
	}
}

func TestBuildResumePDFAppliesHeaderAndSectionAlignment(t *testing.T) {
	document := buildPDFString(t, Mapping{
		TemplateID: "modern",
		Contact:    Contact{Name: "Right Header", Email: "right@example.com"},
		Summary:    "Centered summary.",
		Skills:     []Skill{{Name: "Go"}},
		Presentation: &ResumePresentation{
			HeaderAlignment: "right",
			SectionAlignments: map[string]string{
				"summary": "center",
				"skills":  "right",
			},
		},
	})
	margin := 1008.0 / 20 // Modern's 0.7in, in whole twips
	for _, text := range []string{"Right Header", "right@example.com", "Go"} {
		if _, right := pdfTextExtent(t, document, text); math.Abs(right-(pdfPageW-margin)) > 0.05 {
			t.Errorf("%q ends at %.2f, want flush right at %.2f", text, right, pdfPageW-margin)
		}
	}
	left, right := pdfTextExtent(t, document, "Centered summary.")
	if mid := (left + right) / 2; math.Abs(mid-pdfPageW/2) > 0.05 {
		t.Errorf("centred summary midpoint = %.2f, want %.2f", mid, pdfPageW/2)
	}
}

func TestBuildResumePDFUsesResolvedSectionOrder(t *testing.T) {
	document := buildPDFString(t, Mapping{
		Contact:    Contact{Name: "Sam Rivera"},
		Summary:    "Summary body.",
		Skills:     []Skill{{Name: "Go"}},
		Experience: []Experience{{Company: "Acme", Role: "Engineer"}},
		Presentation: &ResumePresentation{
			SectionOrder: []string{"experience", "summary", "experience", "unsupported"},
		},
	})

	experienceAt := strings.Index(document, "(EXPERIENCE) Tj")
	summaryAt := strings.Index(document, "(SUMMARY) Tj")
	skillsAt := strings.Index(document, "(SKILLS) Tj")
	if experienceAt < 0 || summaryAt < 0 || skillsAt < 0 {
		t.Fatalf("missing section headings: experience=%d summary=%d skills=%d", experienceAt, summaryAt, skillsAt)
	}
	if !(experienceAt < summaryAt && summaryAt < skillsAt) {
		t.Errorf("section order positions = experience:%d summary:%d skills:%d", experienceAt, summaryAt, skillsAt)
	}
}

func TestBuildResumePDFIgnoresInvalidPresentationColors(t *testing.T) {
	document := buildPDFString(t, Mapping{
		Contact: Contact{Name: "Default Name", Email: "default@example.com"},
		Summary: "Default body.",
		Presentation: &ResumePresentation{
			AccentColor: "#12GG99",
			TextColor:   "navy",
		},
	})

	// Classic's own text colour, #1f2937, everywhere.
	const classicFill = "0.1216 0.1608 0.2157 rg"
	for _, text := range []string{"DEFAULT NAME", "default@example.com", "SUMMARY", "Default body."} {
		if operation := pdfTextOperation(t, document, text); !strings.HasPrefix(operation, classicFill+" ") {
			t.Errorf("%q colour operation = %q, want Classic's own colour", text, operation)
		}
	}
	if rule := "0.75 w 0.1216 0.1608 0.2157 RG"; !strings.Contains(document, rule) {
		t.Errorf("invalid accent should keep the template's rule stroke %q", rule)
	}
}

func TestBuildResumePDFSkipsEmptyCertifications(t *testing.T) {
	document := buildPDFString(t, Mapping{
		Contact:        Contact{Name: "Sam Rivera"},
		Certifications: []Certification{{}},
	})
	if strings.Contains(document, "(CERTIFICATIONS) Tj") {
		t.Fatal("empty certifications emitted a section heading")
	}
}

func TestBuildResumePDFAppliesAdvancedPresentation(t *testing.T) {
	scale := 1.5
	document := buildPDFString(t, Mapping{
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
			PageMargin:     "narrow",
			SectionSpacing: "airy",
			HeadingStyle:   "accent",
			HiddenSections: []string{"summary"},
			SectionTitles:  map[string]string{"experience": "Career impact"},
			LockedTargets:  []string{"section:experience"},
		},
	})

	if strings.Contains(document, "(SUMMARY) Tj") || strings.Contains(document, "intentionally hidden") {
		t.Fatal("hidden summary leaked into PDF")
	}
	if !strings.Contains(document, "(CAREER IMPACT) Tj") {
		t.Fatal("custom section title missing from PDF")
	}
	// A sans family replaces Classic's serif; the scale clamps to 1.2 (22pt → 26.5pt).
	if operation := pdfTextOperation(t, document, "SAM RIVERA"); !strings.Contains(operation, "/F2 26.5 Tf ") {
		t.Errorf("sans name face or clamped scale missing: %q", operation)
	}
	if operation := pdfTextOperation(t, document, "Platform Engineer"); !strings.Contains(operation, " Tf 30.25 ") {
		t.Errorf("narrow margin missing from the entry: %q", operation)
	}
	if !strings.Contains(document, " re f") {
		t.Fatal("accent heading should draw its tinted box")
	}
	if strings.Contains(document, "0.75 w") {
		t.Fatal("a boxed heading should not also draw a rule")
	}
	if strings.Contains(document, "section:experience") {
		t.Fatal("editor-only lock metadata leaked into PDF")
	}
	extracted, err := extractPDFText([]byte(document))
	if err != nil {
		t.Fatalf("styled PDF is not readable: %v", err)
	}
	for _, want := range []string{"SAM RIVERA", "CAREER IMPACT", "Platform Engineer", "Built resilient systems"} {
		if !strings.Contains(extracted, want) {
			t.Errorf("styled PDF extracted text missing %q: %s", want, extracted)
		}
	}
}

func TestBuildResumePDFSupportsMonoPlainCompactWideLayout(t *testing.T) {
	scale := 0.1
	document := buildPDFString(t, Mapping{
		Contact: Contact{Name: "Mono Resume"},
		Skills:  []Skill{{Name: "Go"}},
		Presentation: &ResumePresentation{
			FontFamily:     "mono",
			FontScale:      &scale,
			LineHeight:     "compact",
			PageMargin:     "wide",
			SectionSpacing: "tight",
			HeadingStyle:   "plain",
		},
	})

	if operation := pdfTextOperation(t, document, "MONO RESUME"); !strings.Contains(operation, "/F6 ") {
		t.Errorf("mono name face missing: %q", operation)
	}
	if operation := pdfTextOperation(t, document, "Go"); !strings.Contains(operation, "/F5 9.0 Tf 64.80 ") {
		t.Errorf("mono body face, minimum scale, or wide margin missing: %q", operation)
	}
	if strings.Contains(document, "0.75 w") || strings.Contains(document, " re f") {
		t.Fatal("plain heading should not render rule or box decoration")
	}
}

func TestBuildResumePDFWrapsLongRightAlignedBoxedSectionTitles(t *testing.T) {
	title := strings.Repeat("Long custom heading ", 12)
	document := buildPDFString(t, Mapping{
		Contact: Contact{Name: "Sam Rivera"},
		Summary: "Summary body.",
		Presentation: &ResumePresentation{
			HeadingStyle:  "accent",
			SectionTitles: map[string]string{"summary": title},
			SectionAlignments: map[string]string{
				"summary": "right",
			},
		},
	})

	const margin = 54.0 // Classic's 0.75in
	rectangles := 0
	for _, operation := range strings.Split(document, "\n") {
		if !strings.HasSuffix(operation, " re f") {
			continue
		}
		var r, g, b, x, y, width, height float64
		if _, err := fmt.Sscanf(operation, "%f %f %f rg %f %f %f %f re f", &r, &g, &b, &x, &y, &width, &height); err != nil {
			t.Fatalf("parse box rectangle %q: %v", operation, err)
		}
		rectangles++
		if x < margin-0.01 || x+width > pdfPageW-margin+0.01 {
			t.Errorf("box rectangle spans %.2f–%.2f, want inside the margins", x, x+width)
		}
	}
	if rectangles < 2 {
		t.Fatalf("long title rendered %d box rectangles, want wrapped lines", rectangles)
	}
}

func TestBuildResumePDFKeepsHeadingsWithTheirContent(t *testing.T) {
	bullets := make([]Bullet, 40)
	for i := range bullets {
		bullets[i] = Bullet{Text: "Shipped a meaningful improvement that moved a real metric."}
	}
	m := Mapping{
		Contact:    Contact{Name: "Sam Rivera"},
		Summary:    strings.Repeat("Summary sentence. ", 20),
		Experience: []Experience{{Role: "Engineer", Company: "Acme", Bullets: bullets}},
		Skills:     []Skill{{Name: "Go"}, {Name: "SQL"}},
		Awards:     []string{"Award one", "Award two"},
	}
	for _, templateID := range []string{"classic", "modern", "editorial", "atlas", "timeline"} {
		m.TemplateID = templateID
		document := buildPDFString(t, m)
		pages := strings.Split(document, "endstream")
		for i, page := range pages[:len(pages)-1] {
			var last string
			for _, line := range strings.Split(page, "\n") {
				if strings.Contains(line, ") Tj") {
					last = line
				}
			}
			for _, heading := range []string{"(SUMMARY)", "(EXPERIENCE)", "(SKILLS)", "(AWARDS)", "(Summary)", "(Experience)"} {
				if strings.Contains(last, heading+" Tj") {
					t.Errorf("%s page %d ends on its heading %s", templateID, i+1, heading)
				}
			}
		}
	}
}

func TestBuildResumePDFRightAlignedBulletLinesShareRightEdge(t *testing.T) {
	text := strings.Repeat("Shipped measurable platform improvements across multiple services ", 3)
	document := buildPDFString(t, Mapping{
		TemplateID: "modern",
		Contact:    Contact{Name: "Sam Rivera"},
		Experience: []Experience{{
			Role:    "Engineer",
			Bullets: []Bullet{{Text: text}},
		}},
		Presentation: &ResumePresentation{
			SectionAlignments: map[string]string{"experience": "right"},
		},
	})

	want := pdfPageW - 1008.0/20
	edges := 0
	for _, line := range strings.Split(document, "\n") {
		if !strings.Contains(line, "Shipped") && !strings.Contains(line, "services") && !strings.Contains(line, "platform") {
			continue
		}
		var resource string
		var r, g, b, size, x, y float64
		if _, err := fmt.Sscanf(line, "%f %f %f rg BT /%s %f Tf %f %f Td", &r, &g, &b, &resource, &size, &x, &y); err != nil {
			continue
		}
		literal := line[strings.Index(line, "Td (")+4 : strings.LastIndex(line, ") Tj")]
		literal = strings.ReplaceAll(literal, `\225`, pdfGlyphBullet)
		run := pdfRun{face: pdfFaceByResource[resource], size: size}
		if right := x + run.width(literal); math.Abs(right-want) > 0.05 {
			t.Errorf("bullet line %q ends at %.2f, want %.2f", literal, right, want)
		}
		edges++
	}
	if edges < 2 {
		t.Fatalf("right-aligned bullet did not wrap: %d lines", edges)
	}
}

// Regression: dropping an accented letter corrupts a person's name on their own
// résumé, so every Latin letter must fold to an ASCII equivalent rather than vanish.
func TestPDFSanitizeFoldsAccentedNames(t *testing.T) {
	cases := map[string]string{
		"Łukasz Straßer":    "Lukasz Strasser",
		"José Núñez":        "Jose Nunez",
		"Zoë Çelik":         "Zoe Celik",
		"Søren Kierkegaard": "Soren Kierkegaard",
		"Ægir Œuvre":        "AEgir OEuvre",
		"Dvořák Škoda":      "Dvorak Skoda",
	}
	for in, want := range cases {
		if got := pdfSanitize(in); got != want {
			t.Errorf("pdfSanitize(%q) = %q, want %q", in, got, want)
		}
	}
	// Scripts with no ASCII equivalent are still dropped (Helvetica has no glyph),
	// but must not corrupt the surrounding ASCII.
	if got := pdfSanitize("Sam 日本 Rivera"); got != "Sam  Rivera" {
		t.Errorf("pdfSanitize(CJK) = %q", got)
	}
}

func TestPDFSanitizeAndEscape(t *testing.T) {
	// Smart punctuation is transliterated; unsupported glyphs are dropped.
	if got := pdfSanitize("Café — “quoted” ’s 日本"); !strings.Contains(got, "Cafe") ||
		strings.ContainsRune(got, '—') || strings.ContainsRune(got, '日') {
		t.Fatalf("pdfSanitize = %q", got)
	}
	// Literal-string metacharacters are escaped.
	if got := pdfEscape(`a(b)c\d`); got != `a\(b\)c\\d` {
		t.Fatalf("pdfEscape = %q", got)
	}
}
