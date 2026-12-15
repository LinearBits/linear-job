package resume

import (
	"archive/zip"
	"bytes"
	"compress/zlib"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"testing"
)

func layoutTestPDF(t *testing.T, content string) []byte {
	t.Helper()
	var stream bytes.Buffer
	zw := zlib.NewWriter(&stream)
	_, _ = zw.Write([]byte(content))
	_ = zw.Close()
	objects := map[int]string{
		1: "<< /Type /Catalog /Pages 2 0 R >>",
		2: "<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 612 792] >>",
		3: "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >> >> /Contents 7 0 R >>",
		4: "<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold /Encoding /WinAnsiEncoding >>",
		5: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
		6: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
		7: fmt.Sprintf("<< /Filter /FlateDecode /Length %d >>\nstream\n%s\nendstream", stream.Len(), stream.String()),
	}
	nums := make([]int, 0, len(objects))
	for n := range objects {
		nums = append(nums, n)
	}
	sort.Ints(nums)
	var b bytes.Buffer
	b.WriteString("%PDF-1.7\n")
	for _, n := range nums {
		fmt.Fprintf(&b, "%d 0 obj\n%s\nendobj\n", n, objects[n])
	}
	b.WriteString("trailer\n<< /Root 1 0 R >>\n%%EOF\n")
	return b.Bytes()
}

// A one-page résumé: a Times name, blue ruled uppercase headings, bold
// roles with dates set flush right, grey meta lines, "•" bullets that wrap
// under their words, and "Category: a, b" skill lines.
func styledResumePDF(t *testing.T) []byte {
	return layoutTestPDF(t, strings.Join([]string{
		"BT /F1 26 Tf 54 740 Td (Jordan Rivera) Tj ET",
		"BT /F3 9.5 Tf 54 722 Td (jordan@example.com | +1 555 010 0100 | Chicago, IL) Tj ET",
		"0.12 0.31 0.47 rg BT /F2 12 Tf 54 694 Td (EXPERIENCE) Tj ET",
		"0.12 0.31 0.47 RG 0.8 w 54 689 m 558 689 l S 0 g",
		"BT /F2 10.5 Tf 54 674 Td (Senior Engineer) Tj ET",
		"BT /F3 10 Tf 480 674 Td (2019 - Present) Tj ET",
		"0.4 g BT /F3 9.5 Tf 54 661 Td (Acme Corp | Chicago, IL) Tj ET 0 g",
		"BT /F3 10 Tf 54 646 Td (\\225) Tj ET",
		"BT /F3 10 Tf 66 646 Td (Cut deploy time by 40% across thirty services and) Tj ET",
		"BT /F3 10 Tf 66 632 Td (four teams.) Tj ET",
		"BT /F3 10 Tf 54 618 Td (\\225) Tj ET",
		"BT /F3 10 Tf 66 618 Td (Led the on-call rotation for payments) Tj ET",
		"0.12 0.31 0.47 rg BT /F2 12 Tf 54 590 Td (SKILLS) Tj ET",
		"0.12 0.31 0.47 RG 0.8 w 54 585 m 558 585 l S 0 g",
		"BT /F3 10 Tf 54 570 Td (Languages: Go, Java, Python) Tj ET",
		"BT /F3 10 Tf 54 556 Td (Cloud: AWS, Kubernetes, Terraform) Tj ET",
	}, "\n"))
}

func linesByRole(layout *SourceLayout) map[string][]string {
	out := map[string][]string{}
	for _, page := range layout.Pages {
		for _, line := range page.Lines {
			out[line.Role] = append(out[line.Role], line.Text)
		}
	}
	return out
}

