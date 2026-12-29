package resume

import (
	"math"
	"slices"
	"strings"
)

// classicSerifTemplateID is the résumé template that reproduces a hand-set
// US Letter résumé: a large Times name, a bold headline and a tagline under it,
// one "location | phone | email | links" line, Times section titles with no
// rules, an Arial body, grey "a | b" meta lines, "Category: a, b" skill lines,
// and one-line education entries.
const classicSerifTemplateID = "classic-serif"

const (
	docxHeaderContentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"
	docxFooterContentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"
	docxHeaderRelType     = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/header"
	docxFooterRelType     = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer"
	docxNumberingType     = "application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"
	docxNumberingRelType  = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering"
	// classicSerifBulletIndent is the hanging indent, in twips, every bullet
	// line shares (the "•" sits at the margin).
	classicSerifBulletIndent = "245"
	docxMainNamespaces       = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
		`xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`
)

// serifRun is one formatted run; an empty font means the body font.
type serifRun struct {
	text   string
	font   string
	halfPt int
	bold   bool
	color  string
	italic bool
	caps   bool
	// tracking is letter spacing in twentieths of a point.
	tracking int
	// tab writes a tab (to the line's right tab stop) instead of text.
	tab bool
}

// handSetSpec is a hand-set résumé layout: Classic Serif's fixed one, or the
// uploaded file's own (template "original"). Sizes are half-points before the
// presentation's font scale.
type handSetSpec struct {
	nameFont, headingFont string
	// Base-14 families (sans, serif, mono) for the PDF, which cannot embed
	// the named faces; an empty family is the presentation's.
	nameFamily, headingFamily, bodyFamily                    string
	nameHalfPt, headlineHalfPt, taglineHalfPt, contactHalfPt int
	headingHalfPt, entryHalfPt, metaHalfPt, bodyHalfPt       int
	furnitureHalfPt                                          int
	nameColor, headingColor, metaColor, ruleColor            string
	nameCaps, headingCaps, headingBold, nameBold, metaItalic bool
	// headingTitle capitalises each word of a heading (the file's "Title Case").
	headingTitle bool
	// sourceHeadings: headings take only colour and rule from the source, no
	// shading (Classic Serif honours the presentation's accent shading).
	sourceHeadings bool
	headingRule    bool
	dateRight      bool
	bullet         string
	contactSep     string
	contactOrder   []string
	marginTwips    int
	lineTwips      int
	runningHeader  bool
	pageNumbers    bool
	headerAlign    string

	// A catalog template's design (template_catalog.go); zero values keep
	// Classic Serif's legacy reading and the uploaded file's own look.
	catalog bool
	// layout: single | sidebar-left | sidebar-right | gutter (titles in a
	// left column); sidebarSections go to the side panel.
	layout          string
	sidebarSections []string
	// header: left | center | band | split.
	header string
	// heading: rule | double | dashed | bar | box | plain | ornament | numbered.
	heading         string
	headingItalic   bool
	headingTracking float64 // em
	nameTracking    float64 // em
	// dateMode: right | inline | gutter | timeline.
	dateMode     string
	companyFirst bool
	// Colours as WordprocessingML writes them ("1F4E79"): the accent, the
	// tint behind boxed headings, and the side panel or header band with what
	// is written on it.
	accentColor, boxColor                        string
	panelColor, panelText, panelMuted, panelRule string
}

// panelSolid is a panel written on in white (the accent itself as fill).
func (s handSetSpec) panelSolid() bool {
	return s.panelColor != "" && strings.EqualFold(s.panelText, "FFFFFF")
}

// gutterDates puts each entry's dates in a column of their own.
func (s handSetSpec) gutterDates() bool {
	return s.layout != "gutter" && (s.dateMode == "gutter" || s.dateMode == "timeline")
}

type classicSerifDocx struct {
	style        docxPresentation
	textColor    string
	accent       string
	spec         handSetSpec
	body         strings.Builder
	name         string
	bulletGlyphs []string

	// out is where paragraphs go now: the body, a column, or a table cell.
	out *strings.Builder
	// col is the side-panel column being written ("main", "sidebar"), or "".
	col              string
	mainBuf, sideBuf strings.Builder
	// A borderless two-column table being built: "gutter" rows hold a
	// section title beside its content, "dates" rows an entry's dates beside
	// the entry.
	rowKind   string
	rowOpen   bool
	rowLeft   string
	rowBuf    strings.Builder
	tableRows strings.Builder
	// indentTwips moves body paragraphs off the dates column.
	indentTwips int
	sectionNo   int
}

