package resume

import (
	"math"
	"sort"
	"strings"
)

// ── reading model ───────────────────────────────────────────────────────────
// Both readers (PDF with geometry, DOCX as a paragraph flow) produce a
// layoutDoc; one analysis then classifies lines and distils the style.

type layoutRun struct {
	text   string
	x      float64
	endX   float64
	size   float64
	font   string // cleaned family name
	family string // serif | sans | mono
	bold   bool
	italic bool
	color  string // #rrggbb
}

type layoutLine struct {
	runs     []layoutRun
	page     int
	x, w     float64
	top      float64
	baseline float64
	size     float64
	text     string
	font     string
	family   string
	bold     bool
	italic   bool
	color    string
	align    string
	// textX is where the words start after a bullet glyph (hanging indent).
	textX float64
	// dateRight: a date range set flush right on the same line.
	dateRight bool
	// dateFlush: a date on its own, set against the right edge (a right-
	// aligned paragraph, or a later table cell beside the role).
	dateFlush bool
	// wrapped: a bullet's second or later line, hanging under its words.
	wrapped bool
	// DOCX paragraph facts.
	numbered      bool
	glyph         string
	ruleBelow     bool
	ruleAbove     bool
	spaceBefore   float64 // points
	lineSpacing   float64 // ratio to single
	headingStyled bool
	titleStyled   bool
	inTable       bool

	role    string
	section string
	chars   int
}

type layoutPage struct {
	width, height float64
	flow          bool
	lines         []*layoutLine
	rules         []SourceRule
	images        int
	columns       int
}

type layoutDoc struct {
	format    string
	pageCount int
	pages     []*layoutPage
	truncated bool
	// DOCX document facts.
	marginInches float64
	tables       bool
	tableColumns int
	// maxCellParas is the most paragraphs in one table cell: a sidebar
	// layout fills its cells, a role | dates row holds a line in each.
	maxCellParas  int
	headerText    string
	pageNumbers   bool
	images        int
	textBoxes     bool
	runningHeader bool
}

// ── analysis ────────────────────────────────────────────────────────────────

type layoutAnalysis struct {
	doc        *layoutDoc
	lines      []*layoutLine // reading order across pages
	bodySize   float64
	bodyColor  string
	nameLine   *layoutLine
	headings   []*layoutLine
	textLeft   float64
	textRight  float64
	pageWidth  float64
	pageHeight float64
}

func analyzeLayoutDoc(doc *layoutDoc) *SourceLayout {
	a := &layoutAnalysis{doc: doc}
	for _, page := range doc.pages {
		for _, line := range page.lines {
			if line.text != "" {
				a.lines = append(a.lines, line)
			}
		}
	}
	if len(doc.pages) > 0 {
		a.pageWidth, a.pageHeight = doc.pages[0].width, doc.pages[0].height
	}
	if len(a.lines) == 0 {
		return nil
	}
	a.measure()
	a.classify()
	style := a.style()
	layout := a.output(style)
	return layout
}

func (a *layoutAnalysis) measure() {
	sizes, colors := map[float64]int{}, map[string]int{}
	var lefts, rights []float64
	for _, line := range a.lines {
		for _, run := range line.runs {
			n := len([]rune(strings.TrimSpace(run.text)))
			if n == 0 {
				continue
			}
			sizes[math.Round(run.size*2)/2] += n
			colors[run.color] += n
		}
		if !a.doc.pages[line.page].flow {
			lefts = append(lefts, line.x)
			rights = append(rights, line.x+line.w)
		}
	}
	a.bodySize = modeFloat(sizes)
	if a.bodySize <= 0 {
		a.bodySize = 10.5
	}
	a.bodyColor = modeString(colors)
	if len(lefts) > 0 {
		sort.Float64s(lefts)
		sort.Float64s(rights)
		a.textLeft = lefts[len(lefts)*5/100]
		a.textRight = rights[len(rights)-1-len(rights)*5/100]
	}
	for _, line := range a.lines {
		if line.align == "" {
			line.align = a.alignOf(line)
		}
	}
}

func (a *layoutAnalysis) alignOf(line *layoutLine) string {
	page := a.doc.pages[line.page]
	if page.flow || a.textRight <= a.textLeft {
		return "left"
	}
	textWidth := a.textRight - a.textLeft
	centre := line.x + line.w/2
	if line.x > a.textLeft+8 && math.Abs(centre-page.width/2) <= 0.06*page.width && line.w < 0.7*textWidth {
		return "center"
	}
	if line.x > a.textLeft+0.3*textWidth && math.Abs(line.x+line.w-a.textRight) <= 4 && !line.dateRight {
		return "right"
	}
	return "left"
}

