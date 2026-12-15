package resume

import (
	"fmt"
	"math"
	"regexp"
	"sort"
	"strings"
)

// ── output ──────────────────────────────────────────────────────────────────

func (a *layoutAnalysis) output(style SourceStyle) *SourceLayout {
	layout := &SourceLayout{
		Format: a.doc.format, PageCount: a.doc.pageCount, Style: style,
		TemplateID: originalTemplateID, Truncated: a.doc.truncated,
		Fonts: []SourceFontUse{}, Colors: []SourceColorUse{}, Sections: []SourceSection{}, Notes: []string{},
	}
	if layout.PageCount < len(a.doc.pages) {
		layout.PageCount = len(a.doc.pages)
	}
	type fontAgg struct {
		family string
		chars  int
		roles  map[string]bool
		sizes  map[float64]bool
	}
	type colorAgg struct {
		chars int
		roles map[string]bool
	}
	fonts, colors := map[string]*fontAgg{}, map[string]*colorAgg{}
	total := 0
	emitted := 0
	// Index of each line within its page, for SourceSection.Line.
	lineIndex := map[*layoutLine]int{}
	for _, page := range a.doc.pages {
		out := SourceLayoutPage{Width: round1(page.width), Height: round1(page.height), Flow: page.flow, Lines: []SourceLine{}, Rules: page.rules}
		for _, line := range page.lines {
			if line.text == "" {
				continue
			}
			for _, run := range line.runs {
				n := len([]rune(strings.TrimSpace(run.text)))
				if n == 0 {
					continue
				}
				total += n
				f := fonts[run.font]
				if f == nil {
					f = &fontAgg{family: run.family, roles: map[string]bool{}, sizes: map[float64]bool{}}
					fonts[run.font] = f
				}
				f.chars += n
				f.roles[line.role] = true
				f.sizes[math.Round(run.size*2)/2] = true
				hex := run.color
				if nearBlack(hex) {
					hex = "#000000"
				}
				c := colors[hex]
				if c == nil {
					c = &colorAgg{roles: map[string]bool{}}
					colors[hex] = c
				}
				c.chars += n
				c.roles[line.role] = true
			}
			if emitted >= maxSourceLayoutLines {
				layout.Truncated = true
				continue
			}
			emitted++
			lineIndex[line] = len(out.Lines)
			sl := SourceLine{
				Text: line.text, Size: round1(line.size), Font: line.font, Family: line.family,
				Bold: line.bold, Italic: line.italic, Color: nonBlack(line.color), Align: line.align,
				Role: line.role, Section: line.section,
			}
			if !page.flow {
				sl.X, sl.Y, sl.W = round1(line.x), round1(line.top), round1(line.w)
			}
			if sl.Role == "" {
				sl.Role = "body"
			}
			out.Lines = append(out.Lines, sl)
		}
		layout.Pages = append(layout.Pages, out)
	}
	for name, f := range fonts {
		use := SourceFontUse{Name: name, Family: f.family, Share: share(f.chars, total), Roles: sortedKeys(f.roles)}
		for size := range f.sizes {
			use.Sizes = append(use.Sizes, size)
		}
		sort.Sort(sort.Reverse(sort.Float64Slice(use.Sizes)))
		if len(use.Sizes) > 6 {
			use.Sizes = use.Sizes[:6]
		}
		layout.Fonts = append(layout.Fonts, use)
	}
	sort.SliceStable(layout.Fonts, func(i, j int) bool {
		if layout.Fonts[i].Share != layout.Fonts[j].Share {
			return layout.Fonts[i].Share > layout.Fonts[j].Share
		}
		return layout.Fonts[i].Name < layout.Fonts[j].Name
	})
	if len(layout.Fonts) > maxSourceFontUses {
		layout.Fonts = layout.Fonts[:maxSourceFontUses]
	}
	for hex, c := range colors {
		layout.Colors = append(layout.Colors, SourceColorUse{Hex: hex, Share: share(c.chars, total), Roles: sortedKeys(c.roles)})
	}
	sort.SliceStable(layout.Colors, func(i, j int) bool {
		if layout.Colors[i].Share != layout.Colors[j].Share {
			return layout.Colors[i].Share > layout.Colors[j].Share
		}
		return layout.Colors[i].Hex < layout.Colors[j].Hex
	})
	if len(layout.Colors) > maxSourceColorUses {
		layout.Colors = layout.Colors[:maxSourceColorUses]
	}

	// Sections, each with the lines it holds up to the next heading.
	order := map[*layoutLine]int{}
	for i, line := range a.lines {
		order[line] = i
	}
	for i, heading := range a.headings {
		idx, ok := lineIndex[heading]
		if !ok {
			continue
		}
		next := len(a.lines)
		if i+1 < len(a.headings) {
			next = order[a.headings[i+1]]
		}
		count := 0
		for _, line := range a.lines[order[heading]+1 : next] {
			if line.section != "other" || heading.section == "other" {
				count++
			}
		}
		layout.Sections = append(layout.Sections, SourceSection{
			Title: heading.text, ID: heading.section, Page: heading.page + 1, Line: idx, Lines: count,
		})
	}

	presentation := presentationFromSourceStyle(&layout.Style)
	if len(a.headings) > 0 {
		presentation.SectionSpacing = a.sectionSpacing()
	}
	titles := map[string]string{}
	var sectionOrder []string
	for _, heading := range a.headings {
		id := heading.section
		if _, known := defaultSectionTitles[id]; !known {
			continue
		}
		title := strings.TrimSpace(continuedHeadingRe.ReplaceAllString(heading.text, ""))
		title = strings.TrimRight(title, ": ")
		if _, set := titles[id]; !set && title != "" && !strings.EqualFold(title, defaultSectionTitles[id]) {
			titles[id] = title
		}
		sectionOrder = append(sectionOrder, id)
	}
	if len(titles) > 0 {
		presentation.SectionTitles = titles
	}
	if clean := knownSectionOrder(sectionOrder); len(clean) > 1 {
		presentation.SectionOrder = clean
	}
	presentation.SkillLayout = a.skillLayout()
	layout.Presentation = &presentation
	layout.Notes = a.notes(layout)
	return layout
}