// sep joins the parts of a contact, meta or title line.
func (d *classicSerifDocx) sep() string { return " " + d.spec.contactSep + " " }

func (d *classicSerifDocx) run(r serifRun) string {
	font := r.font
	if font == "" {
		font = d.style.fontName
	}
	if r.tab {
		return `<w:r><w:tab/></w:r>`
	}
	if !r.italic && !r.caps && r.tracking == 0 {
		return `<w:r><w:rPr>` + d.style.fontRunProperties(font, r.halfPt, r.bold, r.color) + `</w:rPr>` +
			`<w:t xml:space="preserve">` + esc(r.text) + `</w:t></w:r>`
	}
	// Schema order: rFonts, b, i, caps, color, sz.
	var props strings.Builder
	props.WriteString(`<w:rFonts w:ascii="` + esc(font) + `" w:hAnsi="` + esc(font) + `"/>`)
	if r.bold {
		props.WriteString(`<w:b/>`)
	}
	if r.italic {
		props.WriteString(`<w:i/>`)
	}
	if r.caps {
		props.WriteString(`<w:caps/>`)
	}
	props.WriteString(docxColor(r.color))
	if r.tracking != 0 {
		props.WriteString(`<w:spacing w:val="` + itoa(r.tracking) + `"/>`)
	}
	props.WriteString(`<w:sz w:val="` + itoa(int(math.Round(float64(r.halfPt)*d.style.fontScale))) + `"/>`)
	return `<w:r><w:rPr>` + props.String() + `</w:rPr><w:t xml:space="preserve">` + esc(r.text) + `</w:t></w:r>`
}

// paragraph writes one paragraph with its properties in schema order: lead
// (keepNext, borders, tabs), spacing in twips, an optional <w:ind>, then jc.
func (d *classicSerifDocx) paragraph(lead, alignment string, before, after int, indent string, runs ...string) {
	if indent == "" && d.indentTwips > 0 && !d.rowOpen {
		indent = `<w:ind w:left="` + itoa(d.indentTwips) + `"/>`
	}
	d.out.WriteString(`<w:p><w:pPr>` + lead +
		`<w:spacing w:before="` + itoa(before) + `" w:after="` + itoa(after) +
		`" w:line="` + itoa(d.lineTwips()) + `" w:lineRule="auto"/>` + indent +
		`<w:jc w:val="` + alignment + `"/></w:pPr>` + strings.Join(runs, "") + `</w:p>`)
}

func (d *classicSerifDocx) para(alignment string, before, after int, runs ...string) {
	d.paragraph("", alignment, before, after, "", runs...)
}

func (d *classicSerifDocx) lineTwips() int {
	if d.spec.lineTwips > 0 {
		return d.spec.lineTwips
	}
	return d.style.lineTwips
}

func (d *classicSerifDocx) marginTwips() int {
	if d.spec.marginTwips > 0 {
		return d.spec.marginTwips
	}
	return d.style.marginTwips
}

func (d *classicSerifDocx) sectionTitle(title, alignment string) {
	if d.spec.catalog {
		d.catalogTitle(title, alignment)
		return
	}
	if d.spec.headingTitle {
		title = titleCaseWords(title)
	}
	decoration := ""
	style := d.style.headingStyle
	if d.spec.sourceHeadings {
		style = ""
		if d.spec.headingRule {
			style = "rule"
		}
	}
	switch style {
	case "accent":
		decoration = `<w:shd w:val="clear" w:color="auto" w:fill="` + docxAccentTint(d.accent) + `"/>`
	case "rule":
		border := d.spec.ruleColor
		if border == "" {
			border = "666666"
		}
		decoration = `<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="` + border + `"/></w:pBdr>`
	}
	d.out.WriteString(`<w:p><w:pPr><w:keepNext/>` + decoration +
		`<w:spacing w:before="` + itoa(d.style.sectionBefore) + `" w:after="60"/><w:jc w:val="` + alignment + `"/></w:pPr>` +
		d.run(serifRun{text: title, font: d.spec.headingFont, halfPt: d.spec.headingHalfPt, bold: d.spec.headingBold,
			color: d.spec.headingColor, caps: d.spec.headingCaps}) +
		`</w:p>`)
}

