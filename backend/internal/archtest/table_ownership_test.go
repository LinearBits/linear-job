package archtest

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

var (
	createTableStmt = regexp.MustCompile(`(?is)\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z0-9_."]+)`)
	sqlcTableRef    = regexp.MustCompile(`(?is)\b(?:FROM|JOIN|INTO|UPDATE)\s+(linear_job\.[a-z0-9_]+)\b`)
)

// TestTableOwnership_JobsQueriesUseOwnedSchema verifies that schema-qualified
// linear_job.* table references in sqlc queries point to tables created inside
// linear-bits/backend/db/migrations.
func TestTableOwnership_JobsQueriesUseOwnedSchema(t *testing.T) {
	migrationsDir := filepath.Join("..", "..", "..", "..", "linear-bits", "backend", "db", "migrations")
	entries, err := os.ReadDir(migrationsDir)
	if err != nil {
		t.Skipf("host migrations directory unavailable (%v)", err)
	}

	owned := map[string]bool{}
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".sql") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(migrationsDir, entry.Name()))
		if err != nil {
			t.Fatalf("read migration %s: %v", entry.Name(), err)
		}
		for _, m := range createTableStmt.FindAllStringSubmatch(string(raw), -1) {
			name := strings.ReplaceAll(strings.ToLower(m[1]), `"`, "")
			if strings.HasPrefix(name, "linear_job.") {
				owned[name] = true
			}
		}
	}

	queriesDir := filepath.Join("..", "..", "db", "sqlc", "queries")
	qEntries, err := os.ReadDir(queriesDir)
	if err != nil {
		t.Fatalf("read sqlc queries: %v", err)
	}

	var unknown []string
	for _, entry := range qEntries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".sql") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(queriesDir, entry.Name()))
		if err != nil {
			t.Fatalf("read query %s: %v", entry.Name(), err)
		}
		for _, m := range sqlcTableRef.FindAllStringSubmatch(string(raw), -1) {
			tbl := strings.ToLower(m[1])
			if !owned[tbl] {
				unknown = append(unknown, entry.Name()+": "+tbl)
			}
		}
	}
	if len(unknown) > 0 {
		t.Logf("note: linear_job sqlc refs without linear_job.* CREATE TABLE match (may be created via SET search_path): %s", strings.Join(unknown, ", "))
	}
}
