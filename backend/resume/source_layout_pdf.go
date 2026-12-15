package resume

import (
	"fmt"
	"math"
	"sort"
	"strings"

	learnresume "github.com/LinearBits/linear-bits/shared/resumekit"
)

// ── PDF → layoutDoc ─────────────────────────────────────────────────────────

func rgbHex(c [3]uint8) string {
	return fmt.Sprintf("#%02x%02x%02x", c[0], c[1], c[2])
}

func readPDFLayoutDoc(data []byte) (*layoutDoc, error) {
	layout, err := learnresume.ExtractPDFLayout(data)
	if err != nil {
		return nil, err
	}
	doc := &layoutDoc{format: "pdf", pageCount: layout.PageCount, truncated: layout.Truncated}
	for i, page := range layout.Pages {
		runs := make([]layoutRun, 0, len(page.Runs))
		baselines := make([]float64, 0, len(page.Runs))
		for _, run := range page.Runs {
			font := cleanFontName(run.Font)
			if font == "" {
				font = "Helvetica"
			}
			runs = append(runs, layoutRun{
				text: run.Text, x: run.X, endX: run.EndX, size: run.Size,
				font: font, family: fontFamilyClass(font, run.Serif, run.Mono),
				bold: run.Bold, italic: run.Italic, color: rgbHex(run.Color),
			})
			baselines = append(baselines, run.Baseline)
		}
		out := &layoutPage{width: page.Width, height: page.Height, images: page.Images}
		for _, rule := range page.Rules {
			out.rules = append(out.rules, SourceRule{
				X: round1(rule.X), Y: round1(rule.Y), W: round1(rule.W),
				Thickness: round1(rule.Thickness), Color: nonBlack(rgbHex(rule.Color)),
			})
		}
		out.lines, out.columns = buildPDFLines(runs, baselines, page.Width, i)
		doc.images += page.Images
		doc.pages = append(doc.pages, out)
	}
	return doc, nil
}

func round1(v float64) float64 { return math.Round(v*10) / 10 }

type pdfSegment struct {
	runs     []layoutRun
	baseline float64
	x, end   float64
}

// buildPDFLines groups a page's runs into lines: runs on one baseline form a
// row, a wide gap splits a row into segments, and a row whose last segment is
// a date set flush right stays one line. Two columns (a gutter many segments
// start at, which few lines cross) read column by column.
func buildPDFLines(runs []layoutRun, baselines []float64, pageWidth float64, page int) ([]*layoutLine, int) {
	type indexed struct {
		run      layoutRun
		baseline float64
	}
	items := make([]indexed, len(runs))
	for i := range runs {
		items[i] = indexed{runs[i], baselines[i]}
	}
	sort.SliceStable(items, func(a, b int) bool {
		if math.Abs(items[a].baseline-items[b].baseline) > 0.01 {
			return items[a].baseline < items[b].baseline
		}
		return items[a].run.x < items[b].run.x
	})
	var rows [][]indexed
	for _, item := range items {
		if n := len(rows); n > 0 {
			row := rows[n-1]
			ref := row[0]
			tol := 0.35 * math.Max(ref.run.size, item.run.size)
			if math.Abs(item.baseline-ref.baseline) <= tol {
				rows[n-1] = append(row, item)
				continue
			}
		}
		rows = append(rows, []indexed{item})
	}
	var segments []pdfSegment
	var rowSegments [][]int
	for _, row := range rows {
		sort.SliceStable(row, func(a, b int) bool { return row[a].run.x < row[b].run.x })
		var idx []int
		var cur *pdfSegment
		for _, item := range row {
			gap := 0.0
			if cur != nil {
				gap = item.run.x - cur.end
			}
			if cur == nil || gap > math.Max(2.2*item.run.size, 16) {
				segments = append(segments, pdfSegment{baseline: item.baseline, x: item.run.x, end: item.run.endX})
				cur = &segments[len(segments)-1]
				idx = append(idx, len(segments)-1)
			}
			cur.runs = append(cur.runs, item.run)
			cur.end = math.Max(cur.end, item.run.endX)
		}
		rowSegments = append(rowSegments, idx)
	}

	gutter := detectGutter(segments, pageWidth)
	columns := 1
	if gutter > 0 {
		columns = 2
	}
	var lines []*layoutLine
	for _, idx := range rowSegments {
		if columns == 2 {
			// Keep straddling text as one line; split what sits either side.
			var left, right []pdfSegment
			for _, i := range idx {
				if segments[i].x >= gutter-3 {
					right = append(right, segments[i])
				} else {
					left = append(left, segments[i])
				}
			}
			for _, group := range [][]pdfSegment{left, right} {
				if len(group) > 0 {
					lines = append(lines, lineFromSegments(group, page))
				}
			}
			continue
		}
		group := make([]pdfSegment, 0, len(idx))
		for _, i := range idx {
			group = append(group, segments[i])
		}
		lines = append(lines, lineFromSegments(group, page))
	}
	if columns == 2 {
		firstSplit := math.Inf(1)
		for _, line := range lines {
			if line.x >= gutter-3 {
				firstSplit = math.Min(firstSplit, line.top)
			}
		}
		column := func(l *layoutLine) int {
			switch {
			case l.top < firstSplit-1 && l.x < gutter && l.x+l.w > gutter:
				return 0 // a full-width header above both columns
			case l.x >= gutter-3:
				return 2
			default:
				return 1
			}
		}
		sort.SliceStable(lines, func(a, b int) bool {
			ca, cb := column(lines[a]), column(lines[b])
			if ca != cb {
				return ca < cb
			}
			return lines[a].baseline < lines[b].baseline
		})
	}
	return lines, columns
}

