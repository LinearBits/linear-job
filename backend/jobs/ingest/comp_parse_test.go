package ingest

import "testing"

func TestParseCompRangeAnnualWithCents(t *testing.T) {
	c, ok := ParseCompRange("6-10 years of experience. Targeted Pay Range: $95,200.00 - $158,800.00. Competitive benefits.", "posting")
	if !ok || c.Min != 95200 || c.Max != 158800 || c.Unit != "year" {
		t.Fatalf("annual range with cents: %+v ok=%v", c, ok)
	}
}

func TestParseCompRangeAnnual(t *testing.T) {
	c, ok := ParseCompRange("Base salary $120,000 - $150,000 per year plus equity.", "posting")
	if !ok {
		t.Fatal("expected a parsed range")
	}
	if c.Min != 120000 || c.Max != 150000 {
		t.Errorf("range = %d-%d, want 120000-150000", c.Min, c.Max)
	}
	if c.Currency != "USD" || c.Unit != "year" || c.Source != "posting" {
		t.Errorf("meta = %+v", c)
	}
}

func TestParseCompRangeK(t *testing.T) {
	c, ok := ParseCompRange("Compensation: $120k–$150k", "posting")
	if !ok || c.Min != 120000 || c.Max != 150000 {
		t.Errorf("k-suffix range wrong: %+v ok=%v", c, ok)
	}
}

func TestParseCompRangePlainSixDigitAmounts(t *testing.T) {
	c, ok := ParseCompRange("Salary: USD 120000–150000 per year", "posting")
	if !ok || c.Min != 120000 || c.Max != 150000 || c.Currency != "USD" {
		t.Errorf("plain six-digit range wrong: %+v ok=%v", c, ok)
	}
}

func TestParseCompRangeSkipsEarlierExperienceRange(t *testing.T) {
	c, ok := ParseCompRange(
		"Bring 5-10 years of experience. Salary: $120000-$150000 per year.",
		"posting",
	)
	if !ok || c.Min != 120000 || c.Max != 150000 {
		t.Errorf("salary range was shadowed by experience range: %+v ok=%v", c, ok)
	}
}

func TestParseCompRangeHourly(t *testing.T) {
	c, ok := ParseCompRange("$45 - $60 per hour", "posting")
	if !ok || c.Unit != "hour" || c.Min != 45 || c.Max != 60 {
		t.Errorf("hourly wrong: %+v ok=%v", c, ok)
	}
	if annualizedMax(c) != 60*2080 {
		t.Errorf("annualized hourly max = %d", annualizedMax(c))
	}
}

func TestParseCompRangeMonthly(t *testing.T) {
	c, ok := ParseCompRange("Salary €4,000 to €6,000 per month", "posting")
	if !ok || c.Unit != "month" || c.Currency != "EUR" {
		t.Errorf("monthly/eur wrong: %+v ok=%v", c, ok)
	}
	if annualizedMax(c) != 6000*12 {
		t.Errorf("annualized monthly = %d", annualizedMax(c))
	}
}

func TestParseCompRangeMultiCurrency(t *testing.T) {
	for _, tc := range []struct {
		text string
		cur  string
	}{
		{"£80,000 - £100,000 a year", "GBP"},
		{"Pay range: 90,000 - 110,000 USD annually", "USD"},
	} {
		c, ok := ParseCompRange(tc.text, "posting")
		if !ok || c.Currency != tc.cur {
			t.Errorf("%q -> currency %q ok=%v (want %s)", tc.text, c.Currency, ok, tc.cur)
		}
	}
}

// A partial range (one bound fails to parse) is never stored as a point value.
func TestParseCompRangePartialRejected(t *testing.T) {
	// The second "bound" is not a number — a naive parser might store 120000 as
	// both min and max. We must store nothing.
	if _, ok := ParseCompRange("Salary from $120,000 - competitive", "posting"); ok {
		t.Errorf("partial range should not be stored")
	}
}

