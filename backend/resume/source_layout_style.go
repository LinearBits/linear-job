package resume

import (
	"math"
	"sort"
	"strings"
)

// ── style ───────────────────────────────────────────────────────────────────

type styleTally struct {
	fonts   map[string]int
	family  map[string]string
	sizes   map[float64]int
	colors  map[string]int
	bold    int
	italic  int
	chars   int
	entries int
}

func newStyleTally() *styleTally {
	return &styleTally{fonts: map[string]int{}, family: map[string]string{}, sizes: map[float64]int{}, colors: map[string]int{}}
}

func (t *styleTally) addLine(line *layoutLine) {
	for _, run := range line.runs {
		n := len([]rune(strings.TrimSpace(run.text)))
		if n == 0 || isBulletGlyphText(strings.TrimSpace(run.text)) {
			continue
		}
		t.fonts[run.font] += n
		t.family[run.font] = run.family
		t.sizes[math.Round(run.size*10)/10] += n
		t.colors[run.color] += n
		t.chars += n
		if run.bold {
			t.bold += n
		}
		if run.italic {
			t.italic += n
		}
	}
	t.entries++
}

func (t *styleTally) font() (string, string) {
	font := modeString(t.fonts)
	return font, t.family[font]
}

func (a *layoutAnalysis) style() SourceStyle {
	body, headings, meta := newStyleTally(), newStyleTally(), newStyleTally()
	var bodyLines []*layoutLine
	for _, line := range a.lines {
		switch line.role {
		case "body", "bullet":
			body.addLine(line)
			bodyLines = append(bodyLines, line)
		case "heading":
			headings.addLine(line)
		case "entry", "date":
			for _, run := range line.runs {
				if !run.bold {
					n := len([]rune(strings.TrimSpace(run.text)))
					meta.colors[run.color] += n
					meta.chars += n
					if run.italic {
						meta.italic += n
					}
				}
			}
		}
	}
	if body.chars == 0 {
		for _, line := range a.lines {
			if line.role != "heading" && line.role != "name" {
				body.addLine(line)
			}
		}
	}
	var s SourceStyle
	s.BodyFont, s.BodyFamily = body.font()
	s.BodySize = round1(modeFloat(body.sizes))
	bodyColor := modeString(body.colors)
	s.TextColor = nonBlack(bodyColor)

	if headings.entries > 0 {
		s.HeadingFont, s.HeadingFamily = headings.font()
		s.HeadingSize = round1(modeFloat(headings.sizes))
		bold := headings.bold*2 > headings.chars
		s.HeadingBold = &bold
		if c := modeString(headings.colors); c != bodyColor {
			s.HeadingColor = nonBlack(c)
		}
		cases := map[string]int{}
		rules := 0
		for _, line := range a.headings {
			cases[letterCase(continuedHeadingRe.ReplaceAllString(line.text, ""))]++
			if a.ruleNear(line) {
				rules++
			}
		}
		switch {
		case cases["upper"]*2 > len(a.headings):
			s.HeadingCase = "upper"
		case cases["title"]*2 > len(a.headings):
			s.HeadingCase = "title"
		default:
			s.HeadingCase = "asis"
		}
		s.HeadingRule = rules*2 >= len(a.headings) && rules > 0
	}
	if a.nameLine != nil {
		s.NameFont, s.NameFamily = a.nameLine.font, a.nameLine.family
		s.NameSize = round1(a.nameLine.size)
		if a.nameLine.color != bodyColor {
			s.NameColor = nonBlack(a.nameLine.color)
		}
		if letterCase(a.nameLine.text) == "upper" {
			s.NameCase = "upper"
		} else {
			s.NameCase = "asis"
		}
		s.HeaderAlign = a.nameLine.align
	}
	if c := modeString(meta.colors); meta.chars > 0 && c != bodyColor {
		s.MetaColor = nonBlack(c)
	}
	s.MetaItalic = meta.chars > 0 && meta.italic*2 > meta.chars

	dateRight, dateInline := 0, 0
	glyphs, seps := map[string]int{}, map[string]int{}
	for _, line := range a.lines {
		switch line.role {
		case "entry", "date":
			if line.dateRight || line.dateFlush {
				dateRight++
			} else if layoutDateRangeRe.MatchString(line.text) {
				dateInline++
			}
		case "bullet":
			if line.wrapped {
				continue
			}
			glyph := line.glyph
			if glyph == "" {
				glyph = leadingBullet(line.text)
			}
			if glyph != "" {
				glyphs[glyph]++
			}
		case "contact", "headline":
			for _, sep := range contactSeparators {
				if c := strings.Count(line.text, " "+sep+" "); c > 0 {
					seps[sep] += c
				}
			}
		}
	}
	switch {
	case dateRight > 0 && dateRight >= dateInline:
		s.DateAlign = "right"
	case dateInline > 0:
		s.DateAlign = "inline"
	}
	s.BulletGlyph = modeString(glyphs)
	s.ContactSeparator = modeString(seps)
	s.ContactOrder = a.contactOrder()

	if a.doc.format == "docx" {
		s.MarginInches = math.Round(a.doc.marginInches*100) / 100
		spacing := map[float64]int{}
		for _, line := range bodyLines {
			if line.lineSpacing > 0 {
				spacing[math.Round(line.lineSpacing*100)/100] += line.chars
			}
		}
		s.LineSpacing = modeFloat(spacing)
	} else {
		if a.pageWidth > 0 && a.textRight > a.textLeft {
			s.MarginInches = math.Round((a.textLeft+(a.pageWidth-a.textRight))/2/72*100) / 100
		}
		s.LineSpacing = a.pdfLineSpacing(bodyLines, s.BodySize)
	}
	s.Columns = 1
	for _, page := range a.doc.pages {
		if page.columns == 2 {
			s.Columns = 2
		}
	}
	if a.doc.format == "docx" && a.doc.tableColumns >= 2 && a.doc.maxCellParas >= docxColumnCellParas {
		s.Columns = 2
	}
	s.RunningHeader = a.doc.runningHeader
	s.PageNumbers = a.doc.pageNumbers || a.hasPageNumbers()
	if clean := sanitizeSourceStyle(&s); clean != nil {
		return *clean
	}
	return SourceStyle{}
}