// entry writes a bold title line ("Role", "Name | Role") and its grey meta
// line. dates, when given, sit flush right on the title line.
func (d *classicSerifDocx) entry(titleParts, metaParts []string, dates, alignment string) {
	title := strings.Join(titleParts, d.sep())
	meta := strings.Join(metaParts, d.sep())
	if d.spec.gutterDates() {
		d.datesRow(dates)
		dates = ""
	}
	if title == "" && dates != "" {
		title, dates = dates, ""
	}
	if title != "" {
		runs := []string{d.run(serifRun{text: title, halfPt: d.spec.entryHalfPt, bold: true, color: d.colText()})}
		lead := `<w:keepNext/>`
		if dates != "" {
			lead += d.rightTab()
			runs = append(runs, d.run(serifRun{tab: true}),
				d.run(serifRun{text: dates, halfPt: d.spec.metaHalfPt, color: d.colMeta(), italic: d.spec.metaItalic}))
		}
		d.paragraph(lead, alignment, 100, 0, "", runs...)
	}
	if meta != "" {
		before := 0
		if title == "" {
			before = 100
		}
		d.paragraph(`<w:keepNext/>`, alignment, before, 20, "",
			d.run(serifRun{text: meta, halfPt: d.spec.metaHalfPt, color: d.colMeta(), italic: d.spec.metaItalic}))
	}
}

// bullet writes a real Word list item so wrapped
// lines hang under the text, not the bullet, in every renderer. Centred or
// right-aligned sections keep an inline "• " instead.
func (d *classicSerifDocx) bullet(text, alignment, glyph string) {
	if alignment != "left" {
		d.para(
			alignment,
			40,
			0,
			d.run(serifRun{text: glyph + " " + text, halfPt: d.spec.bodyHalfPt, color: d.colText()}),
		)
		return
	}
	numID := "1"
	if glyph != d.spec.bullet {
		index := slices.Index(d.bulletGlyphs, glyph)
		if index < 0 {
			index = len(d.bulletGlyphs)
			d.bulletGlyphs = append(d.bulletGlyphs, glyph)
		}
		numID = itoa(index + 2)
	}
	left := 245
	if !d.rowOpen {
		left += d.indentTwips
	}
	d.paragraph(
		`<w:numPr><w:ilvl w:val="0"/><w:numId w:val="`+numID+`"/></w:numPr>`,
		alignment,
		40,
		0,
		`<w:ind w:left="`+itoa(left)+`" w:hanging="`+classicSerifBulletIndent+`"/>`,
		d.run(serifRun{text: text, halfPt: d.spec.bodyHalfPt, color: d.colText()}))
}

// Word requires all abstract definitions before the concrete list references.
func (d *classicSerifDocx) numbering() string {
	glyphs := append([]string{d.spec.bullet}, d.bulletGlyphs...)
	var b strings.Builder
	b.WriteString(xmlDecl + `<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">`)
	for index, glyph := range glyphs {
		b.WriteString(`<w:abstractNum w:abstractNumId="` + itoa(index) + `"><w:multiLevelType w:val="singleLevel"/>`)
		b.WriteString(`<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/>`)
		b.WriteString(`<w:lvlText w:val="` + esc(glyph) + `"/><w:lvlJc w:val="left"/>`)
		b.WriteString(`<w:pPr><w:tabs><w:tab w:val="num" w:pos="` + classicSerifBulletIndent + `"/></w:tabs>`)
		b.WriteString(`<w:ind w:left="` + classicSerifBulletIndent + `" w:hanging="` + classicSerifBulletIndent + `"/></w:pPr>`)
		b.WriteString(`<w:rPr>` + d.style.runProperties(d.spec.bodyHalfPt, false, d.textColor) + `</w:rPr></w:lvl></w:abstractNum>`)
	}
	for index := range glyphs {
		b.WriteString(`<w:num w:numId="` + itoa(index+1) + `"><w:abstractNumId w:val="` + itoa(index) + `"/></w:num>`)
	}
	b.WriteString(`</w:numbering>`)
	return b.String()
}

