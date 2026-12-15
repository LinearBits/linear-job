package resume

import (
	"regexp"
	"strings"
	"unicode"
)

func parseSkillsSection(body string) []Skill {
	body = strings.TrimSpace(body)
	if body == "" {
		return []Skill{}
	}
	var names []string
	for _, line := range strings.Split(body, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		// "Category: a, b, c" or plain "a, b, c" / "a · b · c"
		if i := strings.Index(line, ":"); i > 0 && i < 40 {
			line = strings.TrimSpace(line[i+1:])
		}
		line = strings.ReplaceAll(line, "·", ",")
		line = strings.ReplaceAll(line, "•", ",")
		line = strings.ReplaceAll(line, "|", ",")
		line = strings.ReplaceAll(line, ";", ",")
		for _, part := range strings.Split(line, ",") {
			name := strings.TrimSpace(part)
			name = strings.Trim(name, "-–—•*")
			name = strings.TrimSpace(name)
			if name == "" || len(name) > 48 {
				continue
			}
			names = append(names, name)
		}
	}
	names = uniqueNonEmpty(names)
	if len(names) > 40 {
		names = names[:40]
	}
	out := make([]Skill, 0, len(names))
	for _, name := range names {
		out = append(out, Skill{
			Name:     name,
			Category: "general",
			Tags:     []string{},
			Weight:   1,
		})
	}
	return out
}

func parseExperienceSection(body string) []Experience {
	body = strings.TrimSpace(body)
	if body == "" {
		return []Experience{}
	}
	blocks := splitBlocks(body)
	out := make([]Experience, 0, len(blocks))
	for _, block := range blocks {
		exp, ok := parseExperienceBlock(block)
		if ok {
			out = append(out, exp)
		}
		if len(out) >= 12 {
			break
		}
	}
	return out
}

func parseExperienceBlock(block string) (Experience, bool) {
	lines := nonEmptyLines(block)
	if len(lines) == 0 {
		return Experience{}, false
	}
	header := lines[0]
	role, company, location := "", "", ""
	start, end := "", ""
	if m := dateRangeRe.FindStringSubmatch(header); len(m) == 3 {
		start, end = m[1], m[2]
		header = dateRangeRe.ReplaceAllString(header, "")
		header = strings.TrimSpace(emptyBracketsRe.ReplaceAllString(header, ""))
		header = strings.TrimRight(header, " |·•-–—,")
	}
	if m := expHeaderRe.FindStringSubmatch(header); len(m) >= 3 {
		left, right := strings.TrimSpace(m[1]), strings.TrimSpace(m[2])
		// Heuristic: if left looks like a title (more words / contains Engineer etc.) treat as role.
		if looksLikeRole(left) && !looksLikeRole(right) {
			role, company = left, right
		} else if looksLikeRole(right) {
			company, role = left, right
		} else {
			role, company = left, right
		}
		if len(m) >= 4 && strings.TrimSpace(m[3]) != "" && start == "" {
			if dm := dateRangeRe.FindStringSubmatch(m[3]); len(dm) == 3 {
				start, end = dm[1], dm[2]
			}
		}
		if len(m) >= 4 && location == "" {
			if rest := strings.TrimSpace(m[3]); rest != "" && !dateRangeRe.MatchString(rest) && looksLikePlace(rest) {
				location = rest
			}
		}
	} else {
		role = header
	}
	// The line under the header that holds the dates ("Jan 2021 – Present ·
	// Berlin") is the entry's own: its dates and place, never a bullet.
	dateLine := -1
	if start == "" {
		for i, line := range lines[1:] {
			if bulletMarked(line) {
				continue // a bullet that mentions years is not the entry's dates
			}
			if m := dateRangeRe.FindStringSubmatch(line); len(m) == 3 {
				start, end = m[1], m[2]
				if rest, ok := dateLineRest(line); ok {
					dateLine = i + 1
					if location == "" {
						location = rest
					}
				}
				break
			}
		}
	}
	bullets := make([]Bullet, 0)
	markedBlock := anyBulletMarked(lines[1:])
	for i, line := range lines[1:] {
		line = strings.TrimSpace(line)
		if i+1 == dateLine || (!bulletMarked(line) && dateRangeRe.MatchString(line) && len(line) < 40) {
			continue
		}
		bullets = appendBulletLine(bullets, line, markedBlock)
	}
	if len(bullets) > 12 {
		bullets = bullets[:12]
	}
	if role == "" && company == "" {
		return Experience{}, false
	}
	return Experience{
		Company:  company,
		Role:     role,
		Location: location,
		Start:    start,
		End:      end,
		Bullets:  bullets,
	}, true
}

