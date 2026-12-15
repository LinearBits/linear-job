package resume

import (
	"bytes"
	"math"
	"strconv"
	"strings"
	"unicode/utf8"
)

// PDF geometry of the catalog layouts, in points.
const (
	pdfSidebarW     = 2.3 * 72
	pdfColumnGap    = 18
	pdfPanelPad     = 10
	pdfGutterTitleW = 1.35 * 72
	pdfGutterDatesW = 1.1 * 72
)

type handSetPDF struct {
	*pdfDoc
	spec  handSetSpec
	style docxPresentation
	// lead is the line advance over the font size (Word's "auto" spacing).
	lead                       float64
	textColor, metaColor       pdfRGB
	nameColor, headingColor    pdfRGB
	ruleColor, accentColor     pdfRGB
	boxColor, panelColor       pdfRGB
	panelText, panelMuted      pdfRGB
	panelRule                  pdfRGB
	accent                     string
	bodyFace, headFace, nameFc pdfFace
	name                       string

	// The column being written: its text bounds, and the page it is on.
	left, right float64
	page        int
	// pageTops is the first line's height on each page (below a running name).
	pageTops []float64
	// contentIndent moves body text off the dates column or the title column.
	contentIndent float64
	col           string
	columnTop     pdfMark
	mainEnd       pdfMark
	sectionNo     int
	// titleBottom and datesBottom are where a margin-column title or an
	// entry's dates end, so the flow below clears them.
	titleBottom, datesBottom pdfMark
	// timeline is where the current entry's line started.
	timeline pdfMark
}

func pdfHexRGB(hex string) pdfRGB {
	color, _ := pdfRGBFromHex("#" + hex)
	return color
}

// buildHandSetPDF writes a hand-set layout as a selectable-text PDF.
func buildHandSetPDF(m Mapping, layout handSetLayout) ([]byte, error) {
	spec, style, textColor, accent := layout.spec, layout.style, layout.textColor, layout.accent
	lineTwips, marginTwips := style.lineTwips, style.marginTwips
	if spec.lineTwips > 0 {
		lineTwips = spec.lineTwips
	}
	if spec.marginTwips > 0 {
		marginTwips = spec.marginTwips
	}
	family := func(explicit, font string) string {
		if explicit == "sans" || explicit == "serif" || explicit == "mono" {
			return explicit
		}
		return fontFamilyClass(font, false, false)
	}
	ruleColor := spec.ruleColor
	if ruleColor == "" {
		ruleColor = "666666"
	}
	h := &handSetPDF{
		pdfDoc:       &pdfDoc{margin: float64(marginTwips) / 20},
		spec:         spec,
		style:        style,
		lead:         1.15 * float64(lineTwips) / 240,
		textColor:    pdfHexRGB(textColor),
		metaColor:    pdfHexRGB(spec.metaColor),
		nameColor:    pdfHexRGB(spec.nameColor),
		headingColor: pdfHexRGB(spec.headingColor),
		ruleColor:    pdfHexRGB(ruleColor),
		accentColor:  pdfHexRGB(spec.accentColor),
		boxColor:     pdfHexRGB(spec.boxColor),
		panelColor:   pdfHexRGB(spec.panelColor),
		panelText:    pdfHexRGB(spec.panelText),
		panelMuted:   pdfHexRGB(spec.panelMuted),
		panelRule:    pdfHexRGB(spec.panelRule),
		accent:       accent,
		bodyFace:     pdfFace{family: family(spec.bodyFamily, style.fontName)},
	}
	if spec.accentColor == "" {
		h.accentColor = h.headingColor
	}
	h.headFace = pdfFace{family: family(spec.headingFamily, spec.headingFont), bold: spec.headingBold,
		italic: spec.headingItalic}
	h.nameFc = pdfFace{family: family(spec.nameFamily, spec.nameFont), bold: spec.nameBold}
	h.left, h.right = h.margin, pdfPageW-h.margin
	h.goToPage(0)
	h.y = h.pageTops[0]
	walkHandSet(m, spec, h)
	h.settle()
	if spec.pageNumbers {
		h.numberPages()
	}
	return h.render()
}

// ─── pages and columns ──────────────────────────────────────────────────────