func (d *classicSerifDocx) header(name, headline, tagline string, contact []string, alignment string) {
	spec := d.spec
	d.name = name
	switch spec.header {
	case "band":
		d.bandHeader(name, headline, tagline, contact, alignment)
		return
	case "split":
		d.splitHeader(name, headline, tagline, contact)
		return
	}
	d.out.WriteString(`<w:p><w:pPr><w:spacing w:after="40"/><w:jc w:val="` + alignment + `"/></w:pPr>` +
		d.run(d.nameRun(name, spec.nameColor)) + `</w:p>`)
	if headline != "" {
		d.para(alignment, 0, 40, d.run(serifRun{text: headline, halfPt: spec.headlineHalfPt, bold: true, color: d.textColor}))
	}
	if tagline != "" {
		d.para(alignment, 0, 40, d.run(serifRun{text: tagline, halfPt: spec.taglineHalfPt, color: d.textColor}))
	}
	if line := strings.Join(contact, d.sep()); line != "" {
		d.para(alignment, 20, 0, d.run(serifRun{text: line, halfPt: spec.contactHalfPt, color: d.textColor}))
	}
}

func (d *classicSerifDocx) bodyText(label, text, alignment string) {
	runs := []string{}
	if label != "" {
		runs = append(runs, d.run(serifRun{text: label + ": ", halfPt: d.spec.bodyHalfPt, bold: true, color: d.colText()}))
	}
	runs = append(runs, d.run(serifRun{text: text, halfPt: d.spec.bodyHalfPt, color: d.colText()}))
	d.para(alignment, 0, 40, runs...)
}

func (d *classicSerifDocx) education(degree string, restParts []string, right, details, alignment string) {
	spec := d.spec
	rest := strings.Join(restParts, d.sep())
	runs := []string{}
	if degree != "" {
		runs = append(runs, d.run(serifRun{text: degree, halfPt: spec.bodyHalfPt, bold: true, color: d.colText()}))
		if rest != "" {
			rest = d.sep() + rest
		}
	}
	if rest != "" {
		runs = append(runs, d.run(serifRun{text: rest, halfPt: spec.bodyHalfPt, color: d.colText()}))
	}
	if spec.gutterDates() && len(runs) > 0 {
		d.datesRow(right)
		right = ""
	}
	if right != "" && len(runs) > 0 {
		d.paragraph(d.rightTab(), alignment, 0, 40, "",
			append(runs, d.run(serifRun{tab: true}),
				d.run(serifRun{text: right, halfPt: spec.metaHalfPt, color: d.colMeta(), italic: spec.metaItalic}))...)
	} else if len(runs) > 0 {
		d.para(alignment, 0, 40, runs...)
	}
	if details != "" {
		d.para(alignment, 0, 40, d.run(serifRun{text: details, halfPt: spec.metaHalfPt, color: d.colMeta(), italic: spec.metaItalic}))
	}
}

// serifDates is "Start - End", "Start - Present" for an open role, or the one
// date given.
func serifDates(start, end string, openEnded bool) string {
	start = strings.TrimSpace(start)
	end = strings.TrimSpace(end)
	if end == "" && start != "" && openEnded {
		end = "Present"
	}
	return joinNonEmpty([]string{start, end}, " - ")
}

// skillLines groups skills into "Category: a, b" lines in first-seen order;
// uncategorised skills (and parser-internal labels) share one plain line.
func skillLines(skills []Skill) []struct{ category, names string } {
	type line struct {
		category string
		names    []string
	}
	var order []*line
	byKey := map[string]*line{}
	for _, skill := range skills {
		name := strings.TrimSpace(skill.Name)
		if name == "" {
			continue
		}
		category := strings.TrimSpace(skill.Category)
		if lower := strings.ToLower(category); lower == "parsed" || lower == "general" {
			category = ""
		}
		key := strings.ToLower(category)
		entry, ok := byKey[key]
		if !ok {
			entry = &line{category: category}
			byKey[key] = entry
			order = append(order, entry)
		}
		entry.names = append(entry.names, name)
	}
	out := make([]struct{ category, names string }, 0, len(order))
	for _, entry := range order {
		out = append(out, struct{ category, names string }{entry.category, strings.Join(entry.names, ", ")})
	}
	return out
}