func wordCount(text string) int { return len(strings.Fields(text)) }

func (a *layoutAnalysis) styled(line *layoutLine) bool {
	return line.bold || letterCase(line.text) == "upper" || line.size >= a.bodySize*1.12 ||
		(line.color != "" && line.color != a.bodyColor) || line.headingStyled || line.ruleBelow ||
		line.ruleAbove || a.ruleNear(line)
}

// ruleNear reports a horizontal rule just under or over a line (PDF only).
func (a *layoutAnalysis) ruleNear(line *layoutLine) bool {
	page := a.doc.pages[line.page]
	if page.flow {
		return line.ruleBelow || line.ruleAbove
	}
	for _, rule := range page.rules {
		overlaps := rule.X < line.x+line.w && rule.X+rule.W > line.x
		below := rule.Y >= line.baseline-2 && rule.Y <= line.baseline+line.size*0.9
		above := rule.Y <= line.top+2 && rule.Y >= line.top-line.size*0.9
		if overlaps && (below || above) {
			return true
		}
	}
	return false
}

func headingShaped(text string) bool {
	text = strings.TrimSpace(text)
	if text == "" || len([]rune(text)) > 48 || wordCount(text) > 6 {
		return false
	}
	if strings.HasSuffix(text, ".") || strings.HasSuffix(text, ",") || leadingBullet(text) != "" {
		return false
	}
	if layoutEmailRe.MatchString(text) || layoutDateRangeRe.MatchString(text) {
		return false
	}
	// "Company | Role" lines are entries, never headings.
	return !hasSeparator(text)
}

// hasSeparator reports a spaced separator ("a | b", "a • b") in a line.
func hasSeparator(text string) bool {
	for _, sep := range contactSeparators {
		if sep != "–" && sep != "—" && sep != "/" && strings.Contains(text, " "+sep+" ") {
			return true
		}
	}
	return false
}

type headingSignature struct {
	font  string
	size  float64
	bold  bool
	upper bool
	color string
}

func signatureOf(line *layoutLine) headingSignature {
	return headingSignature{font: line.font, size: math.Round(line.size*2) / 2, bold: line.bold, upper: letterCase(line.text) == "upper", color: line.color}
}