func (h *handSetPDF) addPage() {
	buf := &bytes.Buffer{}
	h.pages = append(h.pages, buf)
	top := pdfPageH - h.margin
	if h.spec.runningHeader && len(h.pages) > 1 {
		run := h.meta(pdfSanitize(h.name))
		run.face.italic = false
		run.color = h.metaColor
		run.size = h.pt(h.spec.furnitureHalfPt)
		baseline := pdfPageH - 20 - run.size
		pdfTextOp(buf, run, run.text, h.margin, baseline)
		top = math.Min(top, baseline-run.size*0.4-6)
	}
	h.pageTops = append(h.pageTops, top)
}

func (h *handSetPDF) goToPage(i int) {
	for len(h.pages) <= i {
		h.addPage()
	}
	h.page = i
	h.cur = h.pages[i]
}

// ensure moves the current column to its next page unless height fits.
func (h *handSetPDF) ensure(height float64) {
	if h.y-height >= h.margin {
		return
	}
	h.goToPage(h.page + 1)
	h.y = h.pageTops[h.page]
	if h.col == "sidebar" && h.spec.panelColor != "" {
		h.fillPanel(h.y + pdfPanelPad)
		h.y -= pdfPanelPad
	}
}

func (h *handSetPDF) mark() pdfMark { return pdfMark{page: h.page, y: h.y, set: true} }

// lowest is the later of two places in the flow.
func lowest(a, b pdfMark) pdfMark {
	switch {
	case !a.set:
		return b
	case !b.set:
		return a
	case a.page != b.page:
		if a.page > b.page {
			return a
		}
		return b
	case a.y < b.y:
		return a
	}
	return b
}

// settleDates clears the last entry's dates column and ends its timeline.
func (h *handSetPDF) settleDates() {
	h.closeTimeline()
	h.y = clearOf(h.datesBottom, h.page, h.y)
	h.datesBottom = pdfMark{}
}

// settle also clears a margin-column section title.
func (h *handSetPDF) settle() {
	h.settleDates()
	h.y = clearOf(h.titleBottom, h.page, h.y)
	h.titleBottom = pdfMark{}
}

func clearOf(bottom pdfMark, page int, y float64) float64 {
	if bottom.set && bottom.page == page && bottom.y < y {
		return bottom.y
	}
	return y
}

func (h *handSetPDF) panelBounds() (x0, x1 float64) {
	if h.spec.layout == "sidebar-right" {
		return pdfPageW - h.margin - pdfSidebarW, pdfPageW - h.margin
	}
	return h.margin, h.margin + pdfSidebarW
}

// fillPanel paints the side panel on the current page from top down to the
// page's foot, bleeding to the outer edge.
func (h *handSetPDF) fillPanel(top float64) {
	if h.spec.panelColor == "" {
		return
	}
	x0, x1 := h.panelBounds()
	if h.spec.layout == "sidebar-right" {
		x1 = pdfPageW
	} else {
		x0 = 0
	}
	pdfFillRect(h.cur, h.panelColor, x0, 0, x1-x0, top)
}

func (h *handSetPDF) column(which string) {
	h.settle()
	switch which {
	case "main":
		h.col = "main"
		if h.spec.panelColor != "" {
			h.gap(pdfPanelPad)
		}
		h.columnTop = h.mark()
		x0, x1 := h.panelBounds()
		if h.spec.layout == "sidebar-right" {
			h.left, h.right = h.margin, x0-pdfColumnGap
		} else {
			h.left, h.right = x1+pdfColumnGap, pdfPageW-h.margin
		}
	case "sidebar":
		h.mainEnd = h.mark()
		h.col = "sidebar"
		h.goToPage(h.columnTop.page)
		h.y = h.columnTop.y
		pad := 0.0
		if h.spec.panelColor != "" {
			pad = pdfPanelPad
			h.fillPanel(h.y + pdfPanelPad/2)
			h.y -= pdfPanelPad / 2
		}
		x0, x1 := h.panelBounds()
		h.left, h.right = x0+pad, x1-pad
	default:
		end := lowest(h.mainEnd, h.mark())
		h.col = ""
		h.goToPage(end.page)
		h.y = end.y
		h.left, h.right = h.margin, pdfPageW-h.margin
	}
	h.contentIndent = 0
}

// ─── colours by column ──────────────────────────────────────────────────────

func (h *handSetPDF) inPanel() bool { return h.col == "sidebar" && h.spec.panelColor != "" }

func (h *handSetPDF) colText() pdfRGB {
	if h.inPanel() {
		return h.panelText
	}
	return h.textColor
}

