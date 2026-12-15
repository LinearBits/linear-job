package ingest

import (
	"regexp"
	"strconv"
	"strings"
)

// CompRange is a disclosed pay range parsed from a posting. It is stored as
// posted in jobtrace_jobs.comp_* and, annualized, in salary_* (see
// SetJobtraceJobComp); the two always describe the same range. Source records
// provenance; it is never a model estimate. A zero CompRange (Source == "") means
// no range was disclosed — which must render as absent, never as a guess.
type CompRange struct {
	Min      int
	Max      int
	Currency string // USD | EUR | GBP | CAD | AUD | ...
	Unit     string // year | month | fortnight | week | day | hour
	Source   string // posting | extension | ""
}

// Disclosed reports whether a real range (or point figure) was found.
func (c CompRange) Disclosed() bool {
	return c.Source != "" && (c.Min > 0 || c.Max > 0)
}

var (
	// A currency marker: symbol or ISO code.
	currencySymbols = map[string]string{
		"$": "USD", "£": "GBP", "€": "EUR", "¥": "JPY", "₹": "INR", "c$": "CAD", "a$": "AUD",
	}
	currencyCodes = map[string]bool{
		"USD": true, "EUR": true, "GBP": true, "CAD": true, "AUD": true, "NZD": true,
		"JPY": true, "INR": true, "CHF": true, "SEK": true, "NOK": true, "DKK": true,
		"SGD": true, "HKD": true, "BRL": true, "MXN": true, "PLN": true, "ZAR": true,
		"AED": true,
	}
	currencyCodeRe = regexp.MustCompile(`\b[A-Za-z]{3}\b`)
	// A money token like 120000, 120,000, 120k, 85.5k, or 45.
	moneyTok = `(?:\d{1,3}(?:[,\s.]\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d+)?)\s*[kK]?`
	// Optional currency symbol that may sit right before a figure.
	curSym = `[$£€¥₹]?\s*`
	// A range: money DELIM money, where DELIM is a dash/en-dash/"to"/"and". Each
	// bound may carry its own leading currency symbol (e.g. "$120k - $150k"), the
	// second one a lettered dollar too ("US$120,000 - US$150,000"). "and" joins a
	// range only after "between": "$120,000 and 401k match" is a salary and a
	// benefit, not a $120k-$401k range. Groups: 1 between, 2 low, 3 delim, 4 high.
	rangeRe  = regexp.MustCompile(`(?i)(\bbetween\s+)?` + curSym + `(` + moneyTok + `)\s*(-|–|—|to|and)\s*(?:[a-z]{1,3}\$\s*|` + curSym + `)(` + moneyTok + `)`)
	singleRe = regexp.MustCompile(curSym + `(` + moneyTok + `)`)
	// A figure followed by a range delimiter — signals an intended range. If the
	// full range didn't parse, this means the second bound was non-numeric, so we
	// must store nothing rather than record the first bound as a point.
	danglingRe    = regexp.MustCompile(`(?i)` + curSym + `(` + moneyTok + `)\s*(?:-|–|—|\bto\b)\s*`)
	payWordRe     = regexp.MustCompile(`(?i)\b(salary|compensation|comp|pay|base\s+pay|base\s+salary|ote)\b`)
	unitHour      = regexp.MustCompile(`(?i)(?:\b(?:per\s*(?:hour|hr)|hourly|an hour)|/\s*(?:hr|hour))\b`)
	unitDay       = regexp.MustCompile(`(?i)(?:\b(?:per\s*day|daily|a day)|/\s*day)\b`)
	unitWeek      = regexp.MustCompile(`(?i)(?:\b(?:per\s*(?:week|wk)|weekly|a week)|/\s*(?:week|wk))\b`)
	unitFortnight = regexp.MustCompile(`(?i)(?:\b(?:per\s*fortnight|fortnightly|bi[\s_-]?weekly|every (?:two|2) weeks)|/\s*fortnight)\b`)
	unitMonth     = regexp.MustCompile(`(?i)(?:\b(?:per\s*(?:month|mo)|monthly|a month)|/\s*(?:mo|month))\b`)
	unitYear      = regexp.MustCompile(`(?i)(?:\b(?:per\s*(?:year|yr|annum)|annually|annual|yearly|a year|p\.?a\.?)|/\s*(?:yr|year))\b`)
	// A figure followed by a magnitude word is a funding round, valuation or
	// revenue ("$126M Series C", "$25 million", "$3.5B"), never pay.
	magnitudeSuffixRe = regexp.MustCompile(`(?i)^\s*(?:m|mm|mn|mil|million|millions|b|bn|billion|billions|t|tn|trillion)\b`)
)

