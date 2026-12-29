package resume

import (
	"fmt"
	"math"
	"strings"
	"unicode/utf8"
)

// ─── header ─────────────────────────────────────────────────────────────────

func (h *handSetPDF) header(name, headline, tagline string, contact []string, alignment string) {
	h.name = name
	switch h.spec.header {
	case "band":
		h.bandHeader(name, headline, tagline, contact, alignment)
		return
	case "split":
		h.splitHeader(name, headline, tagline, contact)
		return
	}
	h.paragraph(pdfPara{runs: []pdfRun{h.nameRun(pdfSanitize(name), h.nameColor)}, alignment: alignment, after: 2})
	if headline != "" {
		run := h.body(pdfSanitize(headline), true)
		run.size = h.pt(h.spec.headlineHalfPt)
		h.paragraph(pdfPara{runs: []pdfRun{run}, alignment: alignment, after: 2})
	}
	if tagline != "" {
		run := h.body(pdfSanitize(tagline), false)
		run.size = h.pt(h.spec.taglineHalfPt)
		h.paragraph(pdfPara{runs: []pdfRun{run}, alignment: alignment, after: 2})
	}
	if line := h.join(contact); line != "" {
		run := h.body(line, false)
		run.size = h.pt(h.spec.contactHalfPt)
		h.paragraph(pdfPara{runs: []pdfRun{run}, alignment: alignment, before: 1})
	}
	if h.spec.catalog {
		h.gap(4)
	}
}

// bandHeader writes the header on a full-width block of the band colour.
func (h *handSetPDF) bandHeader(name, headline, tagline string, contact []string, alignment string) {
	fill := h.panelColor
	if h.spec.panelColor == "" {
		fill = h.accentColor
	}
	ink := pdfRGB{r: 1, g: 1, b: 1}
	if h.spec.panelText != "" {
		ink = h.panelText
	}
	soft := ink
	if h.spec.panelSolid() {
		soft = h.panelMuted
	}
	start := h.cur.Len()
	h.y = pdfPageH - math.Max(28, h.margin*0.6)
	h.paragraph(pdfPara{runs: []pdfRun{h.nameRun(pdfSanitize(name), ink)}, alignment: alignment, after: 2})
	if headline != "" {
		run := h.body(pdfSanitize(headline), true)
		run.size, run.color = h.pt(h.spec.headlineHalfPt), ink
		h.paragraph(pdfPara{runs: []pdfRun{run}, alignment: alignment, after: 2})
	}
	if tagline != "" {
		run := h.body(pdfSanitize(tagline), false)
		run.size, run.color = h.pt(h.spec.taglineHalfPt), soft
		h.paragraph(pdfPara{runs: []pdfRun{run}, alignment: alignment, after: 2})
	}
	if line := h.join(contact); line != "" {
		run := h.body(line, false)
		run.size, run.color = h.pt(h.spec.contactHalfPt), soft
		h.paragraph(pdfPara{runs: []pdfRun{run}, alignment: alignment, before: 1})
	}
	bottom := h.y - 12
	// The band goes under the text already written: splice it in first.
	text := append([]byte(nil), h.cur.Bytes()[start:]...)
	h.cur.Truncate(start)
	pdfFillRect(h.cur, fill, 0, bottom, pdfPageW, pdfPageH-bottom)
	h.cur.Write(text)
	h.y = bottom - 14
}