// No pay context at all yields no comp — random numbers are not vacuumed up.
func TestParseCompRangeNoDisclosure(t *testing.T) {
	if _, ok := ParseCompRange("Founded in 2015, we have 200 employees across 3 offices.", "posting"); ok {
		t.Errorf("non-pay numbers were misread as comp")
	}
	if _, ok := ParseCompRange("", "posting"); ok {
		t.Errorf("empty text yielded comp")
	}
}

// A lone disclosed figure is a legitimate point (min == max), not a fabricated range.
func TestParseCompRangePointDisclosure(t *testing.T) {
	c, ok := ParseCompRange("Salary: $130,000 per year.", "posting")
	if !ok || c.Min != 130000 || c.Max != 130000 {
		t.Errorf("point disclosure wrong: %+v ok=%v", c, ok)
	}
}

// "total compensation"/"total comp" phrasing must not trip the dangling-range
// guard, and figures that carried a currency symbol may still magnitude-infer
// their unit.
func TestParseCompRangeTotalCompPhrasing(t *testing.T) {
	for _, tc := range []struct {
		text string
		min  int
		max  int
		unit string
	}{
		{"$150,000 total compensation", 150000, 150000, "year"},
		{"Total comp: $180,000", 180000, 180000, "year"},
		{"$120k - $150k", 120000, 150000, "year"},
		{"pay: 45-55 per hour", 45, 55, "hour"},
		{"Salary: 120,000 - 150,000 USD", 120000, 150000, "year"},
		{"USD 120,000 to 150,000 base salary", 120000, 150000, "year"},
	} {
		c, ok := ParseCompRange(tc.text, "posting")
		if !ok || c.Min != tc.min || c.Max != tc.max || c.Unit != tc.unit {
			t.Errorf("%q = %+v ok=%v, want %d-%d per %s", tc.text, c, ok, tc.min, tc.max, tc.unit)
		}
	}
}

// Currency-less figures without explicit unit phrasing are never minted into a
// wage, and a dangling delimiter after a real figure still stores nothing.
func TestParseCompRangeRejectsNonPayFigures(t *testing.T) {
	for _, text := range []string{
		"Compensation and Benefits: 15-25 days of paid time off",
		"competitive pay and 5 to 10 years of experience",
		"$150,000 to a competitive maximum",
		"Salary reviews yearly. Compensation and Benefits: 15-25 days of paid time off in USD countries",
	} {
		if c, ok := ParseCompRange(text, "posting"); ok {
			t.Errorf("%q parsed as %+v; want undisclosed", text, c)
		}
	}
}

func TestPostingCompExplicitlyAbsentIgnoresExperienceRange(t *testing.T) {
	job := RawJob{Description: "Candidates need 5-10 years of experience."}
	if !postingCompExplicitlyAbsent(job) {
		t.Fatal("an experience range without pay should count as absent")
	}
}

func TestCompRangeUndisclosedRendersAbsent(t *testing.T) {
	var c CompRange
	if c.Disclosed() {
		t.Errorf("zero CompRange must be undisclosed")
	}
	if annualizedMax(c) != 0 {
		t.Errorf("undisclosed annualized max must be 0")
	}
}

func TestCompRangeForRawJobPrefersStructuredSalary(t *testing.T) {
	c, ok := compRangeForRawJob(RawJob{
		Description:    "Salary: $200,000-$240,000 per year",
		SalaryMin:      42,
		SalaryMax:      55,
		SalaryCurrency: "usd",
		SalaryUnit:     "hourly",
	})
	if !ok || c.Min != 42 || c.Max != 55 || c.Currency != "USD" || c.Unit != "hour" {
		t.Fatalf("structured compensation not preferred: %+v ok=%v", c, ok)
	}
	if annualizedMax(c) != 114400 {
		t.Errorf("annualized structured max = %d", annualizedMax(c))
	}
}

func TestStructuredCompRangePreservesGlobalCurrencyCodes(t *testing.T) {
	for input, want := range map[string]string{
		" ngn ": "NGN",
		"pKr":   "PKR",
		"cny":   "CNY",
		"KRW":   "KRW",
		"sar":   "SAR",
		"rmb":   "CNY",
		"€":     "EUR",
	} {
		t.Run(input, func(t *testing.T) {
			comp, ok := structuredCompRange(100_000, 140_000, input, "year", "posting")
			if !ok || comp.Currency != want {
				t.Fatalf("structured currency %q = %q, ok=%v; want %q", input, comp.Currency, ok, want)
			}
		})
	}
}

