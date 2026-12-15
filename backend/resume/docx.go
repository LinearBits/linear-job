package resume

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"math"
	"strconv"
	"strings"
)

// BuildResumeDocx renders a résumé mapping into a real WordprocessingML (.docx)
// document in its template's design: selectable, ATS-parseable text, assembled
// by hand (no third-party dependency) as a minimal valid OOXML package.
func BuildResumeDocx(mapping json.RawMessage) ([]byte, error) {
	var m Mapping
	if err := json.Unmarshal(mapping, &m); err != nil {
		return nil, err
	}
	return buildHandSetDocx(m, templateHandSet(&m))
}

const xmlDecl = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`

// ── OOXML paragraph builders ──
// Sizes are half-points (w:sz), so 16pt = 32.

type docxPresentation struct {
	fontName      string
	fontScale     float64
	lineTwips     int
	marginTwips   int
	sectionBefore int
	headingStyle  string
}

func newDocxPresentation(p *ResumePresentation) docxPresentation {
	style := docxPresentation{
		fontName:      "Arial",
		fontScale:     resumeFontScale(p),
		lineTwips:     284,
		marginTwips:   720,
		sectionBefore: 200,
		headingStyle:  resumeHeadingStyle(p),
	}
	switch resumeFontFamily(p) {
	case "serif":
		style.fontName = "Times New Roman"
	case "mono":
		style.fontName = "Courier New"
	}
	switch resumeLineHeight(p) {
	case "compact":
		style.lineTwips = 248
	case "relaxed":
		style.lineTwips = 324
	}
	switch resumePageMargin(p) {
	case "narrow":
		style.marginTwips = 605
	case "standard":
		style.marginTwips = 965
	case "wide":
		style.marginTwips = 1296
	}
	switch resumeSectionSpacing(p) {
	case "tight":
		style.sectionBefore = 120
	case "airy":
		style.sectionBefore = 284
	}
	return style
}

func (s docxPresentation) runProperties(halfPt int, bold bool, color string) string {
	return s.fontRunProperties(s.fontName, halfPt, bold, color)
}

// fontRunProperties is runProperties in an explicit face (Classic Serif sets
// its name and headings in Times New Roman whatever the body font).
func (s docxPresentation) fontRunProperties(font string, halfPt int, bold bool, color string) string {
	size := int(math.Round(float64(halfPt) * s.fontScale))
	var properties strings.Builder
	properties.WriteString(`<w:rFonts w:ascii="` + esc(font) + `" w:hAnsi="` + esc(font) + `"/>`)
	if bold {
		properties.WriteString(`<w:b/>`)
	}
	properties.WriteString(`<w:sz w:val="` + itoa(size) + `"/>`)
	properties.WriteString(docxColor(color))
	return properties.String()
}

func docxColor(color string) string {
	if color == "" {
		return ""
	}
	return `<w:color w:val="` + color + `"/>`
}

func docxAccentTint(color string) string {
	if color == "" {
		return "F1F1F1"
	}
	value, ok := normalizedResumeColor("#" + color)
	if !ok {
		return "F1F1F1"
	}
	var tinted strings.Builder
	for i := 0; i < 6; i += 2 {
		component, _ := strconv.ParseUint(value[i:i+2], 16, 8)
		blended := uint64(math.Round(float64(component)*0.12 + 255*0.88))
		pair := strings.ToUpper(strconv.FormatUint(blended, 16))
		if len(pair) == 1 {
			tinted.WriteByte('0')
		}
		tinted.WriteString(pair)
	}
	return tinted.String()
}

func joinNonEmpty(items []string, sep string) string {
	out := make([]string, 0, len(items))
	for _, it := range items {
		if t := strings.TrimSpace(it); t != "" {
			out = append(out, t)
		}
	}
	return strings.Join(out, sep)
}

var xmlReplacer = strings.NewReplacer(
	"&", "&amp;",
	"<", "&lt;",
	">", "&gt;",
	`"`, "&quot;",
	"'", "&apos;",
)

// esc escapes XML metacharacters and drops the characters XML 1.0 forbids — C0
// controls other than tab/newline/CR, plus the noncharacters. Those runes are a
// routine artifact of text pasted out of a PDF or Word, and emitting one makes
// word/document.xml non-well-formed, which Word refuses to open outright.
func esc(s string) string {
	cleaned := strings.Map(func(r rune) rune {
		switch {
		case r == '\t' || r == '\n' || r == '\r':
			return r
		case r < 0x20, r >= 0x7F && r <= 0x9F, r == 0xFFFE, r == 0xFFFF:
			return -1
		default:
			return r
		}
	}, s)
	return xmlReplacer.Replace(cleaned)
}

func itoa(n int) string {
	return strconv.Itoa(n)
}

// docxPart is an extra package part (a header or footer) the document body
// references by relationship id.
type docxPart struct {
	name        string // package path, e.g. "word/header1.xml"
	content     string
	contentType string
	relType     string
	relID       string
}

// zipDocx packages the document body with the two OOXML relationship files into
// a valid .docx zip, plus any header/footer parts and the document's own
// relationships to them.
func zipDocx(documentXML string, parts ...docxPart) ([]byte, error) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)

	var overrides, relationships strings.Builder
	for _, part := range parts {
		overrides.WriteString(`<Override PartName="/` + part.name + `" ContentType="` + part.contentType + `"/>`)
		relationships.WriteString(`<Relationship Id="` + part.relID + `" Type="` + part.relType +
			`" Target="` + strings.TrimPrefix(part.name, "word/") + `"/>`)
	}
	files := []struct{ name, content string }{
		{"[Content_Types].xml", xmlDecl +
			`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
			`<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
			`<Default Extension="xml" ContentType="application/xml"/>` +
			`<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
			overrides.String() +
			`</Types>`},
		{"_rels/.rels", xmlDecl +
			`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
			`<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
			`</Relationships>`},
		{"word/document.xml", documentXML},
	}
	if len(parts) > 0 {
		files = append(files, struct{ name, content string }{"word/_rels/document.xml.rels", xmlDecl +
			`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
			relationships.String() + `</Relationships>`})
		for _, part := range parts {
			files = append(files, struct{ name, content string }{part.name, part.content})
		}
	}
	for _, f := range files {
		w, err := zw.Create(f.name)
		if err != nil {
			return nil, err
		}
		if _, err := w.Write([]byte(f.content)); err != nil {
			return nil, err
		}
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}
