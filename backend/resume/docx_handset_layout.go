package resume

import (
	"fmt"
	"math"
	"strings"
)

// The catalog templates' page structures in WordprocessingML: side panels
// and margin columns are borderless two-column tables (Word, LibreOffice and
// Google Docs all lay those out the same), header bands are a padded shaded
// box, and heading decorations are paragraph borders and shading.

const (
	docxSidebarTwips     = 3312 // 2.3in side panel
	docxColumnGapTwips   = 360  // 0.25in between the panel and the story
	docxPanelPadTwips    = 160  // padding inside a filled panel
	docxGutterTitleTwips = 1944 // 1.35in title column (layout "gutter")
	docxGutterDatesTwips = 1584 // 1.1in dates column (dates "gutter"/"timeline")
	docxGutterPadTwips   = 200
)

// ─── colours by column ──────────────────────────────────────────────────────

func (d *classicSerifDocx) inPanel() bool { return d.col == "sidebar" && d.spec.panelColor != "" }

func (d *classicSerifDocx) colText() string {
	if d.inPanel() && d.spec.panelText != "" {
		return d.spec.panelText
	}
	return d.textColor
}

func (d *classicSerifDocx) colMeta() string {
	if d.inPanel() && d.spec.panelMuted != "" {
		return d.spec.panelMuted
	}
	return d.spec.metaColor
}

func (d *classicSerifDocx) colHeading() string {
	if d.inPanel() && d.spec.panelSolid() {
		return d.spec.panelText
	}
	return d.spec.headingColor
}

func (d *classicSerifDocx) colRule() string {
	if d.inPanel() && d.spec.panelRule != "" {
		return d.spec.panelRule
	}
	if d.spec.ruleColor == "" {
		return "666666"
	}
	return d.spec.ruleColor
}

func (d *classicSerifDocx) colAccent() string {
	if d.inPanel() && d.spec.panelSolid() {
		return d.spec.panelText
	}
	if d.spec.accentColor != "" {
		return d.spec.accentColor
	}
	return d.colHeading()
}

// ─── widths ─────────────────────────────────────────────────────────────────

func (d *classicSerifDocx) pageTextTwips() int { return 12240 - 2*d.marginTwips() }

func (d *classicSerifDocx) panelPad() int {
	if d.spec.panelColor != "" {
		return docxPanelPadTwips
	}
	return 0
}

// baseWidth is the text width of the column being written.
func (d *classicSerifDocx) baseWidth() int {
	switch d.col {
	case "main":
		return d.pageTextTwips() - docxSidebarTwips - docxColumnGapTwips
	case "sidebar":
		return docxSidebarTwips - 2*d.panelPad()
	}
	return d.pageTextTwips()
}

func (d *classicSerifDocx) rowWidths() (left, right int) {
	total := d.baseWidth()
	if d.rowKind == "gutter" {
		return docxGutterTitleTwips, total - docxGutterTitleTwips
	}
	return docxGutterDatesTwips, total - docxGutterDatesTwips
}

// measureTwips is the text width a right tab stop sits at.
func (d *classicSerifDocx) measureTwips() int {
	if d.rowOpen {
		_, right := d.rowWidths()
		if d.rowKind == "dates" && d.spec.dateMode == "timeline" {
			return right - docxGutterPadTwips
		}
		return right
	}
	return d.baseWidth()
}

func (d *classicSerifDocx) rightTab() string {
	return `<w:tabs><w:tab w:val="right" w:pos="` + itoa(d.measureTwips()) + `"/></w:tabs>`
}

// ─── tables ─────────────────────────────────────────────────────────────────

// base is where paragraphs go outside a table: the body or a column.
func (d *classicSerifDocx) base() *strings.Builder {
	switch d.col {
	case "main":
		return &d.mainBuf
	case "sidebar":
		return &d.sideBuf
	}
	return &d.body
}

