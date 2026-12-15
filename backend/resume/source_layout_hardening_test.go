package resume

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"
)

func docxBody(paragraphs ...string) string {
	return `<?xml version="1.0"?><w:document ` + testDocxNS + `><w:body>` + strings.Join(paragraphs, "") +
		`<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/></w:sectPr></w:body></w:document>`
}

func docxPara(pPr, text, rPr string) string {
	if pPr != "" {
		pPr = `<w:pPr>` + pPr + `</w:pPr>`
	}
	return `<w:p>` + pPr + `<w:r><w:rPr>` + rPr + `</w:rPr><w:t xml:space="preserve">` + text + `</w:t></w:r></w:p>`
}

func TestReadDOCXLayoutCapsHeaderParts(t *testing.T) {
	files := map[string]string{"word/document.xml": docxBody(docxPara("", "Jordan Rivera", ""))}
	big := strings.Repeat("Jordan Rivera running header text ", 4000)
	for i := 0; i < 60; i++ {
		files[fmt.Sprintf("word/header%d.xml", i)] = `<w:hdr ` + testDocxNS + `><w:p><w:r><w:t>` + big + `</w:t></w:r></w:p></w:hdr>`
	}
	archive := buildTestZip(t, files)
	start := time.Now()
	doc, err := readDOCXLayoutDoc(archive)
	if err != nil {
		t.Fatal(err)
	}
	if elapsed := time.Since(start); elapsed > 2*time.Second {
		t.Errorf("header parts took %v", elapsed)
	}
	if len(doc.headerText) > maxDOCXHeaderText+maxDOCXFurnitureParts {
		t.Errorf("kept %d bytes of header text", len(doc.headerText))
	}
	if !doc.runningHeader {
		t.Error("the name in the header should still read as a running header")
	}
}

func TestReadDOCXLayoutReadsCurrentFormattingNotTrackedChanges(t *testing.T) {
	document := docxBody(
		docxPara(`<w:jc w:val="center"/><w:pPrChange w:id="1"><w:pPr><w:jc w:val="left"/></w:pPr></w:pPrChange>`,
			"Jordan Rivera", `<w:b/><w:sz w:val="48"/><w:rPrChange w:id="2"><w:rPr><w:sz w:val="20"/></w:rPr></w:rPrChange>`),
		docxPara("", "Engineer shipping services.", `<w:sz w:val="21"/>`),
	)
	doc, err := readDOCXLayoutDoc(buildTestZip(t, map[string]string{"word/document.xml": document}))
	if err != nil {
		t.Fatal(err)
	}
	name := doc.pages[0].lines[0]
	if name.size != 24 || !name.bold || name.align != "center" {
		t.Fatalf("name line = size %v bold %v align %q, want the current 24pt bold centred", name.size, name.bold, name.align)
	}
}

func TestReadDOCXLayoutThemeFontWinsOverExplicitFace(t *testing.T) {
	theme := `<?xml version="1.0"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:fontScheme name="Office">
<a:majorFont><a:latin typeface="Georgia"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`
	document := docxBody(docxPara("", "Jordan Rivera", `<w:rFonts w:ascii="Calibri" w:asciiTheme="majorHAnsi"/>`))
	doc, err := readDOCXLayoutDoc(buildTestZip(t, map[string]string{"word/document.xml": document, "word/theme/theme1.xml": theme}))
	if err != nil {
		t.Fatal(err)
	}
	if font := doc.pages[0].lines[0].font; font != "Georgia" {
		t.Fatalf("font = %q, want the theme's Georgia", font)
	}
}

func TestMatchSectionTitleIgnoresRoleLinesAndBuriedKeywords(t *testing.T) {
	for title, want := range map[string]string{
		"Research Engineer":             "",
		"Training Lead":                 "",
		"Senior Tools Developer":        "",
		"Work Experience":               "experience",
		"Experience Highlights":         "experience",
		"Research & Publications":       "publications",
		"Skills Summary":                "skills",
		"Notes on experience gathering": "",
	} {
		if got := matchSectionTitle(title); got != want {
			t.Errorf("matchSectionTitle(%q) = %q, want %q", title, got, want)
		}
	}
}

func TestAnalyzeSourceLayoutKeepsBoldRolesOutOfTheHeadings(t *testing.T) {
	bold := `<w:b/><w:sz w:val="22"/>`
	body := `<w:sz w:val="22"/>`
	document := docxBody(
		docxPara("", "Jordan Rivera", `<w:b/><w:sz w:val="44"/>`),
		docxPara("", "jordan@example.com | Chicago, IL", body),
		docxPara("", "Experience", bold),
		docxPara("", "Research Engineer", bold),
		docxPara("", "Acme Labs | 2020 – 2024", body),
		docxPara("", "Built an evaluation harness for ranking models.", body),
		docxPara("", "Education", bold),
		docxPara("", "B.S. Computer Science", bold),
	)
	layout, err := AnalyzeSourceLayout("cv.docx", docxContentType, buildTestZip(t, map[string]string{"word/document.xml": document}))
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(linesByRole(layout)["heading"], ","); got != "Experience,Education" {
		t.Fatalf("headings = %q", got)
	}
	if p := layout.Presentation; p != nil {
		if _, ok := p.SectionTitles["publications"]; ok {
			t.Fatalf("a role line became a section title: %+v", p.SectionTitles)
		}
		for _, id := range p.SectionOrder {
			if id == "publications" {
				t.Fatalf("section order = %v", p.SectionOrder)
			}
		}
	}
}