func TestStructuredCompRangeNormalizesExplicitPayUnits(t *testing.T) {
	tests := []struct {
		unit       string
		minimum    int
		maximum    int
		wantUnit   string
		wantAnnual int
	}{
		{unit: "per hour", minimum: 40, maximum: 50, wantUnit: "hour", wantAnnual: 104_000},
		{unit: "per day", minimum: 400, maximum: 500, wantUnit: "day", wantAnnual: 130_000},
		{unit: "per week", minimum: 1_500, maximum: 2_000, wantUnit: "week", wantAnnual: 104_000},
		{unit: "bi-weekly", minimum: 3_000, maximum: 4_000, wantUnit: "fortnight", wantAnnual: 104_000},
		{unit: "per month", minimum: 5_000, maximum: 6_000, wantUnit: "month", wantAnnual: 72_000},
		{unit: "per annum", minimum: 120_000, maximum: 150_000, wantUnit: "year", wantAnnual: 150_000},
	}
	for _, test := range tests {
		t.Run(test.unit, func(t *testing.T) {
			comp, ok := structuredCompRange(
				test.minimum,
				test.maximum,
				"USD",
				test.unit,
				"posting",
			)
			if !ok || comp.Unit != test.wantUnit || annualizedMax(comp) != test.wantAnnual {
				t.Fatalf("structured unit %q = %+v, ok=%v", test.unit, comp, ok)
			}
		})
	}
}

func TestStructuredCompRangeRejectsMalformedCurrencyCodes(t *testing.T) {
	for _, input := range []string{"US", "US1", "US_D", "USDD", "U S", "ＵＳＤ"} {
		t.Run(input, func(t *testing.T) {
			comp, ok := structuredCompRange(100_000, 140_000, input, "year", "posting")
			if ok || comp.Disclosed() {
				t.Fatalf("malformed structured currency %q produced %+v, ok=%v", input, comp, ok)
			}
		})
	}
}

func TestStructuredCompRangeRejectsMalformedExplicitUnit(t *testing.T) {
	comp, ok := structuredCompRange(100_000, 140_000, "USD", "year-ish", "posting")
	if ok || comp.Disclosed() {
		t.Fatalf("malformed structured unit produced %+v, ok=%v", comp, ok)
	}
}

func TestStructuredCompRangeRejectsNegativeBounds(t *testing.T) {
	for _, bounds := range [][2]int{{-1, 140_000}, {100_000, -1}, {-1, -1}} {
		comp, ok := structuredCompRange(bounds[0], bounds[1], "USD", "year", "posting")
		if ok || comp.Disclosed() {
			t.Fatalf("negative structured bounds %v produced %+v, ok=%v", bounds, comp, ok)
		}
	}
}

func TestCompRangeForRawJobFallsBackWhenStructuredCurrencyIsMalformed(t *testing.T) {
	comp, ok := compRangeForRawJob(RawJob{
		Description:    "Base salary: $120,000-$150,000 per year.",
		SalaryMin:      100_000,
		SalaryMax:      140_000,
		SalaryCurrency: "US Dollars",
		SalaryUnit:     "year",
	})
	if !ok || comp.Min != 120_000 || comp.Max != 150_000 ||
		comp.Currency != "USD" || comp.Unit != "year" {
		t.Fatalf("description fallback = %+v, ok=%v", comp, ok)
	}
}

func TestParseCompRangeRecognizesBiweeklyPay(t *testing.T) {
	comp, ok := ParseCompRange("Salary: $3,000-$4,000 bi-weekly.", "posting")
	if !ok || comp.Unit != "fortnight" || annualizedMax(comp) != 104_000 {
		t.Fatalf("biweekly compensation = %+v, ok=%v", comp, ok)
	}
}

