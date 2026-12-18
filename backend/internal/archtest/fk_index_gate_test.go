package archtest

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

var (
	jobsMigrationInlineFK = regexp.MustCompile(`(?im)^\s*"?([a-z_][a-z0-9_]*)"?\s+[a-z0-9_\[\]() ]+\bREFERENCES\b`)
	jobsMigrationTableFK  = regexp.MustCompile(`(?im)\bFOREIGN\s+KEY\s*\(\s*"?([a-z_][a-z0-9_]*)"?\s*\)\s*REFERENCES\b`)
	jobsMigrationIndex    = regexp.MustCompile(`(?im)\bCREATE\s+(?:UNIQUE\s+)?INDEX\b[^\n;]*\(([^)]+)\)`)
)

// TestFKIndexGate_JobsMigrations audits foreign-key columns inside Jobs
// migrations (both inline and table-constraint syntax) and logs any FK column
// missing a supporting leading-column index.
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
	for _, m := range jobsMigrationIndex.FindAllStringSubmatch(sql, -1) {
		firstCol := strings.TrimSpace(strings.Split(m[1], ",")[0])
		firstCol = strings.Trim(strings.ToLower(firstCol), `"`)
		indexed[firstCol] = true
	}

	checked := map[string]bool{}
	for _, pat := range []*regexp.Regexp{jobsMigrationInlineFK, jobsMigrationTableFK} {
		for _, m := range pat.FindAllStringSubmatch(sql, -1) {
			col := strings.ToLower(m[1])
			if col == "foreign" || col == "constraint" || col == "alter" || col == "add" || checked[col] {
				continue
			}
			checked[col] = true
			if !indexed[col] {
				t.Logf("advisory: FK column %q in jobs migrations has no leading-column index detected", col)
			}
		}
	}
	t.Logf("audited %d unique FK column(s) in jobs migrations", len(checked))
}