// followedByMagnitude reports whether the figure ending at end is scaled by a
// magnitude word, which makes it a company metric rather than compensation.
func followedByMagnitude(text string, end int) bool {
	return magnitudeSuffixRe.MatchString(text[end:min(len(text), end+12)])
}

// parseMoney turns "120,000", "120k", "85.5k", "45" into an int, or (0,false).
func parseMoney(tok string) (int, bool) {
	t := strings.TrimSpace(strings.ToLower(tok))
	mult := 1.0
	if strings.HasSuffix(t, "k") {
		mult = 1000
		t = strings.TrimSuffix(t, "k")
	}
	t = strings.TrimSpace(t)
	// Strip thousands separators (commas / spaces). Treat a single dot followed
	// by exactly three digits as a thousands separator; otherwise it is decimal.
	t = strings.ReplaceAll(t, ",", "")
	t = strings.ReplaceAll(t, " ", "")
	if strings.Count(t, ".") > 1 ||
		(strings.Count(t, ".") == 1 && len(t)-strings.LastIndex(t, ".")-1 == 3) {
		t = strings.ReplaceAll(t, ".", "")
	}
	if t == "" {
		return 0, false
	}
	f, err := strconv.ParseFloat(t, 64)
	if err != nil {
		return 0, false
	}
	v := int(f * mult)
	if v <= 0 {
		return 0, false
	}
	return v, true
}

// detectCurrency finds the first currency marker in text.
func detectCurrency(text string) string {
	// Explicit prefixes (C$/CA$/A$/AU$/S$/NZ$) and unambiguous ISO codes first so
	// formats like "$120,000 - $150,000 CAD" don't get misread as USD from "$".
	lower := strings.ToLower(text)
	for _, prefix := range []struct {
		marker string
		code   string
	}{
		{"ca$", "CAD"},
		{"c$", "CAD"},
		{"aus$", "AUD"},
		{"au$", "AUD"},
		{"a$", "AUD"},
		{"nz$", "NZD"},
		{"hk$", "HKD"},
		// Before "s$": "US$150,000" contains "s$" and is not Singapore dollars.
		{"us$", "USD"},
		{"s$", "SGD"},
	} {
		if strings.Contains(lower, prefix.marker) {
			return prefix.code
		}
	}
	for _, w := range currencyCodeRe.FindAllString(text, -1) {
		upper := strings.ToUpper(w)
		if currencyCodes[upper] {
			return upper
		}
	}
	// Single symbols (multi-byte safe — no len() gate). Bare "$" fallback last.
	for _, sym := range []string{"£", "€", "¥", "₹", "$"} {
		if strings.Contains(text, sym) {
			return currencySymbols[sym]
		}
	}
	return ""
}

func normalizeStructuredCurrency(currency string) string {
	trimmed := strings.TrimSpace(currency)
	if alias, ok := currencySymbols[strings.ToLower(trimmed)]; ok {
		return alias
	}
	normalized := strings.ToUpper(trimmed)
	if normalized == "RMB" {
		return "CNY"
	}
	if len(normalized) != 3 {
		return ""
	}
	for i := 0; i < len(normalized); i++ {
		if normalized[i] < 'A' || normalized[i] > 'Z' {
			return ""
		}
	}
	return normalized
}

// detectUnitWord resolves the pay unit from explicit phrasing only.
func detectUnitWord(text string) string {
	switch {
	case unitHour.MatchString(text):
		return "hour"
	case unitDay.MatchString(text):
		return "day"
	case unitFortnight.MatchString(text):
		return "fortnight"
	case unitWeek.MatchString(text):
		return "week"
	case unitMonth.MatchString(text):
		return "month"
	case unitYear.MatchString(text):
		return "year"
	}
	return ""
}

// detectUnit resolves the pay unit from explicit phrasing, else infers from the
// magnitude of the max value (conservative: only obvious cases).
func detectUnit(text string, maxVal int) string {
	if unit := detectUnitWord(text); unit != "" {
		return unit
	}
	// Magnitude inference only for unambiguous cases.
	switch {
	case maxVal >= 10000:
		return "year"
	case maxVal <= 500:
		return "hour"
	}
	return ""
}