func detectGutter(segments []pdfSegment, pageWidth float64) float64 {
	if len(segments) < 8 || pageWidth <= 0 {
		return 0
	}
	counts := map[int]int{}
	for _, s := range segments {
		if s.x > 0.25*pageWidth && s.x < 0.75*pageWidth {
			counts[int(math.Round(s.x/4))]++
		}
	}
	best, bestCount := 0.0, 0
	for key, count := range counts {
		c := count + counts[key-1] + counts[key+1]
		if c > bestCount {
			best, bestCount = float64(key)*4, c
		}
	}
	if bestCount < 4 || float64(bestCount) < 0.3*float64(len(segments)) {
		return 0
	}
	crossings := 0
	for _, s := range segments {
		if s.x < best-3 && s.end > best+2 {
			crossings++
		}
	}
	if float64(crossings) > 0.25*float64(len(segments)) {
		return 0
	}
	return best
}

func lineFromSegments(group []pdfSegment, page int) *layoutLine {
	line := &layoutLine{page: page}
	var runs []layoutRun
	for i, seg := range group {
		if i > 0 && len(seg.runs) > 0 {
			segText := joinRunText(seg.runs)
			if i == len(group)-1 && looksLikeDateText(segText) {
				line.dateRight = true
			}
			// A wide gap reads as a tab between the two parts.
			seg.runs[0].text = "\t" + strings.TrimLeft(seg.runs[0].text, " ")
		}
		runs = append(runs, seg.runs...)
	}
	line.runs = runs
	fillLineFromRuns(line)
	line.baseline = group[0].baseline
	line.top = line.baseline - line.size*0.8
	line.x = group[0].x
	end := group[0].end
	for _, seg := range group {
		line.x = math.Min(line.x, seg.x)
		end = math.Max(end, seg.end)
	}
	line.w = end - line.x
	line.textX = line.x
	if len(runs) > 1 && isBulletGlyphText(strings.TrimSpace(runs[0].text)) {
		line.textX = runs[1].x
	}
	return line
}

func joinRunText(runs []layoutRun) string {
	var b strings.Builder
	var lastEnd float64
	for i, run := range runs {
		text := run.text
		if i > 0 && !strings.HasPrefix(text, "\t") {
			gap := run.x - lastEnd
			prev := b.String()
			if gap > 0.15*run.size && !strings.HasSuffix(prev, " ") && !strings.HasPrefix(text, " ") {
				b.WriteByte(' ')
			}
		}
		b.WriteString(text)
		lastEnd = run.endX
	}
	return b.String()
}

// fillLineFromRuns sets a line's text and dominant (character-weighted) style.
func fillLineFromRuns(line *layoutLine) {
	text := joinRunText(line.runs)
	text = strings.ReplaceAll(text, "\t", "  ")
	line.text = strings.TrimSpace(strings.Join(strings.FieldsFunc(text, func(r rune) bool { return r == '\n' || r == '\r' }), " "))
	sizes, fonts, colors := map[float64]int{}, map[string]int{}, map[string]int{}
	families := map[string]string{}
	boldChars, italicChars, total := 0, 0, 0
	for _, run := range line.runs {
		n := len([]rune(strings.TrimSpace(run.text)))
		if n == 0 {
			continue
		}
		if isBulletGlyphText(strings.TrimSpace(run.text)) && len(line.runs) > 1 {
			continue
		}
		total += n
		sizes[math.Round(run.size*10)/10] += n
		fonts[run.font] += n
		families[run.font] = run.family
		colors[run.color] += n
		if run.bold {
			boldChars += n
		}
		if run.italic {
			italicChars += n
		}
	}
	line.chars = total
	line.size = modeFloat(sizes)
	line.font = modeString(fonts)
	line.family = families[line.font]
	line.color = modeString(colors)
	line.bold = total > 0 && boldChars*2 > total
	line.italic = total > 0 && italicChars*2 > total
	if line.size <= 0 && len(line.runs) > 0 {
		line.size = line.runs[0].size
		line.font = line.runs[0].font
		line.family = line.runs[0].family
	}
}

func modeFloat(counts map[float64]int) float64 {
	best, bestN := 0.0, -1
	for v, n := range counts {
		if n > bestN || (n == bestN && v < best) {
			best, bestN = v, n
		}
	}
	return best
}

func modeString(counts map[string]int) string {
	best, bestN := "", -1
	for v, n := range counts {
		if n > bestN || (n == bestN && v < best) {
			best, bestN = v, n
		}
	}
	return best
}