func (a *layoutAnalysis) classify() {
	// Furniture: running headers and page numbers in the page margins.
	for _, line := range a.lines {
		page := a.doc.pages[line.page]
		if page.flow {
			continue
		}
		inMargin := line.top < 0.07*page.height || line.baseline > 0.93*page.height
		if layoutPageNumberRe.MatchString(line.text) && (inMargin || line.baseline > 0.85*page.height) {
			line.role, line.section = "body", "other"
			continue
		}
		if inMargin && line.page > 0 && line.size < a.bodySize {
			line.role, line.section = "body", "other"
		}
	}

	// The name: the largest text near the top of page one.
	var best *layoutLine
	for i, line := range a.lines {
		if line.page != 0 || line.role != "" {
			continue
		}
		page := a.doc.pages[0]
		if page.flow && i > 6 {
			break
		}
		if !page.flow && line.top > 0.25*page.height {
			continue
		}
		if best == nil || line.size > best.size+0.25 || (line.titleStyled && !best.titleStyled) {
			best = line
		}
	}
	if best != nil && (best.size >= a.bodySize*1.25 || best.titleStyled ||
		(wordCount(best.text) <= 5 && !layoutEmailRe.MatchString(best.text) && !strings.ContainsAny(best.text, "0123456789|@"))) {
		best.role, best.section = "name", "header"
		a.nameLine = best
	}
	if a.nameLine != nil {
		for _, line := range a.lines {
			if line != a.nameLine && line.page > 0 && strings.EqualFold(line.text, a.nameLine.text) {
				line.role, line.section = "name", "header"
				a.doc.runningHeader = true
			}
		}
	}

	// Headings: titles the résumé model knows, set apart by style; then any
	// other line wearing the same distinctive style.
	var signatures []headingSignature
	for _, line := range a.lines {
		if line.role != "" || !headingShaped(line.text) {
			continue
		}
		id := matchSectionTitle(line.text)
		_, exact := classifySectionHeader(strings.TrimSpace(continuedHeadingRe.ReplaceAllString(line.text, "")))
		if id != "" && (a.styled(line) || exact) {
			line.role, line.section = "heading", id
			signatures = append(signatures, signatureOf(line))
		}
	}
	distinctive := func(sig headingSignature) bool {
		return sig.size >= a.bodySize*1.12 || sig.upper || (sig.color != "" && sig.color != a.bodyColor)
	}
	// When most headings share one distinctive look, a keyword line that does
	// not wear it ("Product Development Lead" in bold body type) is not one.
	sigCount := map[headingSignature]int{}
	for _, sig := range signatures {
		sigCount[sig]++
	}
	var dominant headingSignature
	dominantN := 0
	for sig, n := range sigCount {
		if n > dominantN {
			dominant, dominantN = sig, n
		}
	}
	if dominantN >= 2 && distinctive(dominant) {
		kept := signatures[:0]
		for _, line := range a.lines {
			if line.role != "heading" {
				continue
			}
			sig := signatureOf(line)
			_, exact := classifySectionHeader(strings.TrimSpace(continuedHeadingRe.ReplaceAllString(line.text, "")))
			if sig != dominant && !exact && !(distinctive(sig) && math.Abs(sig.size-dominant.size) <= 1) {
				line.role, line.section = "", ""
				continue
			}
			kept = append(kept, sig)
		}
		signatures = kept
	}
	for _, line := range a.lines {
		if line.role != "" || !headingShaped(line.text) || wordCount(line.text) > 5 {
			continue
		}
		sig := signatureOf(line)
		for _, known := range signatures {
			if distinctive(known) && sig.font == known.font && math.Abs(sig.size-known.size) <= 0.6 &&
				sig.bold == known.bold && sig.upper == known.upper && sig.color == known.color {
				line.role, line.section = "heading", "other"
				break
			}
		}
	}
	if len(signatures) == 0 {
		for _, line := range a.lines {
			if line.role == "" && headingShaped(line.text) && wordCount(line.text) <= 5 &&
				(line.size >= a.bodySize*1.2 || (line.bold && letterCase(line.text) == "upper") || line.headingStyled) {
				line.role = "heading"
				line.section = matchSectionTitle(line.text)
				if line.section == "" {
					line.section = "other"
				}
			}
		}
	}

	// Walk in reading order: sections, the header block, bullets and entries.
	section := "header"
	var lastBullet *layoutLine
	hangX := 0.0 // where a bullet's words start, for its wrapped lines
	for _, line := range a.lines {
		switch line.role {
		case "heading":
			a.headings = append(a.headings, line)
			section = line.section
			lastBullet = nil
			continue
		case "name":
			continue
		}
		if line.role != "" {
			continue
		}
		line.section = section
		if section == "header" {
			switch {
			case layoutEmailRe.MatchString(line.text) || layoutPhoneRe.MatchString(line.text) ||
				layoutURLRe.MatchString(line.text):
				line.role = "contact"
			default:
				line.role = "headline"
			}
			continue
		}
		glyph := leadingBullet(line.text)
		switch {
		case glyph != "" || line.numbered:
			line.role = "bullet"
			if line.glyph == "" {
				line.glyph = glyph
			}
			lastBullet = line
			hangX = 0
			if line.textX > line.x+1 {
				hangX = line.textX
			}
			continue
		case lastBullet != nil && hangX > 0 && !a.doc.pages[line.page].flow && line.page == lastBullet.page &&
			!line.bold && math.Abs(line.x-hangX) <= 3 && line.baseline-lastBullet.baseline < 2.2*line.size:
			line.role = "bullet"
			line.wrapped = true
			lastBullet = line
			continue
		}
		lastBullet = nil
		switch {
		case line.dateRight:
			line.role = "entry"
		case looksLikeDateText(line.text) && !line.bold:
			line.role = "date"
		case isEntrySection(section) && (line.dateRight ||
			(line.bold && wordCount(line.text) <= 14) ||
			(wordCount(line.text) <= 16 && layoutDateRangeRe.MatchString(line.text)) ||
			(wordCount(line.text) <= 16 && hasSeparator(line.text) && !strings.HasSuffix(line.text, ".")) ||
			(wordCount(line.text) <= 16 && line.color != a.bodyColor && line.color != "") ||
			(wordCount(line.text) <= 12 && line.italic)):
			line.role = "entry"
		default:
			line.role = "body"
		}
	}
}

func isEntrySection(section string) bool {
	switch section {
	case "experience", "projects", "education", "certifications", "awards", "other":
		return true
	}
	return false
}