func TestAnalyzeSourceLayoutReadsAPDFDesign(t *testing.T) {
	layout, err := AnalyzeSourceLayout("cv.pdf", "application/pdf", styledResumePDF(t))
	if err != nil || layout == nil {
		t.Fatalf("layout=%v err=%v", layout, err)
	}
	if layout.Format != "pdf" || layout.PageCount != 1 || layout.TemplateID != originalTemplateID {
		t.Fatalf("layout header = %s/%d/%s", layout.Format, layout.PageCount, layout.TemplateID)
	}
	s := layout.Style
	if s.NameFont != "Times" || s.NameFamily != "serif" || s.NameSize != 26 || s.NameCase != "asis" {
		t.Errorf("name style = %+v", s)
	}
	if s.HeadingFont != "Helvetica" || s.HeadingSize != 12 || s.HeadingCase != "upper" || s.HeadingColor != "#1f4f78" || !s.HeadingRule {
		t.Errorf("heading style = %+v", s)
	}
	if s.HeadingBold == nil || !*s.HeadingBold {
		t.Errorf("headings should read bold")
	}
	if s.BodyFont != "Helvetica" || s.BodyFamily != "sans" || s.BodySize != 10 {
		t.Errorf("body style = %+v", s)
	}
	if s.DateAlign != "right" || s.BulletGlyph != "•" || s.ContactSeparator != "|" || s.MetaColor != "#666666" {
		t.Errorf("detail style = %+v", s)
	}
	if strings.Join(s.ContactOrder, ",") != "email,phone,location" {
		t.Errorf("contact order = %v", s.ContactOrder)
	}
	if s.HeaderAlign != "left" || s.Columns != 1 || s.MarginInches < 0.7 || s.MarginInches > 0.9 {
		t.Errorf("page style = %+v", s)
	}
	if s.LineSpacing != 1.4 {
		t.Errorf("line spacing = %v, want 1.4 (14pt leading on 10pt type)", s.LineSpacing)
	}

	roles := linesByRole(layout)
	if got := roles["name"]; len(got) != 1 || got[0] != "Jordan Rivera" {
		t.Errorf("name lines = %v", got)
	}
	if got := roles["contact"]; len(got) != 1 {
		t.Errorf("contact lines = %v", got)
	}
	if got := roles["heading"]; strings.Join(got, ",") != "EXPERIENCE,SKILLS" {
		t.Errorf("headings = %v", got)
	}
	if got := roles["entry"]; len(got) != 2 || !strings.HasPrefix(got[0], "Senior Engineer") || !strings.Contains(got[0], "2019 - Present") {
		t.Errorf("entries = %v (a right-set date stays on its role's line)", got)
	}
	if got := roles["bullet"]; len(got) != 3 || got[1] != "four teams." {
		t.Errorf("bullets = %v (a wrapped line is still its bullet)", got)
	}
	if len(layout.Pages[0].Rules) != 2 {
		t.Errorf("rules = %+v", layout.Pages[0].Rules)
	}

	if len(layout.Sections) != 2 || layout.Sections[0].ID != "experience" || layout.Sections[1].ID != "skills" ||
		layout.Sections[0].Lines != 5 || layout.Sections[0].Page != 1 {
		t.Errorf("sections = %+v", layout.Sections)
	}
	p := layout.Presentation
	if p == nil || p.SourceStyle == nil || p.HeadingStyle != "rule" || p.AccentColor != "#1f4f78" ||
		p.FontFamily != "sans" || p.SkillLayout != "grouped" || strings.Join(p.SectionOrder, ",") != "experience,skills" {
		t.Fatalf("presentation = %+v", p)
	}
	if p.FontScale == nil || *p.FontScale != 0.95 {
		t.Errorf("fontScale = %v, want 10/10.5", p.FontScale)
	}
	if len(p.SectionTitles) != 0 {
		t.Errorf("default-named headings need no stored titles: %v", p.SectionTitles)
	}
	if len(layout.Fonts) != 2 || layout.Fonts[0].Name != "Helvetica" || layout.Fonts[1].Name != "Times" {
		t.Errorf("fonts = %+v", layout.Fonts)
	}
	if len(layout.Colors) < 3 || layout.Colors[0].Hex != "#000000" {
		t.Errorf("colours = %+v", layout.Colors)
	}
	if !containsNote(layout.Notes, "line drawn under them") || !containsNote(layout.Notes, "flush right") {
		t.Errorf("notes = %v", layout.Notes)
	}
	if _, err := json.Marshal(layout); err != nil {
		t.Fatal(err)
	}
}

