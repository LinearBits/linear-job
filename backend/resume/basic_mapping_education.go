package resume

import (
	"regexp"
	"strings"
	"unicode"
)

func parseEducationSection(body string) []Education {
	body = strings.TrimSpace(body)
	if body == "" {
		return []Education{}
	}
	out := make([]Education, 0)
	for _, block := range splitEducationBlocks(body) {
		lines := nonEmptyLines(block)
		if len(lines) == 0 {
			continue
		}
		// A line of its own holding only the entry's dates ("2015 – 2019",
		// "May 2018") is its dates, never its degree or details.
		fields := make([]string, 0, len(lines))
		dateLine := ""
		for _, line := range lines {
			if educationDateLine(line) {
				dateLine = line
				continue
			}
			fields = append(fields, line)
		}
		if len(fields) == 0 {
			continue
		}
		lines = fields
		edu := Education{School: lines[0]}
		if len(lines) > 1 {
			edu.Degree = lines[1]
		}
		if len(lines) > 2 {
			edu.Details = strings.Join(lines[2:], " ")
		}
		if m := dateRangeRe.FindStringSubmatch(block); len(m) == 3 {
			edu.Start, edu.End = m[1], m[2]
			edu.School = stripDates(edu.School)
			edu.Degree = stripDates(edu.Degree)
			edu.Details = stripDates(edu.Details)
		} else if m := yearOnlyRe.FindStringSubmatch(dateLine); len(m) == 2 {
			edu.End = strings.Join(strings.Fields(m[1]), " ")
		}
		// "M.Sc. Computer Science — TU München, 2016" on one line: degree, school, year.
		if len(lines) == 1 {
			edu = splitEducationLine(edu)
		}
		// A degree line printed above its school.
		if edu.Degree != "" && degreeRe.MatchString(edu.School) && schoolRe.MatchString(edu.Degree) &&
			!schoolRe.MatchString(edu.School) {
			edu.School, edu.Degree = edu.Degree, edu.School
		}
		if edu.End == "" {
			for _, field := range []*string{&edu.School, &edu.Degree} {
				if m := trailYearRe.FindStringSubmatch(*field); len(m) == 2 {
					edu.End = strings.Join(strings.Fields(m[1]), " ")
					*field = strings.TrimRight(strings.TrimSpace(trailYearRe.ReplaceAllString(*field, "")), " ,|·–—-(")
					break
				}
			}
		}
		out = append(out, edu)
		if len(out) >= 6 {
			break
		}
	}
	return out
}

// splitEducationLine reads a one-line entry. It splits into degree and school
// only when one side is plainly the school: it names a school ("University",
// "College"), or the other side is a degree that already carries its field
// ("M.Sc. Computer Science — TU München"). "Bachelor of Science - Computer
// Science", "MBA - Finance" and "B.S. Computer Science | GPA: 3.8" are one
// degree with its field or grade, so the school stays empty.
func splitEducationLine(edu Education) Education {
	line := edu.School
	m := expHeaderRe.FindStringSubmatch(line)
	if len(m) < 3 {
		if degreeRe.MatchString(line) && !schoolRe.MatchString(line) {
			edu.Degree, edu.School = line, ""
		}
		return edu
	}
	left, right := strings.TrimSpace(m[1]), strings.TrimSpace(m[2])
	extra := ""
	if len(m) >= 4 {
		extra = strings.TrimSpace(m[3])
	}
	switch {
	case schoolRe.MatchString(right) && !schoolRe.MatchString(left):
		edu.Degree, edu.School = left, joinEducationParts(right, extra)
	case schoolRe.MatchString(left) && !schoolRe.MatchString(right):
		edu.School, edu.Degree = left, joinEducationParts(right, extra)
	case degreeRe.MatchString(left) && !bareDegreeRe.MatchString(left) && looksLikeInstitution(right):
		edu.Degree, edu.School = left, joinEducationParts(right, extra)
	case degreeRe.MatchString(right) && !bareDegreeRe.MatchString(right) && looksLikeInstitution(left):
		edu.Degree, edu.School = joinEducationParts(right, extra), left
	case degreeRe.MatchString(line) && !schoolRe.MatchString(line):
		edu.Degree, edu.School = line, ""
		// "B.S. Computer Science | GPA: 3.8": the grade is a detail.
		if gradeRe.MatchString(right) && !gradeRe.MatchString(left) && extra == "" {
			edu.Degree, edu.Details = left, right
		}
	}
	return edu
}

