package postgres

import (
	"strings"
	"testing"
)

func TestClearJobtraceJobPostingCompIsSourceOwned(t *testing.T) {
	sql := strings.Join(strings.Fields(strings.ToLower(clearJobtraceJobPostingComp)), " ")
	for _, fragment := range []string{
		"set comp_min = null",
		"comp_source = ''",
		"salary_min = null",
		"salary_max = null",
		"salary_currency = ''",
		"and comp_source = 'posting'",
	} {
		if !strings.Contains(sql, fragment) {
			t.Errorf("ClearJobtraceJobPostingComp is missing %q", fragment)
		}
	}
	if strings.Contains(sql, "comp_source in ('posting', 'extension')") {
		t.Fatal("posting removal must not clear extension-owned compensation")
	}
}