// buildHandSetDocx writes a résumé in a hand-set layout: a large name, a
// headline and tagline, one contact line, titled sections of bold entries
// over muted meta lines, real list bullets and category skill lines.
func buildHandSetDocx(m Mapping, layout handSetLayout) ([]byte, error) {
	spec := layout.spec
	d := &classicSerifDocx{style: layout.style, textColor: layout.textColor, accent: layout.accent, spec: spec}
	d.out = &d.body
	if spec.lineTwips > 0 || spec.marginTwips > 0 {
		d.style.lineTwips = d.lineTwips()
		d.style.marginTwips = d.marginTwips()
	}
	walkHandSet(m, spec, d)
	d.finish()
	name := d.name

	// Page 2+ carry the name small and grey top-left (titlePg leaves page 1's
	// header blank); every page numbers itself bottom-right.
	margin := itoa(d.marginTwips())
	furniture := func(alignment, inner string) string {
		return `<w:p><w:pPr><w:jc w:val="` + alignment + `"/></w:pPr>` + inner + `</w:p>`
	}
	header := xmlDecl + `<w:hdr ` + docxMainNamespaces + `>` +
		furniture("left", d.run(serifRun{text: name, halfPt: spec.furnitureHalfPt, color: spec.metaColor})) + `</w:hdr>`
	footer := xmlDecl + `<w:ftr ` + docxMainNamespaces + `>` +
		furniture("right", `<w:fldSimple w:instr=" PAGE "><w:r><w:rPr>`+
			d.style.runProperties(spec.furnitureHalfPt, false, spec.metaColor)+`</w:rPr><w:t>1</w:t></w:r></w:fldSimple>`) +
		`</w:ftr>`
	var references strings.Builder
	var parts []docxPart
	if spec.runningHeader {
		references.WriteString(`<w:headerReference w:type="default" r:id="rIdHeader1"/>`)
		parts = append(parts, docxPart{name: "word/header1.xml", content: header, contentType: docxHeaderContentType, relType: docxHeaderRelType, relID: "rIdHeader1"})
	}
	if spec.pageNumbers {
		references.WriteString(`<w:footerReference w:type="default" r:id="rIdFooter1"/>`)
		references.WriteString(`<w:footerReference w:type="first" r:id="rIdFooter2"/>`)
		parts = append(parts,
			docxPart{name: "word/footer1.xml", content: footer, contentType: docxFooterContentType, relType: docxFooterRelType, relID: "rIdFooter1"},
			docxPart{name: "word/footer2.xml", content: footer, contentType: docxFooterContentType, relType: docxFooterRelType, relID: "rIdFooter2"})
	}
	titlePg := ""
	if spec.runningHeader || spec.pageNumbers {
		titlePg = `<w:titlePg/>`
	}
	document := xmlDecl + `<w:document ` + docxMainNamespaces + `><w:body>` + d.body.String() +
		`<w:sectPr>` + references.String() +
		`<w:pgSz w:w="12240" w:h="15840"/>` +
		`<w:pgMar w:top="` + margin + `" w:right="` + margin + `" w:bottom="` + margin + `" w:left="` + margin +
		`" w:header="400" w:footer="400" w:gutter="0"/>` +
		titlePg + `</w:sectPr></w:body></w:document>`

	parts = append(parts, docxPart{name: "word/numbering.xml", content: d.numbering(), contentType: docxNumberingType, relType: docxNumberingRelType, relID: "rIdNumbering"})
	return zipDocx(document, parts...)
}

// orderedContact lists the contact fields in the given order (links last when
// unnamed); an empty order is the Classic Serif one.
func orderedContact(c Contact, order []string) []string {
	if len(order) == 0 {
		order = []string{"location", "phone", "email", "links"}
	}
	var out []string
	links := false
	for _, kind := range order {
		switch kind {
		case "location":
			out = append(out, c.Location)
		case "phone":
			out = append(out, c.Phone)
		case "email":
			out = append(out, c.Email)
		case "links":
			out = append(out, c.Links...)
			links = true
		}
	}
	seen := map[string]bool{}
	for _, kind := range order {
		seen[kind] = true
	}
	for _, kind := range []string{"email", "phone", "location"} {
		if !seen[kind] {
			switch kind {
			case "email":
				out = append(out, c.Email)
			case "phone":
				out = append(out, c.Phone)
			case "location":
				out = append(out, c.Location)
			}
		}
	}
	if !links {
		out = append(out, c.Links...)
	}
	return out
}
