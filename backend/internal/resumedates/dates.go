// Package resumedates reads résumé dates in English, Spanish, French,
// German, Portuguese, Italian, Dutch and Arabic: month names, "present"
// words and the regexp patterns built from them. The résumé parser and the
// jobs vault enrichment share it.
package resumedates

import (
	"regexp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

// monthWords are month names and abbreviations as résumés write them in
// English, Spanish, French, German, Portuguese, Italian, Dutch and Arabic
// (Egyptian/Gulf, Levantine and Maghrebi names). Matching ignores case and a
// trailing period. Dates are kept as written; MonthNumber reads them.
var monthWords = [12][]string{
	{"january", "jan", "enero", "ene", "janvier", "janv", "januar", "jänner", "jän", "janeiro", "gennaio", "gen", "januari",
		"يناير", "كانون الثاني", "جانفي"},
	{"february", "feb", "febrero", "février", "févr", "fevrier", "fevr", "februar", "fevereiro", "fev", "febbraio", "februari",
		"فبراير", "شباط", "فيفري"},
	{"march", "mar", "marzo", "mars", "märz", "maerz", "mär", "março", "marco", "maart", "mrt",
		"مارس", "آذار", "اذار"},
	{"april", "apr", "abril", "abr", "avril", "avr", "aprile", "apr",
		"أبريل", "ابريل", "إبريل", "نيسان", "أفريل", "افريل"},
	{"may", "mayo", "mai", "maio", "maggio", "mag", "mei",
		"مايو", "أيار", "ايار", "ماي"},
	{"june", "jun", "junio", "juin", "juni", "junho", "giugno", "giu",
		"يونيو", "يونيه", "حزيران", "جوان"},
	{"july", "jul", "julio", "juillet", "juil", "juli", "julho", "luglio", "lug",
		"يوليو", "يوليه", "تموز", "جويلية"},
	{"august", "aug", "agosto", "ago", "août", "aout", "augustus",
		"أغسطس", "اغسطس", "آب", "اب", "أوت", "اوت"},
	{"september", "sept", "sep", "septiembre", "setiembre", "set", "septembre", "setembro", "settembre",
		"سبتمبر", "أيلول", "ايلول"},
	{"october", "oct", "octubre", "octobre", "oktober", "okt", "outubro", "out", "ottobre", "ott",
		"أكتوبر", "اكتوبر", "تشرين الأول", "تشرين الاول"},
	{"november", "nov", "noviembre", "novembre", "novembro",
		"نوفمبر", "تشرين الثاني", "نونبر"},
	{"december", "dec", "diciembre", "dic", "décembre", "déc", "decembre", "dezember", "dez", "dezembro", "dicembre",
		"ديسمبر", "كانون الأول", "كانون الاول", "دجنبر"},
}

// presentWords end an ongoing role: "Present", "Actualidad", "Aujourd'hui",
// "Heute", "Atual", "Oggi", "Heden", "حتى الآن".
var presentWords = []string{
	"present", "current", "currently", "now", "today", "ongoing", "to date",
	"presente", "actualidad", "actual", "actualmente", "hoy", "la fecha",
	"présent", "aujourd'hui", "aujourd’hui", "à ce jour", "en cours", "actuel", "ce jour",
	"heute", "aktuell", "derzeit", "jetzt", "dato",
	"atual", "atualmente", "hoje", "o momento", "momento",
	"oggi", "in corso", "attuale", "attualmente",
	"heden", "nu", "huidig", "vandaag",
	"الآن", "الان", "حتى الآن", "حتى الان", "حاليا", "حاليًا", "حالياً", "للآن", "حتى تاريخه", "حتى اليوم",
}

// rangeConnectors join a start and an end date besides a dash.
var rangeConnectors = []string{
	"to", "until", "till", "a", "al", "hasta", "au", "à", "jusqu'à", "jusqu’à", "bis", "até", "ate",
	"fino a", "tot", "t/m", "tot en met", "إلى", "الى", "حتى", "لغاية",
}

var (
	latinMonthAlt, arabicMonthAlt     = splitAlternation(slices.Concat(monthWords[:]...))
	latinPresentAlt, arabicPresentAlt = splitAlternation(presentWords)
	connectorAlt                      = alternation(slices.Clone(rangeConnectors))

	// MonthPattern is a month in any supported language. A word that only
	// starts like one ("Marketing", "Decoder") is not a month: every use
	// requires a year after it.
	MonthPattern = `(?:(?:` + latinMonthAlt + `)\.?|(?:` + arabicMonthAlt + `))`

	// DatePattern is one end of a range: a month and year ("Mar 2021",
	// "marzo de 2021", "janv. 2021", "مارس 2021"), a numeric month
	// ("03/2021", "03.2021", "2021-03") or a year.
	DatePattern = `(?:\b(?:` + latinMonthAlt + `)\.?,?\s+(?:(?:de|del|di)\s+)?\d{4}\b|(?:` + arabicMonthAlt + `)\s+\d{4}\b|\b\d{1,2}[./]\d{4}\b|\b\d{4}(?:-(?:0[1-9]|1[0-2]))?\b)`

	// DateRangePattern is "start – end": a dash, or a word between spaces
	// ("to", "a", "bis", "até", "إلى"). Group 1 is what precedes the range
	// (line start or a non-letter), 2 the start, 3 the end, 4 what follows
	// an Arabic "present" word (a non-letter or line end). \b marks ASCII
	// word edges only, so groups 1 and 4 keep a month or "present" word from
	// being read out of a longer word: "اب" (August) in "الآداب", "الان" in
	// "الانتاج". DateRanges reads the groups.
	DateRangePattern = `(?i)(^|[^\p{L}])(` + DatePattern + `)(?:\s*[-–—]+\s*|\s+(?:` + connectorAlt + `)\s+)(` +
		DatePattern + `|(?:` + latinPresentAlt + `)\b|(?:` + arabicPresentAlt + `))([^\p{L}]|$)`

	// monthWordRe finds a month name standing as its own word.
	monthWordRe = regexp.MustCompile(`(?i)(?:^|[^\p{L}])(` + latinMonthAlt + `|` + arabicMonthAlt + `)(?:[^\p{L}]|$)`)

	monthIndex   = buildMonthIndex()
	presentIndex = buildWordIndex(presentWords)
)

// splitAlternation builds regexp alternations of words, Latin-script and
// Arabic-script apart: \b only marks ASCII word edges, so only the Latin
// branch may use it. Longer words come first, spaces match any whitespace.
func splitAlternation(words []string) (latin, arabic string) {
	var l, a []string
	seen := map[string]bool{}
	for _, w := range words {
		if w = strings.ToLower(strings.TrimSpace(w)); w == "" || seen[w] {
			continue
		}
		seen[w] = true
		if isArabicWord(w) {
			a = append(a, w)
		} else {
			l = append(l, w)
		}
	}
	return alternation(l), alternation(a)
}

func alternation(words []string) string {
	slices.SortStableFunc(words, func(x, y string) int {
		return utf8.RuneCountInString(y) - utf8.RuneCountInString(x)
	})
	parts := make([]string, len(words))
	for i, w := range words {
		parts[i] = strings.Join(strings.Fields(regexp.QuoteMeta(w)), `\s+`)
	}
	return strings.Join(parts, "|")
}

func isArabicWord(w string) bool {
	for _, r := range w {
		if unicode.Is(unicode.Arabic, r) {
			return true
		}
	}
	return false
}

func normalizeDateWord(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	s = strings.TrimSuffix(s, ".")
	return strings.Join(strings.Fields(s), " ")
}

func buildMonthIndex() map[string]int {
	out := map[string]int{}
	for i, words := range monthWords {
		for _, w := range words {
			if _, taken := out[normalizeDateWord(w)]; !taken {
				out[normalizeDateWord(w)] = i + 1
			}
		}
	}
	return out
}

func buildWordIndex(words []string) map[string]bool {
	out := map[string]bool{}
	for _, w := range words {
		out[normalizeDateWord(w)] = true
	}
	return out
}

// MonthNumber reads a month name or abbreviation in any supported language
// ("Sept.", "março", "Okt", "أيلول") as 1–12, or 0.
func MonthNumber(word string) int {
	return monthIndex[normalizeDateWord(word)]
}

// IsPresentWord reports whether an end date means the role is ongoing
// ("Present", "Actualidad", "heute", "حتى الآن").
func IsPresentWord(word string) bool {
	return presentIndex[normalizeDateWord(word)]
}

// FindMonth is the first month name in text that stands as its own word
// ("marzo de 2021", "Sept. 2019", "كانون الثاني 2019"), 1–12, or 0.
func FindMonth(text string) int {
	m := monthWordRe.FindStringSubmatch(text)
	if m == nil {
		return 0
	}
	return MonthNumber(m[1])
}

// DateRanges finds "start – end" ranges (DateRangePattern). Its matches span
// the range alone, never the character before or after it.
type DateRanges struct{ re *regexp.Regexp }

// NewDateRanges compiles DateRangePattern.
func NewDateRanges() *DateRanges {
	return &DateRanges{re: regexp.MustCompile(DateRangePattern)}
}

// span is the range of a FindStringSubmatchIndex result: from the start
// date to the end word.
func span(m []int) (int, int) {
	return m[4], m[7]
}

// MatchString reports whether s holds a range.
func (d *DateRanges) MatchString(s string) bool {
	return d.re.MatchString(s)
}

// FindStringSubmatch returns the first range, its start and its end, or nil.
func (d *DateRanges) FindStringSubmatch(s string) []string {
	m := d.re.FindStringSubmatchIndex(s)
	if m == nil {
		return nil
	}
	from, to := span(m)
	return []string{s[from:to], s[m[4]:m[5]], s[m[6]:m[7]]}
}

// FindStringIndex returns where the first range starts and ends, or nil.
func (d *DateRanges) FindStringIndex(s string) []int {
	m := d.re.FindStringSubmatchIndex(s)
	if m == nil {
		return nil
	}
	from, to := span(m)
	return []int{from, to}
}

// ReplaceAllString replaces every range with repl, verbatim.
func (d *DateRanges) ReplaceAllString(s, repl string) string {
	var b strings.Builder
	last := 0
	for _, m := range d.re.FindAllStringSubmatchIndex(s, -1) {
		from, to := span(m)
		b.WriteString(s[last:from])
		b.WriteString(repl)
		last = to
	}
	b.WriteString(s[last:])
	return b.String()
}