func docxTable(widths []int, rows string) string {
	total := 0
	var grid strings.Builder
	for _, width := range widths {
		total += width
		grid.WriteString(`<w:gridCol w:w="` + itoa(width) + `"/>`)
	}
	return `<w:tbl><w:tblPr><w:tblW w:w="` + itoa(total) + `" w:type="dxa"/>` +
		`<w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/>` +
		`<w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders>` +
		`<w:tblLayout w:type="fixed"/>` +
		`<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="0" w:type="dxa"/>` +
		`<w:bottom w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
		`<w:tblGrid>` + grid.String() + `</w:tblGrid>` + rows + `</w:tbl>` +
		// Word wants a paragraph after a table; this one takes no room.
		`<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="40" w:lineRule="exact"/></w:pPr></w:p>`
}

type docxCellSpec struct {
	width                    int
	top, left, bottom, right int // margins in twips
	fill                     string
	leftBorder               string // colour of a rule down the cell's left edge
}

func docxCell(c docxCellSpec, content string) string {
	if strings.TrimSpace(content) == "" {
		content = `<w:p/>`
	}
	var props strings.Builder
	props.WriteString(`<w:tcW w:w="` + itoa(c.width) + `" w:type="dxa"/>`)
	if c.leftBorder != "" {
		props.WriteString(`<w:tcBorders><w:left w:val="single" w:sz="12" w:space="0" w:color="` + c.leftBorder + `"/></w:tcBorders>`)
	}
	if c.fill != "" {
		props.WriteString(`<w:shd w:val="clear" w:color="auto" w:fill="` + c.fill + `"/>`)
	}
	if c.top+c.left+c.bottom+c.right > 0 {
		props.WriteString(fmt.Sprintf(`<w:tcMar><w:top w:w="%d" w:type="dxa"/><w:left w:w="%d" w:type="dxa"/>`+
			`<w:bottom w:w="%d" w:type="dxa"/><w:right w:w="%d" w:type="dxa"/></w:tcMar>`, c.top, c.left, c.bottom, c.right))
	}
	return `<w:tc><w:tcPr>` + props.String() + `</w:tcPr>` + content + `</w:tc>`
}

// openRow starts a table row: left is its left cell's paragraphs, and what
// is written next goes into its right cell.
func (d *classicSerifDocx) openRow(kind, left string) {
	if d.rowKind != "" && d.rowKind != kind {
		d.closeTable()
	}
	d.closeRow()
	d.rowKind, d.rowLeft, d.rowOpen = kind, left, true
	d.rowBuf.Reset()
	d.out = &d.rowBuf
}

func (d *classicSerifDocx) closeRow() {
	if !d.rowOpen {
		return
	}
	leftWidth, rightWidth := d.rowWidths()
	leftCell := docxCellSpec{width: leftWidth}
	rightCell := docxCellSpec{width: rightWidth}
	switch {
	case d.rowKind == "gutter":
		before := d.style.sectionBefore
		leftCell.top, leftCell.right = before, docxGutterPadTwips
		rightCell.top = before
	case d.spec.dateMode == "timeline":
		leftCell.right = docxGutterPadTwips
		rightCell.left = docxGutterPadTwips
		rightCell.leftBorder = d.colAccent()
	default:
		leftCell.right = docxGutterPadTwips
	}
	d.tableRows.WriteString(`<w:tr>` + docxCell(leftCell, d.rowLeft) + docxCell(rightCell, d.rowBuf.String()) + `</w:tr>`)
	d.rowOpen = false
	d.rowLeft = ""
	d.rowBuf.Reset()
	d.out = d.base()
}

func (d *classicSerifDocx) closeTable() {
	d.closeRow()
	if d.rowKind == "" {
		return
	}
	if d.tableRows.Len() > 0 {
		left, right := d.rowWidths()
		d.base().WriteString(docxTable([]int{left, right}, d.tableRows.String()))
	}
	d.tableRows.Reset()
	d.rowKind = ""
	d.out = d.base()
}

// datesRow opens a "dates" row with the entry's dates in the left column.
func (d *classicSerifDocx) datesRow(dates string) {
	left := ""
	if dates != "" {
		left = `<w:p><w:pPr><w:spacing w:before="100" w:after="0" w:line="` + itoa(d.lineTwips()) + `" w:lineRule="auto"/></w:pPr>` +
			d.run(serifRun{text: dates, halfPt: d.spec.metaHalfPt, color: d.colMeta(), italic: d.spec.metaItalic}) + `</w:p>`
	}
	d.openRow("dates", left)
}

func (d *classicSerifDocx) finish() {
	if d.col != "" {
		d.column("")
	}
	d.closeTable()
}

// ─── columns ────────────────────────────────────────────────────────────────

func (d *classicSerifDocx) column(which string) {
	d.closeTable()
	switch which {
	case "main", "sidebar":
		d.col = which
		d.indentTwips = 0
		d.out = d.base()
		return
	}
	if d.col == "" {
		return
	}
	d.col = ""
	d.out = &d.body
	pad := d.panelPad()
	panel := docxCellSpec{width: docxSidebarTwips, top: pad, left: pad, bottom: pad, right: pad, fill: d.spec.panelColor}
	story := docxCellSpec{width: d.pageTextTwips() - docxSidebarTwips}
	var row string
	if d.spec.layout == "sidebar-right" {
		story.right = docxColumnGapTwips
		row = docxCell(story, d.mainBuf.String()) + docxCell(panel, d.sideBuf.String())
		d.body.WriteString(docxTable([]int{story.width, panel.width}, `<w:tr>`+row+`</w:tr>`))
	} else {
		story.left = docxColumnGapTwips
		row = docxCell(panel, d.sideBuf.String()) + docxCell(story, d.mainBuf.String())
		d.body.WriteString(docxTable([]int{panel.width, story.width}, `<w:tr>`+row+`</w:tr>`))
	}
	d.mainBuf.Reset()
	d.sideBuf.Reset()
}

// ─── header ─────────────────────────────────────────────────────────────────

func (d *classicSerifDocx) trackingTwentieths(em float64, halfPt int) int {
	return int(math.Round(em * float64(halfPt) / 2 * 20))
}

func (d *classicSerifDocx) nameRun(name, color string) serifRun {
	spec := d.spec
	return serifRun{text: name, font: spec.nameFont, halfPt: spec.nameHalfPt, bold: spec.nameBold, color: color,
		caps: spec.nameCaps, tracking: d.trackingTwentieths(spec.nameTracking, spec.nameHalfPt)}
}

// bandHeader writes the header as one padded box in the band colour: Word
// joins consecutive paragraphs with the same borders into a single block.
func (d *classicSerifDocx) bandHeader(name, headline, tagline string, contact []string, alignment string) {
	spec := d.spec
	fill := spec.panelColor
	if fill == "" {
		fill = spec.accentColor
	}
	ink := spec.panelText
	if ink == "" {
		ink = "FFFFFF"
	}
	soft := spec.panelMuted
	if soft == "" || !spec.panelSolid() {
		soft = ink
	}
	box := `<w:pBdr>` +
		`<w:top w:val="single" w:sz="4" w:space="12" w:color="` + fill + `"/>` +
		`<w:left w:val="single" w:sz="4" w:space="12" w:color="` + fill + `"/>` +
		`<w:bottom w:val="single" w:sz="4" w:space="12" w:color="` + fill + `"/>` +
		`<w:right w:val="single" w:sz="4" w:space="12" w:color="` + fill + `"/></w:pBdr>` +
		`<w:shd w:val="clear" w:color="auto" w:fill="` + fill + `"/>`
	line := func(after int, run serifRun) {
		d.out.WriteString(`<w:p><w:pPr>` + box + `<w:spacing w:before="0" w:after="` + itoa(after) + `"/>` +
			`<w:ind w:left="240" w:right="240"/><w:jc w:val="` + alignment + `"/></w:pPr>` + d.run(run) + `</w:p>`)
	}
	line(40, d.nameRun(name, ink))
	if headline != "" {
		line(40, serifRun{text: headline, halfPt: spec.headlineHalfPt, bold: true, color: ink})
	}
	if tagline != "" {
		line(40, serifRun{text: tagline, halfPt: spec.taglineHalfPt, color: soft})
	}
	if text := strings.Join(contact, d.sep()); text != "" {
		line(0, serifRun{text: text, halfPt: spec.contactHalfPt, color: soft})
	}
	// Room below the band before the first section.
	d.out.WriteString(`<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="160" w:lineRule="exact"/></w:pPr></w:p>`)
}

// splitHeader puts the name and title on the left and the contact details,
// one per line, flush right beside them.
func (d *classicSerifDocx) splitHeader(name, headline, tagline string, contact []string) {
	spec := d.spec
	para := func(alignment string, after int, run serifRun) string {
		return `<w:p><w:pPr><w:spacing w:before="0" w:after="` + itoa(after) + `"/><w:jc w:val="` + alignment + `"/></w:pPr>` +
			d.run(run) + `</w:p>`
	}
	var left, right strings.Builder
	left.WriteString(para("left", 40, d.nameRun(name, spec.nameColor)))
	if headline != "" {
		left.WriteString(para("left", 40, serifRun{text: headline, halfPt: spec.headlineHalfPt, bold: true, color: d.textColor}))
	}
	if tagline != "" {
		left.WriteString(para("left", 0, serifRun{text: tagline, halfPt: spec.taglineHalfPt, color: d.textColor}))
	}
	for _, item := range contact {
		right.WriteString(para("right", 0, serifRun{text: item, halfPt: spec.contactHalfPt, color: d.textColor}))
	}
	total := d.pageTextTwips()
	leftWidth := total * 3 / 5
	row := docxCell(docxCellSpec{width: leftWidth}, left.String()) +
		docxCell(docxCellSpec{width: total - leftWidth, left: 120}, right.String())
	d.out.WriteString(docxTable([]int{leftWidth, total - leftWidth}, `<w:tr>`+row+`</w:tr>`))
}

// ─── headings ───────────────────────────────────────────────────────────────

// catalogTitle writes a section title in the template's own treatment.
func (d *classicSerifDocx) catalogTitle(title, alignment string) {
	spec := d.spec
	if spec.layout != "gutter" {
		d.closeTable()
	}
	d.indentTwips = 0
	if spec.headingTitle {
		title = titleCaseWords(title)
	}
	d.sectionNo++
	heading, rule, accent := d.colHeading(), d.colRule(), d.colAccent()
	var decoration string
	switch spec.heading {
	case "rule":
		decoration = `<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="` + rule + `"/></w:pBdr>`
	case "double":
		decoration = `<w:pBdr><w:bottom w:val="double" w:sz="6" w:space="1" w:color="` + rule + `"/></w:pBdr>`
	case "dashed":
		decoration = `<w:pBdr><w:bottom w:val="dashed" w:sz="6" w:space="1" w:color="` + rule + `"/></w:pBdr>`
	case "bar":
		decoration = `<w:pBdr><w:left w:val="single" w:sz="24" w:space="6" w:color="` + accent + `"/></w:pBdr>`
	case "box":
		fill := spec.boxColor
		if d.inPanel() {
			fill = docxAccentTint(accent)
		}
		decoration = `<w:pBdr>` +
			`<w:top w:val="single" w:sz="4" w:space="1" w:color="` + fill + `"/>` +
			`<w:left w:val="single" w:sz="4" w:space="4" w:color="` + fill + `"/>` +
			`<w:bottom w:val="single" w:sz="4" w:space="1" w:color="` + fill + `"/>` +
			`<w:right w:val="single" w:sz="4" w:space="4" w:color="` + fill + `"/></w:pBdr>` +
			`<w:shd w:val="clear" w:color="auto" w:fill="` + fill + `"/>`
	case "ornament":
		alignment = "center"
		decoration = `<w:pBdr><w:top w:val="single" w:sz="4" w:space="3" w:color="` + rule + `"/>` +
			`<w:bottom w:val="single" w:sz="4" w:space="3" w:color="` + rule + `"/></w:pBdr>`
	}
	tracking := d.trackingTwentieths(spec.headingTracking, spec.headingHalfPt)
	halfPt := spec.headingHalfPt
	if spec.layout == "gutter" {
		// The title column is narrow: ease the spacing, then the size, so no
		// word breaks (measured in the base-14 metrics, with room to spare).
		family := spec.headingFamily
		if family == "" {
			family = fontFamilyClass(spec.headingFont, false, false)
		}
		measured := title
		if spec.headingCaps {
			measured = strings.ToUpper(measured)
		}
		size, track := fitTitle(pdfSanitize(measured), pdfFace{family: family, bold: spec.headingBold, italic: spec.headingItalic},
			float64(halfPt)/2, float64(tracking)/20, float64(docxGutterTitleTwips-docxGutterPadTwips)/20*0.92)
		halfPt, tracking = int(math.Floor(size*2)), int(math.Round(track*20))
	}
	var runs strings.Builder
	if spec.heading == "numbered" {
		runs.WriteString(d.run(serifRun{text: fmt.Sprintf("%02d  ", d.sectionNo), font: spec.headingFont,
			halfPt: halfPt, bold: true, color: accent}))
	}
	runs.WriteString(d.run(serifRun{text: title, font: spec.headingFont, halfPt: halfPt,
		bold: spec.headingBold, italic: spec.headingItalic, color: heading, caps: spec.headingCaps, tracking: tracking}))
	before := d.style.sectionBefore
	if spec.layout == "gutter" {
		before = 0
	}
	paragraph := `<w:p><w:pPr><w:keepNext/>` + decoration +
		`<w:spacing w:before="` + itoa(before) + `" w:after="80"/><w:jc w:val="` + alignment + `"/></w:pPr>` +
		runs.String() + `</w:p>`
	if spec.layout == "gutter" {
		d.openRow("gutter", paragraph)
		return
	}
	d.out.WriteString(paragraph)
	if spec.gutterDates() {
		d.indentTwips = docxGutterDatesTwips
	}
}

// ─── Harvard entries ────────────────────────────────────────────────────────

func (d *classicSerifDocx) firm(org, place, role, dates, alignment string, metaDates bool) {
	spec := d.spec
	if org == "" {
		org, role = role, ""
	}
	tab := d.rightTab()
	line1 := []string{d.run(serifRun{text: org, halfPt: spec.entryHalfPt, bold: true, color: d.colText()})}
	if place != "" {
		line1 = append(line1, d.run(serifRun{tab: true}), d.run(serifRun{text: place, halfPt: spec.bodyHalfPt, color: d.colText()}))
	}
	d.paragraph(`<w:keepNext/>`+tab, alignment, 100, 0, "", line1...)
	if role == "" && dates == "" {
		return
	}
	var line2 []string
	if role != "" {
		line2 = append(line2, d.run(serifRun{text: role, halfPt: spec.bodyHalfPt, italic: true, color: d.colText()}))
	}
	if dates != "" {
		when := serifRun{text: dates, halfPt: spec.bodyHalfPt, italic: spec.metaItalic, color: d.colText()}
		if metaDates {
			when.halfPt, when.color = spec.metaHalfPt, d.colMeta()
		}
		line2 = append(line2, d.run(serifRun{tab: true}), d.run(when))
	}
	d.paragraph(`<w:keepNext/>`+tab, alignment, 0, 20, "", line2...)
}
