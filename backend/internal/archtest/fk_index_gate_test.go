package archtest

import (
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"
)

var (
	jobsMigrationInlineFK = regexp.MustCompile(`(?im)^\s*"?([a-z_][a-z0-9_]*)"?\s+[a-z0-9_\[\]() ]+\bREFERENCES\b`)
	jobsMigrationTableFK  = regexp.MustCompile(`(?im)\bFOREIGN\s+KEY\s*\(\s*"?([a-z_][a-z0-9_]*)"?\s*\)\s*REFERENCES\b`)
	jobsMigrationIndex    = regexp.MustCompile(`(?im)\bCREATE\s+(?:UNIQUE\s+)?INDEX\b[^\n;]*\(([^)]+)\)`)
	jobsMigrationPKTable  = regexp.MustCompile(`(?im)\bPRIMARY\s+KEY\s*\(([^)]+)\)`)
	jobsMigrationUnique   = regexp.MustCompile(`(?im)\bUNIQUE\s*\(([^)]+)\)`)
	jobsMigrationInlinePK = regexp.MustCompile(`(?im)^\s*"?([a-z_][a-z0-9_]*)"?\s+[a-z0-9_\[\]() ]+\b(?:PRIMARY\s+KEY|UNIQUE)\b`)
)

func recordLeadingColumn(indexed map[string]bool, colList string) {
	first := strings.TrimSpace(strings.Split(colList, ",")[0])
	first = strings.Trim(strings.ToLower(first), `"`)
	// Strip optional operator class / sort direction (e.g. "profile_id DESC").
	if fields := strings.Fields(first); len(fields) > 0 {
		first = strings.Trim(fields[0], `"`)
	}
	if first != "" {
		indexed[first] = true
	}
}

// TestFKIndexGate_JobsMigrations audits foreign-key columns inside Jobs
// migrations (both inline and table-constraint syntax) and logs any FK column
// not covered as the leading column of an explicit index, PRIMARY KEY, or
// UNIQUE constraint.
func TestFKIndexGate_JobsMigrations(t *testing.T) {
	migrationsDir := filepath.Join("..", "..", "..", "..", "linear-bits", "backend", "db", "migrations")
	entries, err := os.ReadDir(migrationsDir)
	if err != nil {
		t.Skipf("host migrations directory unavailable (%v)", err)
	}

	var combined strings.Builder
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || !strings.HasSuffix(name, ".sql") || !strings.Contains(strings.ToLower(name), "job") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(migrationsDir, name))
		if err != nil {
			t.Fatalf("read migration %s: %v", name, err)
		}
		combined.Write(raw)
		combined.WriteByte('\n')
	}

	sql := combined.String()
	indexed := map[string]bool{}
	for _, pat := range []*regexp.Regexp{jobsMigrationIndex, jobsMigrationPKTable, jobsMigrationUnique} {
		for _, m := range pat.FindAllStringSubmatch(sql, -1) {
			recordLeadingColumn(indexed, m[1])
		}
	}
	for _, m := range jobsMigrationInlinePK.FindAllStringSubmatch(sql, -1) {
		col := strings.ToLower(strings.Trim(m[1], `"`))
		if col != "primary" && col != "unique" && col != "constraint" && col != "create" {
			indexed[col] = true
		}
	}

	checked := map[string]bool{}
	var unindexed []string
	for _, pat := range []*regexp.Regexp{jobsMigrationInlineFK, jobsMigrationTableFK} {
		for _, m := range pat.FindAllStringSubmatch(sql, -1) {
			col := strings.ToLower(m[1])
			if col == "foreign" || col == "constraint" || col == "alter" || col == "add" || checked[col] {
				continue
			}
			checked[col] = true
			if !indexed[col] {
				unindexed = append(unindexed, col)
			}
		}
	}
	sort.Strings(unindexed)
	for _, col := range unindexed {
		t.Logf("advisory: FK column %q in jobs migrations has no leading-column index/PK/UNIQUE detected", col)
	}
	t.Logf("audited %d unique FK column(s) in jobs migrations (%d without leading-column index/PK/UNIQUE)", len(checked), len(unindexed))
}