// splitHeader puts the name and title on the left and the contact details,
// one per line, flush right beside them.
func (h *handSetPDF) splitHeader(name, headline, tagline string, contact []string) {
	top := h.y
	left, right := h.left, h.right
	split := left + (right-left)*0.6
	h.right = split
	h.paragraph(pdfPara{runs: []pdfRun{h.nameRun(pdfSanitize(name), h.nameColor)}, alignment: "left", after: 2})
	if headline != "" {
		run := h.body(pdfSanitize(headline), true)
		run.size = h.pt(h.spec.headlineHalfPt)
		h.paragraph(pdfPara{runs: []pdfRun{run}, alignment: "left", after: 2})
	}
	if tagline != "" {
		run := h.body(pdfSanitize(tagline), false)
		run.size = h.pt(h.spec.taglineHalfPt)
		h.paragraph(pdfPara{runs: []pdfRun{run}, alignment: "left"})
	}
	leftBottom := h.y
	h.y = top - 2
	h.left, h.right = split+12, right
	for _, item := range contact {
		if text := strings.TrimSpace(pdfSanitize(item)); text != "" {
			run := h.body(text, false)
			run.size = h.pt(h.spec.contactHalfPt)
			h.paragraph(pdfPara{runs: []pdfRun{run}, alignment: "right"})
		}
	}
	h.left, h.right = left, right
	h.y = math.Min(leftBottom, h.y) - 4
}

// ─── headings ───────────────────────────────────────────────────────────────

func (h *handSetPDF) sectionTitle(title, alignment string) {
	text := pdfSanitize(title)
	if h.spec.headingCaps {
		text = strings.ToUpper(text)
	} else if h.spec.headingTitle {
		text = titleCaseWords(text)
	}
	if strings.TrimSpace(text) == "" {
		return
	}
	if h.spec.catalog {
		h.catalogTitle(text, alignment)
		return
	}
	style := h.style.headingStyle
	if h.spec.sourceHeadings {
		style = ""
		if h.spec.headingRule {
			style = "rule"
		}
	}
	para := pdfPara{
		runs:      []pdfRun{{text: text, face: h.headFace, size: h.pt(h.spec.headingHalfPt), color: h.headingColor}},
		alignment: alignment,
		before:    float64(h.style.sectionBefore) / 20,
		// The heading keeps its rule and the first line of what follows.
		keep: 6 + 2*h.pt(h.spec.bodyHalfPt)*h.lead,
	}
	if style == "accent" {
		tint := pdfHexRGB(docxAccentTint(h.accent))
		para.fill = &tint
	}
	h.paragraph(para)
	if style == "rule" {
		pdfStrokeLine(h.cur, h.ruleColor, 0.75, h.margin, h.y-1, pdfPageW-h.margin, h.y-1, false)
		h.gap(2)
	}
	h.gap(3)
}

// catalogTitle draws a section title in the template's own treatment.
func (h *handSetPDF) catalogTitle(text, alignment string) {
	h.settle()
	h.contentIndent = 0
	h.sectionNo++
	size := h.pt(h.spec.headingHalfPt)
	heading := pdfRun{text: text, face: h.headFace, size: size, color: h.colHeading(), track: h.spec.headingTracking * size}
	runs := []pdfRun{heading}
	if h.spec.heading == "numbered" {
		number := pdfRun{text: fmt.Sprintf("%02d  ", h.sectionNo), face: pdfFace{family: h.headFace.family, bold: true},
			size: size, color: h.colAccent()}
		runs = []pdfRun{number, heading}
	}
	para := pdfPara{runs: runs, alignment: alignment}
	if h.spec.heading == "ornament" {
		para.alignment = "center"
	}
	switch h.spec.heading {
	case "box":
		fill := h.boxColor
		if h.inPanel() {
			fill = pdfHexRGB(docxAccentTint(h.accent))
		}
		para.fill = &fill
		para.indent = 4
	case "bar":
		para.indent = 8
	}

	bodyLine := h.pt(h.spec.bodyHalfPt) * h.lead
	h.gap(float64(h.style.sectionBefore) / 20)
	// The title keeps its decoration and the first lines of what follows.
	h.ensure(size*h.lead + 8 + 2*bodyLine)
	top := h.y

	if h.spec.layout == "gutter" {
		last := &para.runs[len(para.runs)-1]
		last.size, last.track = fitTitle(last.text, last.face, last.size, last.track, pdfGutterTitleW-12-para.indent)
		end := h.aside(para, h.left, h.left+pdfGutterTitleW-12)
		h.decorateTitle(top, end.y, h.left, h.left+pdfGutterTitleW-12)
		h.titleBottom = pdfMark{page: end.page, y: end.y - 4, set: true}
		h.contentIndent = pdfGutterTitleW
		return
	}
	if h.spec.heading == "ornament" {
		h.y -= 3
	}
	h.paragraph(para)
	h.decorateTitle(top, h.y, h.left, h.right)
	switch h.spec.heading {
	case "rule", "double", "dashed", "ornament":
		h.gap(4)
	}
	h.gap(3)
	if h.spec.gutterDates() {
		h.contentIndent = pdfGutterDatesW
	}
}