func containsNote(notes []string, part string) bool {
	for _, note := range notes {
		if strings.Contains(note, part) {
			return true
		}
	}
	return false
}

func TestAnalyzeSourceLayoutSkipsFormatsWithoutLayout(t *testing.T) {
	layout, err := AnalyzeSourceLayout("cv.txt", "text/plain", []byte("Jane Doe\nSummary"))
	if layout != nil || err != nil {
		t.Fatalf("txt layout=%v err=%v", layout, err)
	}
	if _, err := AnalyzeSourceLayout("cv.pdf", "application/pdf", []byte("%PDF-1.7 garbage")); err == nil {
		t.Fatal("unreadable PDF should be an error")
	}
	if _, err := AnalyzeSourceLayout("cv.docx", docxContentType, []byte("PK not a zip")); err == nil {
		t.Fatal("broken DOCX should be an error")
	}
}

func TestCleanFontNameAndFamily(t *testing.T) {
	for raw, want := range map[string]string{
		"ABCDEF+TimesNewRomanPS-BoldMT": "Times New Roman",
		"ArialMT":                       "Arial",
		"Calibri-Bold":                  "Calibri",
		"AAAAAA+LiberationSerif-Bold":   "Liberation Serif",
		"Garamond,Italic":               "Garamond",
		"Helvetica":                     "Helvetica",
		"Calibri Light":                 "Calibri Light",
		"OpenSans-SemiBold":             "Open Sans",
		"DejaVuSans":                    "DejaVu Sans",
	} {
		if got := cleanFontName(raw); got != want {
			t.Errorf("cleanFontName(%q) = %q, want %q", raw, got, want)
		}
	}
	for name, want := range map[string]string{
		"Times New Roman": "serif", "Liberation Serif": "serif", "Liberation Sans": "sans",
		"Garamond": "serif", "Calibri": "sans", "Consolas": "mono", "Courier New": "mono", "Unknown Face": "sans",
	} {
		if got := fontFamilyClass(name, false, false); got != want {
			t.Errorf("fontFamilyClass(%q) = %q, want %q", name, got, want)
		}
	}
	if fontFamilyClass("XYZ", true, false) != "serif" {
		t.Error("descriptor serif flag ignored")
	}
}

func TestMatchSectionTitle(t *testing.T) {
	for title, want := range map[string]string{
		"PROFESSIONAL EXPERIENCE":           "experience",
		"Professional Experience Continued": "experience",
		"Selected Product Development":      "projects",
		"Technical Skills":                  "skills",
		"Programming Languages":             "skills",
		"Languages":                         "languages",
		"Education & Training":              "education",
		"Licenses & Certifications":         "certifications",
		"Honors and Awards":                 "awards",
		"Profile":                           "summary",
		"Volunteering":                      "",
	} {
		if got := matchSectionTitle(title); got != want {
			t.Errorf("matchSectionTitle(%q) = %q, want %q", title, got, want)
		}
	}
}

// ── DOCX ────────────────────────────────────────────────────────────────────