func TestCompRangeForRawJobSupportsOneSidedStructuredSalary(t *testing.T) {
	c, ok := compRangeForRawJob(RawJob{
		SalaryMin:      140000,
		SalaryCurrency: "USD",
		SalaryUnit:     "yearly",
	})
	if !ok || c.Min != 140000 || c.Max != 0 || !c.Disclosed() {
		t.Errorf("one-sided structured compensation = %+v ok=%v", c, ok)
	}
}

func TestCompRangeForRawJobFallsBackToDescription(t *testing.T) {
	c, ok := compRangeForRawJob(RawJob{
		Description:    "Base pay is €4,000 to €6,000 per month.",
		SalaryMin:      1000,
		SalaryCurrency: "EUR",
	})
	if !ok || c.Min != 4000 || c.Max != 6000 || c.Unit != "month" {
		t.Errorf("description fallback = %+v ok=%v", c, ok)
	}
	if annualizedMax(c) != 72000 {
		t.Errorf("annualized description max = %d", annualizedMax(c))
	}
}

func TestParseCompRangeIgnoresFundingFigures(t *testing.T) {
	cases := []string{
		"We recently raised a $126M Series C at a $3.5B valuation, led by Avenir Growth, bringing total funding to $404M.",
		"We have raised $25 million in Series B funding from some of the very best.",
		"We've already paid out over $11M to our engineers.",
		"We've raised $42M to support our ultimate vision.",
		"with $125M raised and a $1B valuation.",
		"raised over $100M from a16z, Benchmark, and First Round Capital.",
	}
	for _, text := range cases {
		if got, ok := ParseCompRange(text, "posting"); ok {
			t.Errorf("ParseCompRange(%q) = %+v, want no disclosure", text, got)
		}
		if !postingCompExplicitlyAbsent(RawJob{Description: text}) {
			t.Errorf("postingCompExplicitlyAbsent(%q) = false; a stale funding-as-pay value would never clear", text)
		}
	}
	got, ok := ParseCompRange("We raised $42M. Compensation: $150 per hour.", "posting")
	if !ok || got.Min != 150 || got.Unit != "hour" {
		t.Fatalf("pay beside a funding figure = %+v, %v; want $150/hour", got, ok)
	}
	got, ok = ParseCompRange("Salary: $120k - $150k per year", "posting")
	if !ok || got.Min != 120000 || got.Max != 150000 {
		t.Fatalf("k-suffixed range = %+v, %v", got, ok)
	}
}

func TestParseCompRangePointWithAndAndExplicitISOOverBareDollar(t *testing.T) {
	c, ok := ParseCompRange("Base salary is $150,000 and full benefits.", "posting")
	if !ok || c.Min != 150000 || c.Max != 150000 || c.Currency != "USD" {
		t.Fatalf("point salary before 'and' failed: %+v ok=%v", c, ok)
	}
	cad, ok := ParseCompRange("Salary range: $120,000 - $150,000 CAD per year", "posting")
	if !ok || cad.Currency != "CAD" || cad.Min != 120000 || cad.Max != 150000 {
		t.Fatalf("CAD currency shadowed by dollar sign: %+v ok=%v", cad, ok)
	}
}