// fitTitle eases a title's letter spacing, then its size, until its longest
// word fits maxW: a narrow margin column must never break a word.
func fitTitle(text string, face pdfFace, size, track, maxW float64) (float64, float64) {
	run := pdfRun{face: face, size: size, track: track}
	widest, width := "", 0.0
	for _, word := range strings.Fields(text) {
		if w := run.width(word); w > width {
			widest, width = word, w
		}
	}
	if width <= maxW {
		return size, track
	}
	bare := face.width(widest, size)
	if bare <= maxW {
		return size, math.Max(0, (maxW-bare)/float64(utf8.RuneCountInString(widest)))
	}
	return math.Floor(size*maxW/bare*10) / 10, 0
}

// decorateTitle draws a title's rules or bar between top and bottom.
func (h *handSetPDF) decorateTitle(top, bottom, x0, x1 float64) {
	rule := h.colRule()
	switch h.spec.heading {
	case "rule":
		pdfStrokeLine(h.cur, rule, 0.75, x0, bottom-1, x1, bottom-1, false)
	case "double":
		pdfStrokeLine(h.cur, rule, 0.5, x0, bottom-1, x1, bottom-1, false)
		pdfStrokeLine(h.cur, rule, 0.5, x0, bottom-3, x1, bottom-3, false)
	case "dashed":
		pdfStrokeLine(h.cur, rule, 0.75, x0, bottom-1, x1, bottom-1, true)
	case "ornament":
		pdfStrokeLine(h.cur, rule, 0.5, x0, top, x1, top, false)
		pdfStrokeLine(h.cur, rule, 0.5, x0, bottom-1, x1, bottom-1, false)
	case "bar":
		pdfFillRect(h.cur, h.colAccent(), x0, bottom+1, 3, top-bottom-2)
	}
}

// ─── entries ────────────────────────────────────────────────────────────────

// beginEntry starts an entry in a dates-column layout: it draws the dates
// (and the timeline's dot) beside where the entry's first line will go.
func (h *handSetPDF) beginEntry(dates string, room float64) {
	h.settleDates()
	h.gap(5)
	h.ensure(room)
	if dates != "" {
		h.datesBottom = h.aside(pdfPara{runs: []pdfRun{h.meta(dates)}, alignment: "left"},
			h.left, h.left+pdfGutterDatesW-16)
	}
	if h.spec.dateMode == "timeline" {
		dot := h.pt(h.spec.entryHalfPt)
		pdfDot(h.cur, h.colAccent(), h.timelineX(), h.y-dot*0.62, 2.6)
		h.timeline = h.mark()
	}
}

func (h *handSetPDF) entry(titleParts, metaParts []string, dates, alignment string) {
	title, meta := h.join(titleParts), h.join(metaParts)
	dates = strings.TrimSpace(pdfSanitize(dates))
	bodyLine := h.pt(h.spec.bodyHalfPt) * h.lead
	before := 5.0
	if h.spec.gutterDates() {
		h.beginEntry(dates, h.pt(h.spec.entryHalfPt)*h.lead+bodyLine*2)
		dates, before = "", 0
	} else {
		h.settleDates()
	}
	if title == "" && dates != "" {
		title, dates = dates, ""
	}
	if title != "" {
		run := h.body(title, true)
		run.size = h.pt(h.spec.entryHalfPt)
		para := pdfPara{runs: []pdfRun{run}, alignment: alignment, before: before, keep: bodyLine}
		if meta != "" {
			para.keep += h.lineHeight(h.meta(meta))
		}
		if dates != "" {
			right := h.meta(dates)
			para.right = &right
		}
		h.paragraph(para)
	}
	if meta != "" {
		metaBefore := 0.0
		if title == "" {
			metaBefore = before
		}
		h.paragraph(pdfPara{runs: []pdfRun{h.meta(meta)}, alignment: alignment, before: metaBefore, after: 1, keep: bodyLine})
	}
}