func (h *handSetPDF) colMeta() pdfRGB {
	if h.inPanel() {
		return h.panelMuted
	}
	return h.metaColor
}

func (h *handSetPDF) colHeading() pdfRGB {
	if h.inPanel() && h.spec.panelSolid() {
		return h.panelText
	}
	return h.headingColor
}

func (h *handSetPDF) colRule() pdfRGB {
	if h.inPanel() {
		return h.panelRule
	}
	return h.ruleColor
}

func (h *handSetPDF) colAccent() pdfRGB {
	if h.inPanel() && h.spec.panelSolid() {
		return h.panelText
	}
	return h.accentColor
}

// ─── runs ───────────────────────────────────────────────────────────────────

// pt is a spec size in points at the presentation's scale, rounded to the
// half-point as Word does.
func (h *handSetPDF) pt(halfPt int) float64 {
	return math.Round(float64(halfPt)*h.style.fontScale) / 2
}

func (h *handSetPDF) sep() string { return " " + pdfGlyph(h.spec.contactSep, "|") + " " }

// join sanitises the parts and joins the ones left with the separator.
func (h *handSetPDF) join(parts []string) string {
	clean := make([]string, 0, len(parts))
	for _, part := range parts {
		if text := strings.TrimSpace(pdfSanitize(part)); text != "" {
			clean = append(clean, text)
		}
	}
	return strings.Join(clean, h.sep())
}

func (h *handSetPDF) body(text string, bold bool) pdfRun {
	face := h.bodyFace
	face.bold = bold
	return pdfRun{text: text, face: face, size: h.pt(h.spec.bodyHalfPt), color: h.colText()}
}

func (h *handSetPDF) meta(text string) pdfRun {
	face := h.bodyFace
	face.italic = h.spec.metaItalic
	return pdfRun{text: text, face: face, size: h.pt(h.spec.metaHalfPt), color: h.colMeta()}
}

func (h *handSetPDF) nameRun(text string, color pdfRGB) pdfRun {
	if h.spec.nameCaps {
		text = strings.ToUpper(text)
	}
	size := h.pt(h.spec.nameHalfPt)
	return pdfRun{text: text, face: h.nameFc, size: size, color: color, track: h.spec.nameTracking * size}
}

func (h *handSetPDF) lineHeight(run pdfRun) float64 { return run.size * h.lead }

func (h *handSetPDF) numberPages() {
	for i, page := range h.pages {
		run := h.meta(strconv.Itoa(i + 1))
		run.face.italic = false
		run.color = h.metaColor
		run.size = h.pt(h.spec.furnitureHalfPt)
		pdfTextOp(page, run, run.text, pdfPageW-h.margin-run.face.width(run.text, run.size), 22)
	}
}

// ─── paragraphs ─────────────────────────────────────────────────────────────