func TestCompRangeForRawJobRereadsAMislabeledUnitAndDropsImpossiblePay(t *testing.T) {
	// "100,000 per week" is an annual salary with the wrong unit: as weekly it
	// annualized to $5.2M.
	c, ok := compRangeForRawJob(RawJob{SalaryMin: 80000, SalaryMax: 100000, SalaryCurrency: "USD", SalaryUnit: "week"})
	if !ok || c.Unit != "year" || c.Max != 100000 {
		t.Fatalf("mislabeled weekly = %+v ok=%v, want yearly 100000", c, ok)
	}
	// A real weekly contractor rate stays weekly.
	c, ok = compRangeForRawJob(RawJob{SalaryMin: 2500, SalaryMax: 3000, SalaryCurrency: "USD", SalaryUnit: "week"})
	if !ok || c.Unit != "week" {
		t.Fatalf("weekly rate = %+v ok=%v, want week", c, ok)
	}
	// $3.8M a year is no base salary.
	if c, ok := compRangeForRawJob(RawJob{SalaryMin: 3000000, SalaryMax: 3800000, SalaryCurrency: "USD", SalaryUnit: "year"}); ok {
		t.Fatalf("implausible yearly kept: %+v", c)
	}
	// Large nominal amounts in a weak currency are fine: INR 9.4M ≈ $113k.
	c, ok = compRangeForRawJob(RawJob{SalaryMin: 9000000, SalaryMax: 9424500, SalaryCurrency: "INR", SalaryUnit: "year"})
	if !ok || c.Max != 9424500 {
		t.Fatalf("INR salary = %+v ok=%v", c, ok)
	}
	// An unknown currency keeps the per-unit bounds only.
	if _, ok := compRangeForRawJob(RawJob{SalaryMin: 50000, SalaryMax: 60000, SalaryCurrency: "XAF", SalaryUnit: "month"}); !ok {
		t.Fatal("unknown currency should keep the per-unit check only")
	}
}

func TestParseCompRangeDoesNotJoinUnrelatedFiguresWithAnd(t *testing.T) {
	for in, want := range map[string][2]int{
		"Salary: $120,000 and 401k match":               {120000, 120000},
		"Base salary $180,000 and 25,000 RSUs":          {180000, 180000},
		"Salary between $120,000 and $150,000 per year": {120000, 150000},
		"Salary: US$120,000 - US$150,000":               {120000, 150000},
		"Salary: $120-150k":                             {120000, 150000},
		"We offer 401k and $120,000 - $150,000 salary":  {120000, 150000},
		"Pay: $800 - 1.2k per week":                     {800, 1200},
	} {
		c, ok := ParseCompRange(in, "posting")
		if !ok || c.Min != want[0] || c.Max != want[1] || c.Currency != "USD" {
			t.Errorf("ParseCompRange(%q) = %+v, %v; want %d-%d USD", in, c, ok, want[0], want[1])
		}
	}
}

func TestDetectCurrencyReadsLetteredDollars(t *testing.T) {
	for in, want := range map[string]string{"US$150,000": "USD", "AUS$120,000": "AUD", "S$90,000": "SGD"} {
		if got := detectCurrency(in); got != want {
			t.Errorf("detectCurrency(%q) = %q, want %q", in, got, want)
		}
	}
}

// annualizedMax is the disclosed maximum (the minimum when no maximum is
// given) a year, by the same units sanitizeAnnualPay uses.
func annualizedMax(c CompRange) int {
	if !c.Disclosed() {
		return 0
	}
	value := c.Max
	if value <= 0 {
		value = c.Min
	}
	if perYear, ok := unitsPerYear[c.Unit]; ok {
		return value * perYear
	}
	return value
}

func TestPayUnitSpacingAndAbbreviations(t *testing.T) {
	for _, tc := range []struct {
		text, label, unit string
		amount, annual    int
	}{
		{"Pay: $1,500 - $2,000 / wk", "per wk", "week", 2000, 104000},
		{"Salary: $3,000 - $4,000 / fortnight", "/fortnight", "fortnight", 4000, 104000},
		{"Salary: $3,000 - $4,000 every 2 weeks", "every 2 weeks", "fortnight", 4000, 104000},
		{"Base pay: $5,000 - $6,000 per mo", "per mo", "month", 6000, 72000},
		{"Pay: $200 - $300 / day", "per day", "day", 300, 78000},
	} {
		t.Run(tc.text, func(t *testing.T) {
			parsed, ok := ParseCompRange(tc.text, "posting")
			if !ok || parsed.Unit != tc.unit || annualizedMax(parsed) != tc.annual {
				t.Fatalf("posting: %+v, ok=%v", parsed, ok)
			}
			structured, ok := structuredCompRange(0, tc.amount, "USD", tc.label, "posting")
			if !ok || structured.Unit != tc.unit || annualizedMax(structured) != tc.annual {
				t.Fatalf("structured: %+v, ok=%v", structured, ok)
			}
		})
	}
}