// dateLineRest reports whether line is only a date range, optionally with a
// place beside it, and returns that place ("" when there is none).
func dateLineRest(line string) (string, bool) {
	// "• Led the migration 2019 – 2021" is a bullet that mentions dates.
	if bulletMarked(line) {
		return "", false
	}
	rest := dateRangeRe.ReplaceAllString(line, "")
	rest = strings.TrimSpace(emptyBracketsRe.ReplaceAllString(rest, ""))
	rest = strings.Trim(rest, " |·•-–—,()")
	if rest == "" {
		return "", true
	}
	if looksLikePlace(rest) {
		return rest, true
	}
	// "Jan 2021 – Present · Full-time · 3 yrs 2 mos · Berlin": how long and
	// how the job was held sit beside the dates too; only a place is kept.
	place := ""
	for _, part := range strings.FieldsFunc(rest, func(r rune) bool { return strings.ContainsRune("·•|", r) }) {
		part = strings.Trim(strings.TrimSpace(part), " -–—,()")
		switch {
		case part == "" || isEmploymentWord(part) || durationRe.MatchString(part):
		case place == "" && looksLikePlace(part):
			place = part
		default:
			return "", false
		}
	}
	return place, true
}

// durationRe is how long a job lasted, as LinkedIn prints it: "2 yrs",
// "3 yrs 2 mos", "1 year", "8 months", "less than a year".
var durationRe = regexp.MustCompile(`(?i)^(?:\d+\+?\s*(?:yrs?|years?|mos?|months?)(?:\s+\d+\s*(?:mos?|months?))?|less than (?:a|one) (?:year|month))$`)

func isEmploymentWord(s string) bool {
	_, ok := employmentWords[strings.ToLower(strings.TrimSpace(s))]
	return ok
}

// bulletMarkers are the glyphs a résumé line opens a bullet with.
const bulletMarkers = "•-*–—·▪◦●‣"

func bulletMarked(line string) bool {
	trimmed := strings.TrimSpace(line)
	return trimmed != "" && strings.ContainsRune(bulletMarkers, []rune(trimmed)[0])
}

func anyBulletMarked(lines []string) bool {
	for _, line := range lines {
		if bulletMarked(line) {
			return true
		}
	}
	return false
}

// appendBulletLine adds one source line to bullets. Extracted PDF text keeps
// the page's visual wrapping, so one bullet can arrive as several lines. A
// line is folded into the previous bullet when that bullet has no closing
// sentence punctuation and the line carries no marker of its own and either
// starts lower-case or sits in a block whose bullets are marked (where an
// unmarked line can only be a wrap). Unmarked blocks keep one bullet per line
// unless the line plainly continues a sentence.
func appendBulletLine(bullets []Bullet, line string, markedBlock bool) []Bullet {
	marked := bulletMarked(line)
	text := strings.TrimSpace(strings.TrimLeft(strings.TrimSpace(line), bulletMarkers))
	if text == "" {
		return bullets
	}
	if n := len(bullets); n > 0 && !marked && !endsSentence(bullets[n-1].Text) &&
		(markedBlock || startsLowerCase(text)) {
		bullets[n-1].Text += " " + text
		return bullets
	}
	return append(bullets, Bullet{Text: text, Tags: []string{}})
}

func endsSentence(text string) bool {
	text = strings.TrimRight(strings.TrimSpace(text), ")\"'”’]")
	return text != "" && strings.ContainsAny(text[len(text)-1:], ".!?:")
}

func startsLowerCase(text string) bool {
	for _, r := range text {
		return unicode.IsLower(r)
	}
	return false
}

func looksLikeRole(s string) bool {
	lower := strings.ToLower(s)
	for _, kw := range []string{
		"engineer", "developer", "manager", "director", "lead", "architect",
		"analyst", "consultant", "designer", "scientist", "intern", "founder",
		"officer", "specialist", "principal", "staff",
	} {
		if strings.Contains(lower, kw) {
			return true
		}
	}
	return false
}