func (a *layoutAnalysis) hasPageNumbers() bool {
	for _, line := range a.lines {
		if line.section == "other" && line.role == "body" && layoutPageNumberRe.MatchString(line.text) {
			return true
		}
	}
	return false
}

func (a *layoutAnalysis) pdfLineSpacing(lines []*layoutLine, bodySize float64) float64 {
	if bodySize <= 0 {
		return 0
	}
	var gaps []float64
	for i := 1; i < len(lines); i++ {
		prev, cur := lines[i-1], lines[i]
		if prev.page != cur.page || math.Abs(prev.x-cur.x) > 16 && math.Abs(prev.textX-cur.x) > 3 {
			continue
		}
		gap := cur.baseline - prev.baseline
		if gap > 0.8*bodySize && gap < 1.9*bodySize {
			gaps = append(gaps, gap)
		}
	}
	if len(gaps) == 0 {
		return 0
	}
	sort.Float64s(gaps)
	// The tightest common gap is the in-paragraph leading; paragraph breaks add to it.
	return math.Round(gaps[len(gaps)/4]/bodySize*100) / 100
}

func (a *layoutAnalysis) contactOrder() []string {
	var order []string
	seen := map[string]bool{}
	add := func(kind string) {
		if !seen[kind] {
			seen[kind] = true
			order = append(order, kind)
		}
	}
	for _, line := range a.lines {
		if line.role != "contact" {
			continue
		}
		type hit struct {
			kind string
			at   int
		}
		var hits []hit
		if loc := layoutEmailRe.FindStringIndex(line.text); loc != nil {
			hits = append(hits, hit{"email", loc[0]})
		}
		if loc := layoutPhoneRe.FindStringIndex(line.text); loc != nil {
			hits = append(hits, hit{"phone", loc[0]})
		}
		textNoEmail := layoutEmailRe.ReplaceAllStringFunc(line.text, func(s string) string { return strings.Repeat(" ", len(s)) })
		if loc := layoutURLRe.FindStringIndex(textNoEmail); loc != nil {
			hits = append(hits, hit{"links", loc[0]})
		}
		// A location is a "City, ST" part between separators.
		parts := splitContactParts(line.text)
		offset := 0
		for _, part := range parts {
			at := strings.Index(line.text[offset:], part)
			if at >= 0 {
				at += offset
				offset = at + len(part)
			}
			if strings.Contains(part, ",") && !layoutEmailRe.MatchString(part) && !layoutPhoneRe.MatchString(part) &&
				!layoutURLRe.MatchString(part) && wordCount(part) <= 5 && at >= 0 {
				hits = append(hits, hit{"location", at})
				break
			}
		}
		sort.SliceStable(hits, func(i, j int) bool { return hits[i].at < hits[j].at })
		for _, h := range hits {
			add(h.kind)
		}
	}
	return order
}

func splitContactParts(text string) []string {
	parts := []string{text}
	for _, sep := range contactSeparators {
		var next []string
		for _, part := range parts {
			next = append(next, strings.Split(part, " "+sep+" ")...)
		}
		parts = next
	}
	out := parts[:0]
	for _, part := range parts {
		if p := strings.TrimSpace(part); p != "" {
			out = append(out, p)
		}
	}
	return out
}