func share(n, total int) float64 {
	if total == 0 {
		return 0
	}
	return math.Round(float64(n)/float64(total)*1000) / 1000
}

func sortedKeys(m map[string]bool) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		if k != "" {
			out = append(out, k)
		}
	}
	sort.Strings(out)
	return out
}

func (a *layoutAnalysis) sectionSpacing() string {
	var gaps []float64
	for _, heading := range a.headings {
		if a.doc.format == "docx" {
			if heading.spaceBefore > 0 {
				gaps = append(gaps, heading.spaceBefore)
			}
			continue
		}
		var prev *layoutLine
		for _, line := range a.lines {
			if line == heading {
				break
			}
			if line.page == heading.page && line.baseline < heading.baseline {
				prev = line
			}
		}
		if prev == nil {
			continue
		}
		gap := heading.top - (prev.baseline + prev.size*0.25)
		if gap >= 0 {
			gaps = append(gaps, gap)
		}
	}
	if len(gaps) == 0 {
		return "standard"
	}
	sort.Float64s(gaps)
	ratio := gaps[len(gaps)/2] / a.bodySize
	switch {
	case ratio < 0.7:
		return "tight"
	case ratio < 1.8:
		return "standard"
	default:
		return "airy"
	}
}

var skillGroupLineRe = regexp.MustCompile(`^[^:]{2,40}:\s+\S`)