func TestAnalyzeSourceLayoutReadsTableDatesAsFlushRight(t *testing.T) {
	cell := func(inner string) string { return `<w:tc>` + inner + `</w:tc>` }
	row := func(role, dates string) string {
		return `<w:tr>` + cell(docxPara("", role, `<w:b/><w:sz w:val="22"/>`)) +
			cell(docxPara(`<w:jc w:val="right"/>`, dates, `<w:sz w:val="22"/>`)) + `</w:tr>`
	}
	document := docxBody(
		docxPara("", "Jordan Rivera", `<w:b/><w:sz w:val="44"/>`),
		docxPara("", "EXPERIENCE", `<w:b/><w:sz w:val="26"/>`),
		`<w:tbl>`+row("Senior Engineer", "2019 – Present")+`</w:tbl>`,
		docxPara("", "Led the payments platform rebuild.", `<w:sz w:val="22"/>`),
		`<w:tbl>`+row("Engineer", "2015 – 2019")+`</w:tbl>`,
		docxPara("", "Shipped the first mobile release.", `<w:sz w:val="22"/>`),
	)
	layout, err := AnalyzeSourceLayout("cv.docx", docxContentType, buildTestZip(t, map[string]string{"word/document.xml": document}))
	if err != nil {
		t.Fatal(err)
	}
	if layout.Style.DateAlign != "right" {
		t.Errorf("date align = %q, want right for dates in their own cell", layout.Style.DateAlign)
	}
	if layout.Style.Columns == 2 {
		t.Error("a role | dates row is not a two-column page")
	}
}

func TestSourceStyleCleaningWhitelistsFontNamesAndGlyphs(t *testing.T) {
	clean := sanitizeSourceStyle(&SourceStyle{
		BodyFont:         `x', serif) url(//evil`,
		HeadingFont:      "AT&T Sans",
		NameFont:         "Noto Sans JP 游ゴシック",
		BulletGlyph:      "1.",
		ContactSeparator: "(",
		BodySize:         10,
	})
	if clean == nil {
		t.Fatal("style vanished")
	}
	for _, font := range []string{clean.BodyFont, clean.HeadingFont} {
		if strings.ContainsAny(font, `'"()&;/\<>`) {
			t.Errorf("font %q kept a character that can break out", font)
		}
	}
	if clean.NameFont != "Noto Sans JP 游ゴシック" {
		t.Errorf("name font = %q, want letters of any script kept", clean.NameFont)
	}
	if clean.BulletGlyph != "" || clean.ContactSeparator != "" {
		t.Errorf("glyphs = %q / %q, want a list number and a paren dropped", clean.BulletGlyph, clean.ContactSeparator)
	}
	if got := sanitizeSourceStyle(&SourceStyle{BulletGlyph: "▪"}); got == nil || got.BulletGlyph != "▪" {
		t.Errorf("a real bullet glyph was dropped: %+v", got)
	}
	if got := cleanFontName(`ABCDEF+Evil"Font<x>`); strings.ContainsAny(got, `"<>`) {
		t.Errorf("cleanFontName = %q", got)
	}

	// Other templates carry the style along, but only ever its clean form.
	resolved := resolvedResumePresentation("modern", &ResumePresentation{SourceStyle: &SourceStyle{BulletGlyph: "<x>"}})
	if resolved.SourceStyle != nil {
		t.Errorf("an all-invalid style survived resolution: %+v", resolved.SourceStyle)
	}
}

func TestDocxEscapesFontNames(t *testing.T) {
	props := newDocxPresentation(nil).fontRunProperties(`A&B "Sans"`, 20, false, "")
	if !strings.Contains(props, `w:ascii="A&amp;B &quot;Sans&quot;"`) {
		t.Fatalf("font name not escaped: %s", props)
	}
}

func TestHandSetExportsHonourTitleCaseHeadings(t *testing.T) {
	m := originalTemplateMapping(t)
	m.Presentation.SourceStyle.HeadingCase = "title"
	m.Presentation.SectionTitles = map[string]string{"experience": "work history"}
	doc := readZipEntry(t, buildDocxDocument(t, m), "word/document.xml")
	if !strings.Contains(doc, ">Work History<") || strings.Contains(doc, "<w:caps/>") {
		t.Errorf("DOCX heading not in title case")
	}
	pdfTextOperation(t, buildPDFString(t, m), "Work History")
}

func TestPreviewSkipsTheLayoutForAnUnreadableFile(t *testing.T) {
	h := newTestHandler(newOriginalFileFakeStore(), fakeProfiles{}, fakeAuth{p: freeUploader(t)}, nil)
	req := multipartResumeRequest(t, "scan.pdf", "application/pdf", layoutTestPDF(t, "0 g 72 600 468 0.8 re f"))
	req.URL.Path = "/api/resumes/preview"
	rec := serve(t, h, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	var body map[string]json.RawMessage
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if _, ok := body["sourceLayout"]; ok {
		t.Fatal("an unreadable file must not be measured on the anonymous preview path")
	}
}