// matchCurrencyNear reports whether a currency marker (symbol or ISO code) sits
// inside or immediately adjacent to a matched figure, within the same sentence —
// so "120,000 - 150,000 USD" keeps magnitude inference while a currency in a
// neighboring sentence can never vouch for an unrelated count.
func matchCurrencyNear(text string, start, end int) bool {
	before := text[max(0, start-12):start]
	if cut := strings.LastIndexAny(before, ".;!?\n\r"); cut >= 0 {
		before = before[cut+1:]
	}
	after := text[end:min(len(text), end+12)]
	if cut := strings.IndexAny(after, ".;!?\n\r"); cut >= 0 {
		after = after[:cut]
	}
	return detectCurrency(before+text[start:end]+after) != ""
}

// detectCandidateUnit resolves the unit for a matched figure. Magnitude
// inference is allowed only when the figure carries an adjacent currency marker;
// bare numbers need explicit unit phrasing, so counts like "15-25 days of paid
// time off" are never minted into an hourly wage.
func detectCandidateUnit(hasCurrency bool, context string, maxVal int) string {
	if hasCurrency {
		return detectUnit(context, maxVal)
	}
	return detectUnitWord(context)
}

// plausible bounds by unit, to reject parsed noise (dates, counts, etc.).
func plausible(v int, unit string) bool {
	switch unit {
	case "hour":
		return v >= 5 && v <= 2000
	case "day":
		return v >= 40 && v <= 10000
	case "week":
		return v >= 200 && v <= 100000
	case "fortnight":
		return v >= 400 && v <= 200000
	case "month":
		return v >= 500 && v <= 200000
	case "year":
		return v >= 10000 && v <= 10000000
	}
	return false
}

func normalizeUnit(unit string) string {
	switch strings.ToLower(strings.TrimSpace(unit)) {
	case "hour", "hourly", "hr", "per hour", "per-hour", "per_hour", "/hour", "/hr", "per hr":
		return "hour"
	case "day", "daily", "per day", "per-day", "per_day", "/day":
		return "day"
	case "week", "weekly", "per week", "per-week", "per_week", "/week", "/wk", "per wk", "wk":
		return "week"
	case "fortnight", "fortnightly", "per fortnight", "per-fortnight", "per_fortnight",
		"biweekly", "bi-weekly", "bi_weekly", "every two weeks", "every 2 weeks", "/fortnight":
		return "fortnight"
	case "month", "monthly", "per month", "per-month", "per_month", "/month", "/mo", "per mo", "mo":
		return "month"
	case "year", "yearly", "annual", "annually", "annum", "per year", "per-year",
		"per_year", "/year", "/yr", "yr", "per yr", "per annum", "p.a.", "pa":
		return "year"
	default:
		return ""
	}
}

func localCompContext(text string, start, end int) (string, string) {
	beforeStart := max(0, start-96)
	before := text[beforeStart:start]
	if cut := strings.LastIndexAny(before, ".;!?\n\r"); cut >= 0 {
		before = before[cut+1:]
	}
	afterEnd := min(len(text), end+72)
	after := text[end:afterEnd]
	if cut := strings.IndexAny(after, ".;!?\n\r"); cut >= 0 {
		after = after[:cut]
	}
	return before, after
}

func compCandidateContext(text string, start, end int) (string, int) {
	before, after := localCompContext(text, start, end)
	match := text[start:end]
	context := before + match + after
	score := 0
	if detectCurrency(match) != "" {
		score += 6
	}
	if payWordRe.MatchString(before) {
		score += 4
	}
	if payWordRe.MatchString(after) {
		score += 4
	}
	if detectCurrency(match) == "" && detectCurrency(context) != "" {
		score += 2
	}
	if unitHour.MatchString(context) || unitDay.MatchString(context) ||
		unitWeek.MatchString(context) || unitFortnight.MatchString(context) ||
		unitMonth.MatchString(context) || unitYear.MatchString(context) {
		score += 2
	}
	return context, score
}

// compRangeMatches is rangeRe's matches minus an "and" pair with no "between"
// before it. The scan resumes at that "and", so its second figure can still
// open a range of its own ("401k and $120,000 - $150,000").
func compRangeMatches(text string) [][]int {
	var out [][]int
	for pos := 0; pos < len(text); {
		m := rangeRe.FindStringSubmatchIndex(text[pos:])
		if m == nil {
			break
		}
		for i := range m {
			if m[i] >= 0 {
				m[i] += pos
			}
		}
		if m[2] < 0 && strings.EqualFold(text[m[6]:m[7]], "and") {
			pos = m[6]
			continue
		}
		out = append(out, m)
		pos = m[1]
	}
	return out
}