func (a *layoutAnalysis) skillLayout() string {
	grouped, inline, total := 0, 0, 0
	for _, line := range a.lines {
		if line.section != "skills" || (line.role != "body" && line.role != "bullet" && line.role != "entry") {
			continue
		}
		total++
		text := strings.TrimSpace(strings.TrimLeft(line.text, strings.Join(bulletGlyphs, "")+" "))
		switch {
		case skillGroupLineRe.MatchString(text):
			grouped++
		case strings.Count(text, ",") >= 2 || strings.Count(text, " | ") >= 2 || strings.Count(text, " • ") >= 2:
			inline++
		}
	}
	switch {
	case total == 0:
		return ""
	case grouped*2 >= total:
		return "grouped"
	case inline*2 >= total:
		return "inline"
	}
	return ""
}

var commonWebFonts = map[string]bool{
	"arial": true, "helvetica": true, "times new roman": true, "times": true, "georgia": true,
	"courier new": true, "courier": true, "verdana": true, "tahoma": true, "trebuchet ms": true,
}

func (a *layoutAnalysis) notes(layout *SourceLayout) []string {
	var notes []string
	s := layout.Style
	var kept []string
	seenFont := map[string]bool{}
	describe := func(font, family, role string) {
		if font == "" || seenFont[font] {
			return
		}
		seenFont[font] = true
		kept = append(kept, font+" for "+role)
	}
	if s.NameFont != "" && s.NameFont == s.HeadingFont {
		describe(s.NameFont, s.NameFamily, "your name and headings")
	} else {
		describe(s.NameFont, s.NameFamily, "your name")
		describe(s.HeadingFont, s.HeadingFamily, "headings")
	}
	describe(s.BodyFont, s.BodyFamily, "the body")
	if len(kept) > 0 {
		note := "Fonts kept: " + strings.Join(kept, ", ") + "."
		uncommon := false
		for font := range seenFont {
			if !commonWebFonts[strings.ToLower(font)] {
				uncommon = true
			}
		}
		if uncommon {
			note += " Where a device lacks one, the closest " + familyWord(s.BodyFamily) + " face stands in."
		}
		notes = append(notes, note)
	}
	switch {
	case s.HeadingRule:
		notes = append(notes, "Section headings keep the line drawn under them.")
	case s.HeadingColor != "":
		notes = append(notes, "Headings keep their colour, "+s.HeadingColor+".")
	}
	if s.NameColor != "" && s.NameColor != s.HeadingColor {
		notes = append(notes, "Your name keeps its colour, "+s.NameColor+".")
	}
	if s.DateAlign == "right" {
		notes = append(notes, "Dates stay flush right on each role's line.")
	}
	if s.Columns == 2 {
		notes = append(notes, "Your file uses two columns; it is read as one column, top to bottom, so applicant tracking systems can follow it.")
	}
	if a.doc.tables {
		notes = append(notes, "A table laid out part of your file; its cells are read in order.")
	}
	if a.doc.images > 0 {
		notes = append(notes, "Photos, icons and logos are left out: most applicant tracking systems skip them.")
	}
	if a.doc.textBoxes {
		notes = append(notes, "Text boxes are read in place with the rest of the page.")
	}
	others := 0
	for _, section := range layout.Sections {
		if section.ID == "other" {
			others++
		}
	}
	if others > 0 {
		notes = append(notes, fmt.Sprintf("%d heading%s did not match a standard section and %s marked Other; check where %s lines landed.", others, plural(others), isAre(others), itsTheir(others)))
	}
	if layout.Truncated {
		notes = append(notes, "Only the first pages are shown here; every page was read for your résumé.")
	}
	return notes
}

func familyWord(family string) string {
	switch family {
	case "serif":
		return "serif"
	case "mono":
		return "monospace"
	}
	return "sans-serif"
}

func plural(n int) string {
	if n == 1 {
		return ""
	}
	return "s"
}

func isAre(n int) string {
	if n == 1 {
		return "is"
	}
	return "are"
}

func itsTheir(n int) string {
	if n == 1 {
		return "its"
	}
	return "their"
}