func joinEducationParts(part, extra string) string {
	if extra == "" {
		return part
	}
	return part + ", " + extra
}

// looksLikeInstitution is the other half of a degree line when it names a
// place of study rather than a field, grade or year ("TU München", "ETH
// Zürich, 2016"), judged once a closing year is set aside.
func looksLikeInstitution(s string) bool {
	s = strings.TrimSpace(trailYearRe.ReplaceAllString(s, ""))
	if s == "" || degreeRe.MatchString(s) || gradeRe.MatchString(s) || strings.ContainsAny(s, "0123456789:%") {
		return false
	}
	return unicode.IsUpper([]rune(s)[0])
}

// yearOnlyRe is a line that is only a graduation date: "2019", "May 2018",
// "(Expected May 2025)", "Class of 2016". Group 1 is the date.
var yearOnlyRe = regexp.MustCompile(`(?i)^\(?(?:(?:expected|anticipated|graduated|graduating|class\s+of)\s+)?((?:` + monthPattern + `\s+)?(?:19|20)\d{2})\)?$`)

// educationDateLine is a line holding only an entry's dates.
func educationDateLine(line string) bool {
	line = strings.TrimSpace(line)
	if yearOnlyRe.MatchString(line) {
		return true
	}
	if !dateRangeRe.MatchString(line) {
		return false
	}
	// "MSc Informatica | 2015 – 2017" is a degree line with its dates.
	rest, ok := dateLineRest(line)
	return ok && !degreeRe.MatchString(rest)
}

// splitEducationBlocks splits the section into entries. Blank lines separate
// entries when the résumé has them. A dense section ("Stanford University /
// B.S. Computer Science / 2015 – 2019 / MIT / …") ends an entry at its date
// line, or starts one at it when the dates come first; a one-line entry
// ("M.Sc. Computer Science — TU München, 2016") is an entry of its own.
func splitEducationBlocks(body string) []string {
	if parts := blankLineBlocks(body); len(parts) > 1 {
		return parts
	}
	lines := nonEmptyLines(body)
	if len(lines) == 0 {
		return nil
	}
	datesFirst := educationDateLine(lines[0])
	var blocks []string
	var cur []string
	flush := func() {
		if len(cur) > 0 {
			blocks = append(blocks, strings.Join(cur, "\n"))
			cur = nil
		}
	}
	for _, line := range lines {
		switch {
		case educationDateLine(line) && datesFirst:
			flush()
			cur = append(cur, line)
		case educationDateLine(line):
			cur = append(cur, line)
			flush()
		case expHeaderRe.MatchString(line) && !datesFirst:
			// "B.S. Nursing — University of Texas, 2018" is a whole entry,
			// unless it is the degree line under a school line still open
			// ("University of Michigan" / "B.S. Computer Science | GPA: 3.8").
			underSchool := len(cur) == 1 && !expHeaderRe.MatchString(cur[0]) &&
				schoolRe.MatchString(cur[0]) && !schoolRe.MatchString(line)
			if !underSchool {
				flush()
			}
			cur = append(cur, line)
		default:
			cur = append(cur, line)
		}
	}
	flush()
	return blocks
}

// stripDates drops a date range and the separators around it from a field.
func stripDates(field string) string {
	field = dateRangeRe.ReplaceAllString(field, "")
	field = strings.TrimSpace(emptyBracketsRe.ReplaceAllString(field, ""))
	return strings.TrimRight(field, " |·•-–—,")
}

func parseCertificationsSection(body string) []Certification {
	body = strings.TrimSpace(body)
	if body == "" {
		return []Certification{}
	}
	out := make([]Certification, 0)
	for _, line := range nonEmptyLines(body) {
		line = strings.TrimLeft(line, "•-*–—·")
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		out = append(out, Certification{Name: line})
		if len(out) >= 20 {
			break
		}
	}
	return out
}
