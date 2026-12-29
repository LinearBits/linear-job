package resume

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

func TestBuildResumePDFSectionBulletStyles(t *testing.T) {
	t.Parallel()
	m := classicSerifMapping()
	m.Presentation = &ResumePresentation{SectionBulletStyles: map[string]string{
		"experience": "square",
		"projects":   "dash",
	}}
	document := buildPDFString(t, m)
	if !strings.Contains(document, " re f\n") || !strings.Contains(document, `(\226) Tj`) {
		t.Fatal("expected a square and a dash")
	}
	for _, text := range []string{m.Experience[0].Bullets[0].Text, m.Projects[0].Bullets[0].Text} {
		if !strings.Contains(document, text) {
			t.Errorf("missing selectable text %q", text)
		}
	}
}

func TestBuildResumePDFOriginalTemplateUsesTheFileDesign(t *testing.T) {
	m := originalTemplateMapping(t)
	document := buildPDFString(t, m)

	// The name keeps the file's serif face at the file's own size.
	if op := pdfTextOperation(t, document, "Jordan Rivera"); !strings.Contains(op, "/F4 26.0 Tf ") {
		t.Errorf("name operation %q, want Times-Bold 26pt", op)
	}
	// Headings: uppercase, bold sans, the file's blue, with a rule under them.
	heading := pdfTextOperation(t, document, "EXPERIENCE")
	if !strings.Contains(heading, "/F2 12.0 Tf ") || !strings.HasPrefix(heading, fmt.Sprintf("%.4f ", float64(0x1f)/255)) {
		t.Errorf("heading operation %q, want Helvetica-Bold 12pt in #1f4f78", heading)
	}
	if !strings.Contains(document, "0.75 w 0.1216 0.3098 0.4706 RG") {
		t.Error("headings lost the file's rule")
	}
	// Dates sit flush against the right margin in the muted meta colour.
	margin := 1210.0 / 20 // the file's 0.84in, in whole twips
	dates := "April 2018 - June 2026"
	sans := pdfFace{family: "sans"}
	want := pdfPageW - margin - sans.width(dates, 9)
	if x := pdfTextX(t, document, dates); x < want-0.02 || x > want+0.02 {
		t.Errorf("dates x = %.2f, want flush right at %.2f", x, want)
	}
	if op := pdfTextOperation(t, document, dates); !strings.HasPrefix(op, "0.4000 0.4000 0.4000 rg") {
		t.Errorf("dates operation %q, want the file's #666666", op)
	}
	// The file's own contact order and separator, and a real bullet glyph.
	pdfTextOperation(t, document, "jordan@example.com | +1 555 0100 | Berwyn, IL | linearbits.com")
	if !strings.Contains(document, `(\225) Tj`) {
		t.Error("bullets lost the file's glyph")
	}
	// The file had neither a running header nor page numbers.
	if strings.Contains(document, "(1) Tj") {
		t.Error("the export must not add page numbers the file did not have")
	}

	// A design change after upload wins: a new accent recolours the headings.
	m.Presentation.AccentColor = "#0F766E"
	if op := pdfTextOperation(t, buildPDFString(t, m), "EXPERIENCE"); !strings.HasPrefix(op, "0.0588 0.4627 0.4314 rg") {
		t.Errorf("accent change ignored: %q", op)
	}
}

func TestBuildResumePDFOriginalTemplateTextIsExtractable(t *testing.T) {
	raw, err := json.Marshal(originalTemplateMapping(t))
	if err != nil {
		t.Fatal(err)
	}
	data, err := BuildResumePDF(raw)
	if err != nil {
		t.Fatal(err)
	}
	text, err := extractPDFText(data)
	if err != nil {
		t.Fatalf("generated PDF is not readable: %v", err)
	}
	for _, want := range []string{"Jordan Rivera", "EXPERIENCE", "Senior Software Engineer", "Owned delivery", "Maharishi"} {
		if !strings.Contains(text, want) {
			t.Errorf("extracted text missing %q\n%s", want, text)
		}
	}
}