func buildTestZip(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	names := make([]string, 0, len(files))
	for name := range files {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(files[name])); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

const testDocxNS = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"`

func wordLikeResumeDocx(t *testing.T) []byte {
	styles := `<?xml version="1.0"?><w:styles ` + testDocxNS + `>
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:asciiTheme="minorHAnsi" w:hAnsiTheme="minorHAnsi"/><w:sz w:val="21"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:rPr><w:rFonts w:asciiTheme="majorHAnsi" w:hAnsiTheme="majorHAnsi"/><w:b/><w:sz w:val="48"/><w:color w:val="1F4E79"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/>
<w:pPr><w:keepNext/><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="1F4E79"/></w:pBdr><w:spacing w:before="240" w:after="60"/><w:outlineLvl w:val="0"/></w:pPr>
<w:rPr><w:rFonts w:asciiTheme="majorHAnsi" w:hAnsiTheme="majorHAnsi"/><w:b/><w:caps/><w:color w:val="1F4E79"/><w:sz w:val="26"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListBullet"><w:name w:val="List Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:numPr><w:numId w:val="3"/></w:numPr></w:pPr></w:style>
</w:styles>`
	theme := `<?xml version="1.0"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:fontScheme name="Office">
<a:majorFont><a:latin typeface="Cambria"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`
	numbering := `<?xml version="1.0"?><w:numbering ` + testDocxNS + `>
<w:abstractNum w:abstractNumId="7"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="` + "" + `"/><w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol"/></w:rPr></w:lvl></w:abstractNum>
<w:num w:numId="3"><w:abstractNumId w:val="7"/></w:num></w:numbering>`
	para := func(style, inner string) string {
		pPr := ""
		if style != "" {
			pPr = `<w:pPr><w:pStyle w:val="` + style + `"/></w:pPr>`
		}
		return `<w:p>` + pPr + inner + `</w:p>`
	}
	run := func(text string, props string) string {
		return `<w:r><w:rPr>` + props + `</w:rPr><w:t xml:space="preserve">` + text + `</w:t></w:r>`
	}
	document := `<?xml version="1.0"?><w:document ` + testDocxNS + `><w:body>` +
		para("Title", run("Jordan Rivera", "")) +
		para("", run("jordan@example.com | +1 555 010 0100 | Chicago, IL", `<w:sz w:val="19"/>`)) +
		para("Heading1", run("Experience", "")) +
		`<w:p><w:pPr><w:tabs><w:tab w:val="right" w:pos="9360"/></w:tabs></w:pPr>` +
		run("Senior Engineer", "<w:b/>") + `<w:r><w:tab/></w:r>` + run("Jan 2019 – Present", `<w:i/><w:color w:val="595959"/>`) + `</w:p>` +
		para("", run("Acme Corp | Chicago, IL", `<w:i/><w:color w:val="595959"/>`)) +
		para("ListBullet", run("Cut deploy time by 40% across thirty services", "")) +
		para("ListBullet", run("Led the on-call rotation for payments", "")) +
		para("Heading1", run("Skills", "")) +
		para("", run("Languages: ", "<w:b/>")+run("Go, Java, Python", "")) +
		para("", run("Cloud: ", "<w:b/>")+run("AWS, Kubernetes, Terraform", "")) +
		`<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/></w:sectPr>` +
		`</w:body></w:document>`
	return buildTestZip(t, map[string]string{
		"[Content_Types].xml":   `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`,
		"word/document.xml":     document,
		"word/styles.xml":       styles,
		"word/theme/theme1.xml": theme,
		"word/numbering.xml":    numbering,
		"word/footer1.xml":      `<w:ftr ` + testDocxNS + `><w:p><w:fldSimple w:instr=" PAGE "/></w:p></w:ftr>`,
		"docProps/app.xml":      `<Properties><Pages>2</Pages></Properties>`,
	})
}

func TestAnalyzeSourceLayoutReadsAWordDesign(t *testing.T) {
	layout, err := AnalyzeSourceLayout("cv.docx", docxContentType, wordLikeResumeDocx(t))
	if err != nil || layout == nil {
		t.Fatalf("layout=%v err=%v", layout, err)
	}
	if layout.Format != "docx" || layout.PageCount != 2 || len(layout.Pages) != 1 || !layout.Pages[0].Flow {
		t.Fatalf("layout header = %+v", layout)
	}
	s := layout.Style
	if s.NameFont != "Cambria" || s.NameSize != 24 || s.NameColor != "#1f4e79" {
		t.Errorf("name style = %+v", s)
	}
	if s.HeadingFont != "Cambria" || s.HeadingFamily != "serif" || s.HeadingSize != 13 || s.HeadingCase != "upper" ||
		s.HeadingColor != "#1f4e79" || !s.HeadingRule {
		t.Errorf("heading style = %+v", s)
	}
	if s.BodyFont != "Calibri" || s.BodyFamily != "sans" || s.BodySize != 10.5 {
		t.Errorf("body style = %+v", s)
	}
	if s.BulletGlyph != "•" || s.DateAlign != "right" || s.ContactSeparator != "|" || s.MetaColor != "#595959" || !s.MetaItalic {
		t.Errorf("detail style = %+v", s)
	}
	if s.MarginInches != 0.75 || s.LineSpacing != 1.32 || !s.PageNumbers {
		t.Errorf("page style = %+v", s)
	}
	roles := linesByRole(layout)
	if got := roles["heading"]; strings.Join(got, ",") != "EXPERIENCE,SKILLS" {
		t.Errorf("headings = %v (caps print upper case)", got)
	}
	if got := roles["bullet"]; len(got) != 2 {
		t.Errorf("bullets = %v (list paragraphs are bullets)", got)
	}
	if got := roles["entry"]; len(got) != 2 {
		t.Errorf("entries = %v", got)
	}
	if layout.Presentation.SkillLayout != "grouped" || layout.Presentation.PageMargin != "standard" {
		t.Errorf("presentation = %+v", layout.Presentation)
	}
}

func TestReadDOCXLayoutIgnoresDeletedTextAndFallbacks(t *testing.T) {
	document := `<?xml version="1.0"?><w:document ` + testDocxNS + ` xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><w:body>` +
		`<w:p><w:r><w:t>Kept</w:t></w:r><w:del><w:r><w:delText>Gone</w:delText></w:r></w:del></w:p>` +
		`<w:p><w:r><mc:AlternateContent><mc:Choice><w:p><w:r><w:t>Box</w:t></w:r></w:p></mc:Choice><mc:Fallback><w:p><w:r><w:t>Box</w:t></w:r></w:p></mc:Fallback></mc:AlternateContent></w:r></w:p>` +
		`</w:body></w:document>`
	doc, err := readDOCXLayoutDoc(buildTestZip(t, map[string]string{"word/document.xml": document}))
	if err != nil {
		t.Fatal(err)
	}
	var texts []string
	for _, line := range doc.pages[0].lines {
		texts = append(texts, line.text)
	}
	if strings.Join(texts, "|") != "Kept|Box" {
		t.Fatalf("lines = %v", texts)
	}
}

// ── presentation ────────────────────────────────────────────────────────────

func TestSanitizeSourceStyleDropsInvalidValues(t *testing.T) {
	bold := true
	clean := sanitizeSourceStyle(&SourceStyle{
		BodyFont: "Calibri", BodySize: 500, HeadingColor: "red", NameColor: "#1F4E79",
		HeadingCase: "shouty", HeadingBold: &bold, MarginInches: 4, LineSpacing: 1.3,
		BulletGlyph: "<script>", ContactOrder: []string{"email", "fax", "email", "phone"}, Columns: 3,
		NameFont: strings.Repeat("x", 80),
	})
	if clean == nil {
		t.Fatal("valid values dropped")
	}
	if clean.BodyFont != "Calibri" || clean.BodySize != 0 || clean.HeadingColor != "" || clean.NameColor != "#1f4e79" ||
		clean.HeadingCase != "" || clean.HeadingBold == nil || clean.MarginInches != 0 || clean.LineSpacing != 1.3 ||
		clean.BulletGlyph != "" || strings.Join(clean.ContactOrder, ",") != "email,phone" || clean.Columns != 0 ||
		len([]rune(clean.NameFont)) != maxSourceStyleString {
		t.Fatalf("clean = %+v", clean)
	}
	if sanitizeSourceStyle(&SourceStyle{BodySize: -1}) != nil {
		t.Fatal("an all-invalid style should vanish")
	}
}

func TestSanitizeMappingSourceStyle(t *testing.T) {
	clean := json.RawMessage(`{"summary":"x","presentation":{"fontFamily":"sans","sourceStyle":{"bodyFont":"Calibri","bodySize":10.5}}}`)
	if got := sanitizeMappingSourceStyle(clean); string(got) != string(clean) {
		t.Fatalf("clean mapping rewritten: %s", got)
	}
	dirty := json.RawMessage(`{"summary":"x","presentation":{"fontFamily":"sans","sourceStyle":{"bodyFont":"Calibri","bodySize":900,"headingColor":"blue"}}}`)
	var m Mapping
	if err := json.Unmarshal(sanitizeMappingSourceStyle(dirty), &m); err != nil {
		t.Fatal(err)
	}
	if m.Summary != "x" || m.Presentation.FontFamily != "sans" || m.Presentation.SourceStyle == nil ||
		m.Presentation.SourceStyle.BodyFont != "Calibri" || m.Presentation.SourceStyle.BodySize != 0 ||
		m.Presentation.SourceStyle.HeadingColor != "" {
		t.Fatalf("sanitized = %+v", m.Presentation)
	}
	broken := json.RawMessage(`{"presentation":{"sourceStyle":"nope","headingStyle":"rule"}}`)
	if out := string(sanitizeMappingSourceStyle(broken)); strings.Contains(out, "sourceStyle") || !strings.Contains(out, `"headingStyle":"rule"`) {
		t.Fatalf("malformed sourceStyle kept: %s", out)
	}
	if !validResumeMapping(dirty) {
		t.Fatal("an odd sourceStyle must not fail the save")
	}
}

func TestSourceStyleRoundTripsThroughMappingAndTemplate(t *testing.T) {
	raw := json.RawMessage(`{"templateId":"original","presentation":{"fontScale":1,"sourceStyle":{"bodyFont":"Garamond","bodyFamily":"serif","bodySize":11,"headingRule":true,"headingColor":"#9f1239","headerAlign":"center","marginInches":0.5,"lineSpacing":1.15}}}`)
	var m Mapping
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	encoded, _ := json.Marshal(m)
	if !strings.Contains(string(encoded), `"sourceStyle":{"bodyFont":"Garamond"`) {
		t.Fatalf("sourceStyle lost in a round trip: %s", encoded)
	}
	resolved := resolvedResumePresentation("original", m.Presentation)
	if resolved.SourceStyle == nil || resolved.SourceStyle.BodyFont != "Garamond" || resolved.HeadingStyle != "rule" ||
		resolved.HeaderAlignment != "center" || resolved.FontFamily != "serif" || resolved.PageMargin != "narrow" ||
		resolved.LineHeight != "compact" || resolved.AccentColor != "#9f1239" {
		t.Fatalf("resolved = %+v", resolved)
	}
	if other := resolvedResumePresentation("modern", m.Presentation); other.SourceStyle == nil {
		t.Fatal("other templates must carry sourceStyle untouched")
	}
}

// ── exports ─────────────────────────────────────────────────────────────────

func originalTemplateMapping(t *testing.T) Mapping {
	t.Helper()
	layout, err := AnalyzeSourceLayout("cv.pdf", "application/pdf", styledResumePDF(t))
	if err != nil {
		t.Fatal(err)
	}
	m := classicSerifMapping()
	m.TemplateID = originalTemplateID
	m.Presentation = layout.Presentation
	return m
}

func TestBuildResumeDocxOriginalTemplateUsesTheFileDesign(t *testing.T) {
	m := originalTemplateMapping(t)
	data := buildDocxDocument(t, m)
	for _, part := range []string{"word/document.xml", "word/numbering.xml", "[Content_Types].xml"} {
		assertWellFormedXML(t, part, readZipEntry(t, data, part))
	}
	doc := readZipEntry(t, data, "word/document.xml")
	for _, want := range []string{
		`w:ascii="Times"`,     // name font
		`w:ascii="Helvetica"`, // body and heading font
		`<w:sz w:val="52"/>`,  // 26pt name at the file's own scale
		`<w:caps/>`,           // uppercase headings
		`<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="1F4F78"/></w:pBdr>`,
		`<w:color w:val="1F4F78"/>`,
		`<w:tab w:val="right" w:pos="`, // dates flush right
		`>jordan@example.com | +1 555 0100 | Berwyn, IL | linearbits.com<`,
	} {
		if !strings.Contains(doc, want) {
			t.Errorf("original document.xml missing %q", want)
		}
	}
	if strings.Contains(doc, "<w:headerReference") || strings.Contains(doc, "<w:footerReference") {
		t.Error("the file had no running header or page numbers; the export must not add them")
	}
	if numbering := readZipEntry(t, data, "word/numbering.xml"); !strings.Contains(numbering, `<w:lvlText w:val="•"/>`) {
		t.Errorf("numbering misses the file's bullet:\n%s", numbering)
	}

	// A new accent picked after upload recolours headings; a scale change applies as a ratio.
	scale := 1.0
	m.Presentation.AccentColor = "#0F766E"
	m.Presentation.FontScale = &scale
	doc = readZipEntry(t, buildDocxDocument(t, m), "word/document.xml")
	if !strings.Contains(doc, `<w:color w:val="0F766E"/>`) || !strings.Contains(doc, `<w:sz w:val="55"/>`) {
		t.Errorf("accent or scale change ignored")
	}
}

func TestBuildResumePDFAcceptsTheOriginalTemplate(t *testing.T) {
	raw, err := json.Marshal(originalTemplateMapping(t))
	if err != nil {
		t.Fatal(err)
	}
	pdf, err := BuildResumePDF(raw)
	if err != nil || !bytes.HasPrefix(pdf, []byte("%PDF-")) {
		t.Fatalf("pdf err=%v", err)
	}
}

// ── HTTP ────────────────────────────────────────────────────────────────────

func seedSourceOnly(store *originalFileFakeStore, filename, contentType string, data []byte) {
	store.mu.Lock()
	defer store.mu.Unlock()
	store.current = Resume{ID: "resume-1", OwnerProfileID: ownerID}
	store.sourceOwner = ownerID
	store.sourceFilename = filename
	store.sourceContentType = contentType
	store.sourceData = data
}

func TestSourceLayoutEndpoint(t *testing.T) {
	store := newOriginalFileFakeStore()
	seedSourceOnly(store, "cv.pdf", "application/pdf", styledResumePDF(t))
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)

	rec := serve(t, h, httptest.NewRequest(http.MethodGet, "/api/resumes/resume-1/source/layout", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("Cache-Control"); got != "private, no-store" {
		t.Fatalf("Cache-Control = %q", got)
	}
	var layout SourceLayout
	if err := json.Unmarshal(rec.Body.Bytes(), &layout); err != nil {
		t.Fatal(err)
	}
	if layout.Format != "pdf" || layout.TemplateID != "original" || len(layout.Pages) != 1 || layout.Style.HeadingCase != "upper" {
		t.Fatalf("layout = %+v", layout)
	}
	for _, key := range []string{`"pages":`, `"lines":`, `"role":"heading"`, `"section":"experience"`, `"sourceStyle":`, `"notes":`} {
		if !strings.Contains(rec.Body.String(), key) {
			t.Errorf("response missing %s", key)
		}
	}

	other := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(otherID)}, nil)
	if denied := serve(t, other, httptest.NewRequest(http.MethodGet, "/api/resumes/resume-1/source/layout", nil)); denied.Code != http.StatusNotFound {
		t.Fatalf("non-owner status = %d, want 404", denied.Code)
	}

	seedSourceOnly(store, "cv.txt", "text/plain", []byte("Jane Doe"))
	if txt := serve(t, h, httptest.NewRequest(http.MethodGet, "/api/resumes/resume-1/source/layout", nil)); txt.Code != http.StatusNotFound {
		t.Fatalf("txt status = %d, want 404", txt.Code)
	}
	seedSourceOnly(store, "cv.pdf", "application/pdf", []byte("%PDF-1.7 nothing"))
	if bad := serve(t, h, httptest.NewRequest(http.MethodGet, "/api/resumes/resume-1/source/layout", nil)); bad.Code != http.StatusUnprocessableEntity {
		t.Fatalf("unreadable status = %d, want 422", bad.Code)
	}
}