// paragraph wraps the runs to the column's measure and draws them line by line.
func (h *handSetPDF) paragraph(p pdfPara) {
	var words []pdfWord
	pendingSpace := false
	for i, run := range p.runs {
		if run.text == "" {
			continue
		}
		if strings.TrimLeft(run.text, " ") != run.text {
			pendingSpace = true
		}
		for j, field := range strings.Fields(run.text) {
			words = append(words, pdfWord{text: field, run: i, space: pendingSpace || j > 0, width: run.width(field)})
			pendingSpace = false
		}
		if strings.TrimRight(run.text, " ") != run.text {
			pendingSpace = true
		}
	}
	if len(words) == 0 && p.right == nil {
		return
	}

	from := h.left + h.contentIndent
	measure := h.right - from - p.indent
	rightWidth := 0.0
	if p.right != nil {
		rightWidth = p.right.width(p.right.text)
	}
	avail := func(first bool) float64 {
		w := measure
		if first && p.right != nil {
			w -= rightWidth + 12
		}
		return math.Max(w, 36)
	}
	spaceWidth := func(w pdfWord) float64 { return p.runs[w.run].width(" ") }

	var lines []pdfLine
	var cur pdfLine
	for _, w := range words {
		maxW := avail(len(lines) == 0)
		gap := 0.0
		if len(cur.words) > 0 && w.space {
			gap = spaceWidth(w)
		}
		if len(cur.words) > 0 && cur.width+gap+w.width > maxW {
			lines = append(lines, cur)
			cur, gap, maxW = pdfLine{}, 0, avail(false)
		}
		// A word wider than the measure is broken by character.
		run := p.runs[w.run]
		// Measured forward, one rune at a time: shrinking from the whole word
		// re-measured every prefix, cubic in its length (an 8k-character word
		// held a core for seconds).
		for w.width > maxW && len(w.text) > 1 {
			cut, acc := 0, 0.0
			for i, r := range w.text {
				cw := run.width(string(r))
				if i > 0 && acc+cw > maxW {
					break
				}
				acc, cut = acc+cw, i+utf8.RuneLen(r)
			}
			if cut >= len(w.text) {
				break
			}
			piece := pdfWord{text: w.text[:cut], run: w.run, width: run.width(w.text[:cut])}
			lines = append(lines, pdfLine{words: []pdfWord{piece}, width: piece.width})
			w.text, w.space = w.text[cut:], false
			w.width = run.width(w.text)
			maxW = avail(false)
		}
		cur.words = append(cur.words, w)
		cur.width += gap + w.width
	}
	if len(cur.words) > 0 || len(lines) == 0 {
		lines = append(lines, cur)
	}

	firstSize := 0.0
	for _, run := range p.runs {
		firstSize = math.Max(firstSize, run.size)
	}
	if p.right != nil {
		firstSize = math.Max(firstSize, p.right.size)
	}
	h.gap(p.before)
	h.ensure(firstSize*h.lead + p.keep)
	for li, line := range lines {
		size := 0.0
		for _, w := range line.words {
			size = math.Max(size, p.runs[w.run].size)
		}
		if li == 0 {
			if p.right != nil {
				size = math.Max(size, p.right.size)
			}
			if p.marker != nil {
				size = math.Max(size, p.marker.size)
			}
		}
		advance := size * h.lead
		h.ensure(advance)
		baseline := h.y - size
		if p.fill != nil {
			pdfFillRect(h.cur, *p.fill, from, h.y-advance, h.right-from, advance)
		}
		x := from + p.indent
		switch p.alignment {
		case "center":
			x = from + (h.right-from-line.width)/2
		case "right":
			x = h.right - line.width
		}
		if li == 0 && p.marker != nil {
			pdfTextOp(h.cur, *p.marker, p.marker.text, from, baseline)
		}
		for i := 0; i < len(line.words); {
			first := line.words[i]
			width := first.width
			j := i
			var textBuf strings.Builder
			for j+1 < len(line.words) && line.words[j+1].run == first.run {
				if j == i {
					textBuf.WriteString(first.text)
				}
				next := line.words[j+1]
				if next.space {
					textBuf.WriteByte(' ')
					width += spaceWidth(next)
				}
				textBuf.WriteString(next.text)
				width += next.width
				j++
			}
			text := first.text
			if j > i {
				text = textBuf.String()
			}
			pdfTextOp(h.cur, p.runs[first.run], text, x, baseline)
			x += width
			if j+1 < len(line.words) && line.words[j+1].space {
				x += spaceWidth(line.words[j+1])
			}
			i = j + 1
		}
		if li == 0 && p.right != nil {
			pdfTextOp(h.cur, *p.right, p.right.text, h.right-rightWidth, baseline)
		}
		h.y -= advance
	}
	h.gap(p.after)
}

// aside draws a paragraph in a margin column [x0, x1] beside the flow, from
// the current height, without moving the flow; it returns where it ended.
// The caller has made room for it on this page.
func (h *handSetPDF) aside(p pdfPara, x0, x1 float64) pdfMark {
	left, right, indent, y := h.left, h.right, h.contentIndent, h.y
	h.left, h.right, h.contentIndent = x0, x1, 0
	h.paragraph(p)
	end := h.mark()
	h.left, h.right, h.contentIndent, h.y = left, right, indent, y
	return end
}

// ─── timeline ───────────────────────────────────────────────────────────────

func (h *handSetPDF) timelineX() float64 { return h.left + pdfGutterDatesW - 8 }

// closeTimeline draws the current entry's line from its dot down to here.
func (h *handSetPDF) closeTimeline() {
	from := h.timeline
	if !from.set {
		return
	}
	h.timeline = pdfMark{}
	x, color := h.timelineX(), h.colAccent()
	for page := from.page; page <= h.page && page < len(h.pages); page++ {
		top := h.pageTops[page]
		if page == from.page {
			top = from.y
		}
		bottom := h.margin
		if page == h.page {
			bottom = h.y
		}
		if top > bottom {
			pdfStrokeLine(h.pages[page], color, 1, x, top, x, bottom, false)
		}
	}
}