// firm is a Harvard-style entry: the organisation bold with its place flush
// right, then the role in italics with the dates flush right.
func (h *handSetPDF) firm(org, place, role, dates, alignment string, metaDates bool) {
	h.settleDates()
	org, place = strings.TrimSpace(pdfSanitize(org)), strings.TrimSpace(pdfSanitize(place))
	role, dates = strings.TrimSpace(pdfSanitize(role)), strings.TrimSpace(pdfSanitize(dates))
	if org == "" {
		org, role = role, ""
	}
	bodyLine := h.pt(h.spec.bodyHalfPt) * h.lead
	first := h.body(org, true)
	first.size = h.pt(h.spec.entryHalfPt)
	para := pdfPara{runs: []pdfRun{first}, alignment: alignment, before: 5, keep: bodyLine * 2}
	if place != "" {
		right := h.body(place, false)
		para.right = &right
	}
	h.paragraph(para)
	if role == "" && dates == "" {
		return
	}
	second := pdfPara{alignment: alignment, after: 1, keep: bodyLine}
	if role != "" {
		run := h.body(role, false)
		run.face.italic = true
		second.runs = []pdfRun{run}
	}
	if dates != "" {
		right := h.body(dates, false)
		right.face.italic = h.spec.metaItalic
		if metaDates {
			right = h.meta(dates)
		}
		second.right = &right
	}
	h.paragraph(second)
}

func (h *handSetPDF) bullet(text, alignment, markerGlyph string) {
	clean := strings.TrimSpace(pdfSanitize(text))
	if clean == "" {
		return
	}
	glyph := pdfGlyph(markerGlyph, pdfGlyphBullet)
	if markerGlyph == "▪" {
		glyph = pdfGlyphSquare
	}
	if alignment != "left" {
		h.paragraph(pdfPara{runs: []pdfRun{h.body(glyph+" "+clean, false)}, alignment: alignment, before: 2})
		return
	}
	marker := h.body(glyph, false)
	// Word's list indent: 245 twips, the text hanging under itself.
	h.paragraph(pdfPara{runs: []pdfRun{h.body(clean, false)}, alignment: "left", indent: 12.25, before: 2, marker: &marker})
}

func (h *handSetPDF) bodyText(label, text, alignment string) {
	h.settleDates()
	runs := []pdfRun{}
	if label = strings.TrimSpace(pdfSanitize(label)); label != "" {
		runs = append(runs, h.body(label+": ", true))
	}
	runs = append(runs, h.body(pdfSanitize(text), false))
	h.paragraph(pdfPara{runs: runs, alignment: alignment, after: 2})
}

func (h *handSetPDF) education(degree string, restParts []string, dates, details, alignment string) {
	degree = strings.TrimSpace(pdfSanitize(degree))
	rest := h.join(restParts)
	dates = strings.TrimSpace(pdfSanitize(dates))
	runs := []pdfRun{}
	if degree != "" {
		runs = append(runs, h.body(degree, true))
		if rest != "" {
			rest = h.sep() + rest
		}
	}
	if rest != "" {
		runs = append(runs, h.body(rest, false))
	}
	switch {
	case len(runs) > 0 && h.spec.gutterDates():
		h.beginEntry(dates, h.pt(h.spec.bodyHalfPt)*h.lead*2)
		dates = ""
	case len(runs) > 0:
		h.settleDates()
	}
	if len(runs) > 0 {
		para := pdfPara{runs: runs, alignment: alignment, after: 2}
		if dates != "" {
			right := h.meta(dates)
			para.right = &right
		}
		h.paragraph(para)
	}
	if details = strings.TrimSpace(pdfSanitize(details)); details != "" {
		h.paragraph(pdfPara{runs: []pdfRun{h.meta(details)}, alignment: alignment, after: 2})
	}
}
