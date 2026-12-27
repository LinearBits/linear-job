package jobs

import (
	"regexp"
	"slices"
	"strings"
	"time"
)

// pickOption maps a free answer onto one of a select/radio's options; "" when
// nothing matches with confidence.
func pickOption(answer string, options []string) string {
	if len(options) == 0 {
		return answer
	}
	if picked, tied := equalOption(answer, options); picked != "" || tied {
		return picked
	}
	a := normalizeQuestion(answer)
	if a == "" {
		return ""
	}
	if picked := pickPlaceOption(answer, options); picked != "" {
		return picked
	}
	return pickOptionMatch(a, options)
}

// equalOption is the option written like the answer, else the only one with the
// same words. tied reports several of those ("<5" and "5+" for "5"), where any
// pick would be a guess.
func equalOption(answer string, options []string) (picked string, tied bool) {
	written := strings.TrimSpace(answer)
	for _, o := range options {
		if written != "" && strings.EqualFold(strings.TrimSpace(o), written) {
			return o, false
		}
	}
	key := normalizeQuestion(answer)
	for _, o := range options {
		if key == "" || normalizeQuestion(o) != key {
			continue
		}
		if picked == "" {
			picked = o
		} else if !strings.EqualFold(strings.TrimSpace(o), strings.TrimSpace(picked)) {
			return "", true
		}
	}
	return picked, false
}

var choiceSeparators = []*regexp.Regexp{
	regexp.MustCompile(`[\n;]`), regexp.MustCompile(`,`), regexp.MustCompile(`(?i)\band\b`),
}

// choiceParts splits an answer that names several options, keeping one that
// has a separator in its own name ("Research and Development") whole.
func choiceParts(answer string, options []string, separators []*regexp.Regexp) []string {
	answer = strings.TrimSpace(answer)
	if answer == "" {
		return nil
	}
	if picked, _ := equalOption(answer, options); picked != "" || len(separators) == 0 {
		return []string{answer}
	}
	var parts []string
	for _, part := range separators[0].Split(answer, -1) {
		parts = append(parts, choiceParts(part, options, separators[1:])...)
	}
	return parts
}

// pickOptions maps an answer onto a "select all that apply" question: every
// option it names, one per line. A part that names none makes the whole answer
// incomplete, so "" leaves the question to the candidate.
func pickOptions(answer string, options []string) string {
	parts := choiceParts(answer, options, choiceSeparators)
	if len(parts) < 2 {
		return pickOption(answer, options)
	}
	picked := make([]string, 0, len(parts))
	for _, part := range parts {
		option := pickOption(part, options)
		if option == "" {
			return ""
		}
		if !slices.Contains(picked, option) {
			picked = append(picked, option)
		}
	}
	return strings.Join(picked, "\n")
}

// takesSeveral: a group of checkboxes, unless it is a yes/no question. Older
// extensions mark one only by its type.
func takesSeveral(q aiQuestion) bool {
	yesNo := len(q.Options) <= 2 && slices.ContainsFunc(q.Options, func(o string) bool { return normalizeQuestion(o) == "yes" })
	return (q.Multiple || q.Type == "checkbox") && len(q.Options) > 1 && !yesNo
}

var (
	dateFieldLayouts = []string{
		time.DateOnly, "2006/1/2", "January 2, 2006", "January 2 2006", "Jan 2, 2006", "Jan 2 2006", "2 January 2006", "2 Jan 2006",
	}
	numericDateRe = regexp.MustCompile(`^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$`)
	numberRe      = regexp.MustCompile(`\d[\d,.]*`)
	plainNumberRe = regexp.MustCompile(`^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$`)
	// ambiguousNumberRe is 120.000: a decimal or a thousands separator.
	ambiguousNumberRe = regexp.MustCompile(`^\d{2,3}\.\d{3}$`)
	numberUnitRe      = regexp.MustCompile(`(?i)^\s*[km]\b`)
)

// dateFieldAnswer writes a date as yyyy-mm-dd, the only text a browser date
// field keeps, or "" when the answer is not one certain date (03/04/2027).
func dateFieldAnswer(answer string) string {
	answer = strings.TrimSpace(answer)
	for _, layout := range dateFieldLayouts {
		if d, err := time.Parse(layout, answer); err == nil {
			return d.Format(time.DateOnly)
		}
	}
	match := numericDateRe.FindStringSubmatch(answer)
	if match == nil {
		return ""
	}
	monthFirst, monthErr := time.Parse("1/2/2006", match[1]+"/"+match[2]+"/"+match[3])
	dayFirst, dayErr := time.Parse("2/1/2006", match[1]+"/"+match[2]+"/"+match[3])
	switch {
	case monthErr == nil && (dayErr != nil || dayFirst.Equal(monthFirst)):
		return monthFirst.Format(time.DateOnly)
	case dayErr == nil && monthErr != nil:
		return dayFirst.Format(time.DateOnly)
	}
	return ""
}

// numberFieldAnswer keeps the digits of an answer that states one number
// ("120,000 USD", "8 years"), or "" for a range, "120k" or no number.
func numberFieldAnswer(answer string) string {
	found := numberRe.FindAllStringIndex(answer, -1)
	if len(found) != 1 {
		return ""
	}
	before, number, after := answer[:found[0][0]], strings.TrimRight(answer[found[0][0]:found[0][1]], ".,"), answer[found[0][1]:]
	if strings.HasSuffix(before, "-") || numberUnitRe.MatchString(after) ||
		!plainNumberRe.MatchString(number) || ambiguousNumberRe.MatchString(number) {
		return ""
	}
	return strings.ReplaceAll(number, ",", "")
}

// fieldAnswer is the answer as the form field takes it, or "" when the field
// would drop it.
func fieldAnswer(q aiQuestion, answer string) string {
	switch {
	case len(q.Options) > 0 && takesSeveral(q):
		return pickOptions(answer, q.Options)
	case len(q.Options) > 0:
		return pickOption(answer, q.Options)
	case q.Type == "date":
		return dateFieldAnswer(answer)
	case q.Type == "number":
		return numberFieldAnswer(answer)
	}
	return answer
}
