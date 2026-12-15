package postgres

import (
	"strings"
	"testing"
)

func compactJobCompSQL(sql string) string {
	return strings.Join(strings.Fields(strings.ToLower(sql)), " ")
}

func requireJobCompSQLFragments(t *testing.T, sql string, fragments ...string) {
	t.Helper()
	for _, fragment := range fragments {
		if !strings.Contains(sql, compactJobCompSQL(fragment)) {
			t.Errorf("SetJobtraceJobComp is missing SQL contract %q", fragment)
		}
	}
}

func TestSetJobtraceJobCompAnnualizesSupportedUnits(t *testing.T) {
	sql := compactJobCompSQL(setJobtraceJobComp)
	units := []struct {
		name   string
		factor string
	}{
		{name: "hour", factor: "2080"},
		{name: "day", factor: "260"},
		{name: "week", factor: "52"},
		{name: "fortnight", factor: "26"},
		{name: "month", factor: "12"},
	}
	for _, unit := range units {
		for _, bound := range []string{"$1", "$2"} {
			want := "when '" + unit.name + "' then " + bound + "::bigint * " + unit.factor
			if !strings.Contains(sql, want) {
				t.Errorf("SetJobtraceJobComp is missing %s annualization for %s", unit.name, bound)
			}
		}
	}
	for _, bound := range []string{"$1", "$2"} {
		if !strings.Contains(sql, "when 'year' then "+bound+"::bigint") {
			t.Errorf("SetJobtraceJobComp is missing year passthrough for %s", bound)
		}
	}
	requireJobCompSQLFragments(t, sql,
		"salary_min = (",
		"salary_max = (",
		"salary_currency = $3",
		"and $4 in ('hour', 'day', 'week', 'fortnight', 'month', 'year')",
	)
}

func TestSetJobtraceJobCompAllowsOneSidedBounds(t *testing.T) {
	sql := compactJobCompSQL(setJobtraceJobComp)
	requireJobCompSQLFragments(t, sql,
		"and ($1::int > 0 or $2::int > 0)",
		"and ($1::int is null or $1::int > 0)",
		"and ($2::int is null or $2::int > 0)",
		"$1::int is null or $2::int is null or $2::int >= $1::int",
	)
	if strings.Contains(sql, "and $1::int > 0 and $2::int > 0") {
		t.Fatal("SetJobtraceJobComp requires both bounds instead of allowing one-sided compensation")
	}
}

func TestSetJobtraceJobCompEnforcesSourceOwnership(t *testing.T) {
	sql := compactJobCompSQL(setJobtraceJobComp)
	requireJobCompSQLFragments(t, sql,
		"and $5 in ('posting', 'extension')",
		"j.comp_source = $5",
		"j.comp_source = '' and j.salary_min is null and j.salary_max is null and j.salary_currency = ''",
		"$5 = 'extension' and j.comp_source = 'posting'",
	)
	if strings.Contains(sql, "$5 = 'posting' and j.comp_source = 'extension'") {
		t.Fatal("posting compensation must not overwrite extension-owned compensation")
	}
}