func TestSourceLayoutEndpointPrefersStoredOriginal(t *testing.T) {
	store := newOriginalFileFakeStore()
	files := newFakeFileStore()
	store.seed(t, files, []byte("plain database text"), wordLikeResumeDocx(t))
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	h.SetFileStore(files)
	rec := serve(t, h, httptest.NewRequest(http.MethodGet, "/api/resumes/resume-1/source/layout", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"format":"docx"`) {
		t.Fatalf("status=%d body=%.200s", rec.Code, rec.Body.String())
	}
}

func TestUploadStartsInTheFileDesign(t *testing.T) {
	store := newOriginalFileFakeStore()
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: freeUploader(t)}, nil)
	rec := serve(t, h, multipartResumeRequest(t, "cv.pdf", "application/pdf", styledResumePDF(t)))
	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	var m Mapping
	if err := json.Unmarshal(store.snapshot().current.Mapping, &m); err != nil {
		t.Fatal(err)
	}
	if m.TemplateID != "classic" || m.Presentation == nil || m.Presentation.SourceStyle == nil ||
		m.Presentation.SourceStyle.HeadingColor != "#1f4f78" {
		t.Fatalf("stored mapping = %s", store.snapshot().current.Mapping)
	}

	txtStore := newOriginalFileFakeStore()
	h = newTestHandler(txtStore, fakeProfiles{}, fakeAuth{p: freeUploader(t)}, nil)
	if rec := serve(t, h, multipartResumeRequest(t, "cv.txt", "text/plain", []byte("Jane Doe\nSummary\nEngineer"))); rec.Code != http.StatusCreated {
		t.Fatalf("txt status = %d", rec.Code)
	}
	var txtM Mapping
	if err := json.Unmarshal(txtStore.snapshot().current.Mapping, &txtM); err != nil {
		t.Fatal(err)
	}
	if txtM.Presentation != nil && txtM.Presentation.SourceStyle != nil {
		t.Fatal("a text upload has no sourceStyle to keep")
	}
}

func TestPreviewReturnsTheDesignBesideTheMapping(t *testing.T) {
	h := newTestHandler(newOriginalFileFakeStore(), fakeProfiles{}, fakeAuth{p: freeUploader(t)}, nil)
	req := multipartResumeRequest(t, "cv.pdf", "application/pdf", styledResumePDF(t))
	req.URL.Path = "/api/resumes/preview"
	rec := serve(t, h, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	var body struct {
		Mapping      json.RawMessage `json:"mapping"`
		SourceLayout *SourceLayout   `json:"sourceLayout"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.SourceLayout == nil || body.SourceLayout.Presentation == nil || body.SourceLayout.TemplateID != "original" {
		t.Fatalf("preview lacks the design: %.300s", rec.Body.String())
	}
	if strings.Contains(string(body.Mapping), "templateId") {
		t.Fatal("preview mapping must stay design-free for update-from-file")
	}
}