// ParseCompRange extracts a disclosed pay range from free text. It is deliberately
// conservative: when a range delimiter is present but only one side parses, it
// stores NOTHING — a partial range is never recorded as a point value. A lone
// figure with no range delimiter is a legitimate point disclosure (min == max).
// source is stamped by the caller ("posting" or "extension").
func ParseCompRange(text, source string) (CompRange, bool) {
	if strings.TrimSpace(text) == "" {
		return CompRange{}, false
	}
	if detectCurrency(text) == "" && !payWordRe.MatchString(text) {
		return CompRange{}, false
	}

	best := CompRange{}
	bestScore := 0
	rangeSpans := make([][2]int, 0)
	for _, m := range compRangeMatches(text) {
		rangeSpans = append(rangeSpans, [2]int{m[0], m[1]})
		if followedByMagnitude(text, m[5]) || followedByMagnitude(text, m[9]) {
			continue
		}
		context, score := compCandidateContext(text, m[0], m[1])
		if score < 4 || score <= bestScore {
			continue
		}
		loTok, hiTok := text[m[4]:m[5]], text[m[8]:m[9]]
		lo, okLo := parseMoney(loTok)
		hi, okHi := parseMoney(hiTok)
		if !okLo || !okHi {
			continue
		}
		// "$120-150k": the k written once scales both ends. Not "$800 - 1.2k",
		// whose low end is already whole.
		if lo < 1000 && lo*1000 <= hi && strings.HasSuffix(strings.ToLower(strings.TrimSpace(hiTok)), "k") &&
			!strings.HasSuffix(strings.ToLower(strings.TrimSpace(loTok)), "k") {
			lo *= 1000
		}
		if lo > hi {
			lo, hi = hi, lo
		}
		unit := detectCandidateUnit(matchCurrencyNear(text, m[0], m[1]), context, hi)
		if unit == "" || !plausible(lo, unit) || !plausible(hi, unit) {
			continue
		}
		best = CompRange{
			Min:      lo,
			Max:      hi,
			Currency: detectCurrency(context),
			Unit:     unit,
			Source:   source,
		}
		bestScore = score
	}
	if best.Disclosed() {
		return best, true
	}

	for _, m := range danglingRe.FindAllStringSubmatchIndex(text, -1) {
		if followedByMagnitude(text, m[3]) {
			continue
		}
		_, score := compCandidateContext(text, m[0], m[1])
		if score >= 4 {
			return CompRange{}, false
		}
	}

	for _, m := range singleRe.FindAllStringSubmatchIndex(text, -1) {
		overlapsRange := false
		for _, span := range rangeSpans {
			if m[0] < span[1] && m[1] > span[0] {
				overlapsRange = true
				break
			}
		}
		if overlapsRange || followedByMagnitude(text, m[3]) {
			continue
		}
		context, score := compCandidateContext(text, m[0], m[1])
		if score < 4 || score <= bestScore {
			continue
		}
		v, ok := parseMoney(text[m[2]:m[3]])
		if !ok {
			continue
		}
		unit := detectCandidateUnit(matchCurrencyNear(text, m[0], m[1]), context, v)
		if unit == "" || !plausible(v, unit) {
			continue
		}
		best = CompRange{
			Min:      v,
			Max:      v,
			Currency: detectCurrency(context),
			Unit:     unit,
			Source:   source,
		}
		bestScore = score
	}
	return best, best.Disclosed()
}

func structuredCompRange(minValue, maxValue int, currency, unit, source string) (CompRange, bool) {
	if minValue < 0 || maxValue < 0 {
		return CompRange{}, false
	}
	if minValue <= 0 && maxValue <= 0 {
		return CompRange{}, false
	}
	if minValue > 0 && maxValue > 0 && minValue > maxValue {
		minValue, maxValue = maxValue, minValue
	}
	maxForUnit := maxValue
	if maxForUnit <= 0 {
		maxForUnit = minValue
	}
	rawUnit := strings.TrimSpace(unit)
	unit = normalizeUnit(rawUnit)
	if rawUnit != "" && unit == "" {
		return CompRange{}, false
	}
	if unit == "" {
		unit = detectUnit("", maxForUnit)
	}
	if unit == "" ||
		(minValue > 0 && !plausible(minValue, unit)) ||
		(maxValue > 0 && !plausible(maxValue, unit)) {
		return CompRange{}, false
	}
	rawCurrency := strings.TrimSpace(currency)
	currency = normalizeStructuredCurrency(rawCurrency)
	if rawCurrency != "" && currency == "" {
		return CompRange{}, false
	}
	return CompRange{
		Min:      max(0, minValue),
		Max:      max(0, maxValue),
		Currency: currency,
		Unit:     unit,
		Source:   source,
	}, true
}