func parseProjectsSection(body string) []Project {
	body = strings.TrimSpace(body)
	if body == "" {
		return []Project{}
	}
	out := make([]Project, 0)
	for _, block := range splitBlocks(body) {
		lines := nonEmptyLines(block)
		if len(lines) == 0 {
			continue
		}
		name := strings.TrimLeft(lines[0], "•-*–—·")
		name = strings.TrimSpace(name)
		bullets := make([]Bullet, 0)
		markedBlock := anyBulletMarked(lines[1:])
		for _, line := range lines[1:] {
			bullets = appendBulletLine(bullets, line, markedBlock)
		}
		out = append(out, Project{Name: name, Tags: []string{}, Bullets: bullets})
		if len(out) >= 10 {
			break
		}
	}
	return out
}

// blankLineBlocks splits body at its blank lines.
func blankLineBlocks(body string) []string {
	parts := strings.Split(body, "\n\n")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		p = strings.TrimSpace(p)
		if p != "" {
			out = append(out, p)
		}
	}
	return out
}

func splitBlocks(body string) []string {
	// Blank-line separated blocks; if none, treat each non-bullet run as one block
	// when lines look like headers.
	if out := blankLineBlocks(body); len(out) > 1 {
		return out
	}
	// Single dense block: split on lines that look like new role headers.
	lines := nonEmptyLines(body)
	if len(lines) == 0 {
		return nil
	}
	var blocks []string
	var cur []string
	flush := func() {
		if len(cur) > 0 {
			blocks = append(blocks, strings.Join(cur, "\n"))
			cur = nil
		}
	}
	// Dates printed above each entry's header: a date line opens the entry.
	_, datesFirst := dateLineRest(lines[0])
	datesFirst = datesFirst && dateRangeRe.MatchString(lines[0])
	for i, line := range lines {
		if i > 0 && looksLikeExperienceHeader(line) && !datesForHeader(cur, line) &&
			(datesFirst || !datesForOpenEntry(cur, line)) {
			// Headers come first here, so a bare date line under an entry
			// that has its dates is the next entry's, and the plain line
			// right above it ("Analyst, Deloitte") is that entry's header.
			var header []string
			if n := len(cur); !datesFirst && n > 1 && dateOnlyLine(line) && headerLike(cur[n-1]) && blockHasDates(cur[:n-1]) {
				header, cur = []string{cur[n-1]}, cur[:n-1]
			}
			flush()
			cur = header
		}
		cur = append(cur, line)
	}
	flush()
	return blocks
}

func dateOnlyLine(line string) bool {
	if !dateRangeRe.MatchString(line) {
		return false
	}
	_, ok := dateLineRest(line)
	return ok
}

func blockHasDates(lines []string) bool {
	for _, line := range lines {
		if dateRangeRe.MatchString(line) {
			return true
		}
	}
	return false
}

// headerLike is a short plain line that could head an entry: no bullet, no
// dates, no closing sentence punctuation.
func headerLike(line string) bool {
	line = strings.TrimSpace(line)
	return line != "" && len([]rune(line)) <= 80 && !bulletMarked(line) && !dateRangeRe.MatchString(line) &&
		!endsSentence(line) && !startsLowerCase(line)
}

// datesForOpenEntry reports whether line is only the dates of the entry still
// open: one or two header lines ("Software Engineer, Google"; "Stanford
// University" over "B.S. Computer Science"), no bullets and no dates yet.
func datesForOpenEntry(cur []string, line string) bool {
	return len(cur) > 0 && len(cur) <= 2 && !anyBulletMarked(cur) && !blockHasDates(cur) && dateOnlyLine(line)
}

// datesForHeader reports whether line is the date line of a block that so far
// holds only its header ("Staff Engineer — Acme" then "Jan 2021 – Present ·
// Berlin"): the two are one entry, not two.
func datesForHeader(cur []string, line string) bool {
	if len(cur) != 1 || dateRangeRe.MatchString(cur[0]) || !expHeaderRe.MatchString(cur[0]) {
		return false
	}
	_, ok := dateLineRest(line)
	return ok
}

func looksLikeExperienceHeader(line string) bool {
	line = strings.TrimSpace(line)
	if strings.HasPrefix(line, "•") || strings.HasPrefix(line, "-") || strings.HasPrefix(line, "*") {
		return false
	}
	if dateRangeRe.MatchString(line) {
		return true
	}
	return expHeaderRe.MatchString(line) && !strings.HasPrefix(strings.ToLower(line), "responsib")
}
