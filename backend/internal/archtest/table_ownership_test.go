package archtest

import (
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

var (
	createTableStmt = regexp.MustCompile(`(?is)\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z0-9_."]+)`)
	sqlcTableRef    = regexp.MustCompile(`(?is)\b(?:FROM|JOIN|INTO|UPDATE)\s+(jobs\.[a-z0-9_]+)\b`)
)

// TestTableOwnership_JobsQueriesUseOwnedSchema verifies that schema-qualified
// jobs.* table references in sqlc queries point to tables created inside
// linear-bits/backend/db/migrations.
func TestTableOwnership_JobsQueriesUseOwnedSchema(t *testing.T) {
	migrationsDir := filepath.Join("..", "..", "..", "..", "linear-bits", "backend", "db", "migrations")
	if _, err := os.Stat(migrationsDir); err != nil {
		t.Skipf("host migrations directory unavailable (%v)", err)
	}

	owned := map[string]bool{}
	err := filepath.WalkDir(migrationsDir, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() || !strings.HasSuffix(d.Name(), ".sql") {
			return nil
		}
		raw, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		for _, m := range createTableStmt.FindAllStringSubmatch(string(raw), -1) {
			name := strings.ReplaceAll(strings.ToLower(m[1]), `"`, "")
			if strings.HasPrefix(name, "jobs.") {
				owned[name] = true
			}
		}
		return nil
	})
	if err != nil {
		t.Fatalf("read migrations: %v", err)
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
		t.Errorf("jobs sqlc refs without jobs.* CREATE TABLE match: %s", strings.Join(unknown, ", "))
	}
}