func compRangeForRawJob(job RawJob) (CompRange, bool) {
	if comp, ok := structuredCompRange(
		job.SalaryMin,
		job.SalaryMax,
		job.SalaryCurrency,
		job.SalaryUnit,
		"posting",
	); ok {
		return sanitizeAnnualPay(comp)
	}
	comp, ok := ParseCompRange(job.Description, "posting")
	if !ok {
		return comp, false
	}
	return sanitizeAnnualPay(comp)
}

// usdPerUnit approximates what one unit of a currency is worth in US dollars.
// It only has to separate a real salary from a mislabeled or garbled one, so
// rough rates are enough; the board's salary sort uses the same table.
var usdPerUnit = map[string]float64{
	"": 1, "USD": 1, "EUR": 1.08, "GBP": 1.27, "CAD": 0.73, "AUD": 0.66, "NZD": 0.6,
	"CHF": 1.13, "SEK": 0.095, "NOK": 0.093, "DKK": 0.145, "PLN": 0.25, "CZK": 0.043,
	"HUF": 0.0027, "RON": 0.22, "INR": 0.012, "JPY": 0.0067, "CNY": 0.14, "HKD": 0.128,
	"SGD": 0.74, "KRW": 0.00073, "TWD": 0.031, "BRL": 0.18, "MXN": 0.055, "ARS": 0.0011,
	"COP": 0.00025, "CLP": 0.0011, "ILS": 0.27, "AED": 0.27, "SAR": 0.27, "ZAR": 0.055,
	"NGN": 0.00065, "PHP": 0.018, "IDR": 0.000063, "MYR": 0.21, "THB": 0.028,
	"VND": 0.00004, "TRY": 0.03, "UAH": 0.024,
}

const (
	// maxAnnualPayUSD is above any real base salary on a job board; an
	// annualized figure beyond it is a unit or parsing mistake.
	maxAnnualPayUSD = 1_500_000
	// minAnnualPayUSD is the least a figure must be worth to read as a yearly
	// salary when the source's unit is plainly wrong.
	minAnnualPayUSD = 20_000
)

var unitsPerYear = map[string]int{"hour": 2080, "day": 260, "week": 52, "fortnight": 26, "month": 12, "year": 1}

// sanitizeAnnualPay checks the range once annualized. "100,000 per week" is
// an annual salary with the wrong unit (stored as $5.2M a year before this),
// so it is read as yearly; a figure that is impossible either way is dropped.
func sanitizeAnnualPay(c CompRange) (CompRange, bool) {
	rate, known := usdPerUnit[strings.ToUpper(strings.TrimSpace(c.Currency))]
	perYear := unitsPerYear[c.Unit]
	top := max(c.Max, c.Min)
	if !known || perYear == 0 || top <= 0 {
		return c, c.Disclosed()
	}
	if float64(top)*float64(perYear)*rate <= maxAnnualPayUSD {
		return c, c.Disclosed()
	}
	if asYear := float64(top) * rate; c.Unit != "year" && asYear >= minAnnualPayUSD && asYear <= maxAnnualPayUSD {
		c.Unit = "year"
		return c, c.Disclosed()
	}
	return CompRange{}, false
}

// postingCompExplicitlyAbsent distinguishes a current posting that removed its
// disclosed range from an incomplete/ambiguous payload. Invalid structured pay,
// an empty description, or salary-like numbers we could not safely parse preserve
// the previous posting-owned value for a later healthy poll.
func postingCompExplicitlyAbsent(job RawJob) bool {
	if job.SalaryMin != 0 || job.SalaryMax != 0 {
		return false
	}
	text := strings.TrimSpace(job.Description)
	if text == "" {
		return false
	}
	if _, ok := ParseCompRange(text, "posting"); ok {
		return false
	}
	for _, match := range rangeRe.FindAllStringSubmatchIndex(text, -1) {
		if followedByMagnitude(text, match[5]) || followedByMagnitude(text, match[9]) {
			continue
		}
		if _, score := compCandidateContext(text, match[0], match[1]); score >= 4 {
			return false
		}
	}
	for _, match := range danglingRe.FindAllStringSubmatchIndex(text, -1) {
		if followedByMagnitude(text, match[3]) {
			continue
		}
		if _, score := compCandidateContext(text, match[0], match[1]); score >= 4 {
			return false
		}
	}
	for _, match := range singleRe.FindAllStringSubmatchIndex(text, -1) {
		if followedByMagnitude(text, match[3]) {
			continue
		}
		if _, score := compCandidateContext(text, match[0], match[1]); score >= 4 {
			return false
		}
	}
	return true
}