func TestBuildResumePDFHandSetRunningHeaderAndPageNumbers(t *testing.T) {
	m := classicSerifMapping()
	bullets := make([]Bullet, 90)
	for i := range bullets {
		bullets[i] = Bullet{Text: "Shipped a meaningful improvement that moved a real metric by a measurable amount."}
	}
	m.Experience[0].Bullets = bullets
	document := buildPDFString(t, m)
	pages := strings.Count(document, "<< /Type /Page /Parent")
	if pages < 2 {
		t.Fatalf("pages = %d, want the long résumé to paginate", pages)
	}
	for page := 1; page <= pages; page++ {
		if !strings.Contains(document, fmt.Sprintf("(%d) Tj", page)) {
			t.Errorf("page %d is not numbered", page)
		}
	}
	// The name repeats small on later pages only.
	if got := strings.Count(document, "(Jordan Rivera) Tj"); got != pages {
		t.Errorf("name drawn %d times, want once per page (%d)", got, pages)
	}
}

func TestPDFGlyphMapsFileGlyphsToWinAnsi(t *testing.T) {
	for glyph, want := range map[string]string{
		"":  pdfGlyphBullet,
		"•": pdfGlyphBullet,
		"▪": pdfGlyphBullet,
		"·": pdfGlyphMiddot,
		"–": pdfGlyphEnDash,
		"—": pdfGlyphEmDash,
		"|": "|",
		"-": "-",
	} {
		if got := pdfGlyph(glyph, pdfGlyphBullet); got != want {
			t.Errorf("pdfGlyph(%q) = %q, want %q", glyph, got, want)
		}
	}
	var buf bytes.Buffer
	pdfTextOp(&buf, pdfRun{face: pdfFace{family: "sans"}, size: 10}, "a"+pdfGlyphMiddot+"b (c)", 0, 0)
	if !strings.Contains(buf.String(), `(a\267b \(c\)) Tj`) {
		t.Errorf("glyph or escape lost: %q", buf.String())
	}
}

func TestBuildResumePDFHandSetWrapsLongLinesInsideTheMargins(t *testing.T) {
	m := originalTemplateMapping(t)
	m.Summary = strings.Repeat("Delivered measurable improvements across distributed systems. ", 12) +
		strings.Repeat("x", 300)
	document := buildPDFString(t, m)
	margin := 1210.0 / 20 // the file's 0.84in, in whole twips
	for _, line := range strings.Split(document, "\n") {
		if !strings.Contains(line, " Td (") || !strings.Contains(line, "Delivered") && !strings.Contains(line, "xxxx") {
			continue
		}
		var r, g, b, size, x, y float64
		var font string
		if _, err := fmt.Sscanf(line, "%f %f %f rg BT /%s %f Tf %f %f Td", &r, &g, &b, &font, &size, &x, &y); err != nil {
			t.Fatalf("parse %q: %v", line, err)
		}
		text := line[strings.Index(line, "Td (")+4 : strings.LastIndex(line, ") Tj")]
		face := pdfFace{family: "sans"}
		if right := x + face.width(text, size); right > pdfPageW-margin+0.01 || x < margin-0.01 {
			t.Errorf("line %q runs from %.2f to %.2f, outside the margins", text[:20], x, right)
		}
	}
}

func TestOriginalHandSetColoursAccentHeadingsPickedInDesign(t *testing.T) {
	m := classicSerifMapping()
	m.TemplateID = originalTemplateID
	m.Presentation = &ResumePresentation{SourceStyle: &SourceStyle{BodySize: 10.5, BodyFamily: "sans"}}
	m.Presentation = resolvedResumePresentation(m.TemplateID, m.Presentation)
	if got := originalHandSet(m).spec.headingColor; got != "" {
		t.Fatalf("measured black headings came out %q", got)
	}
	m.Presentation.HeadingStyle = "accent"
	if got := originalHandSet(m).spec.headingColor; got != accentHeadingFallback {
		t.Errorf("accent headings on an uncoloured file = %q, want %q", got, accentHeadingFallback)
	}
	m.Presentation.AccentColor = "#0F766E"
	if got := originalHandSet(m).spec.headingColor; got != "0F766E" {
		t.Errorf("accent headings = %q, want the accent", got)
	}
}
