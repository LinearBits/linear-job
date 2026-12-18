package archtest

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

var (
	publicPrefixRef = regexp.MustCompile(`\bpublic\."?([a-z_][a-z0-9_]*)"?`)
	// Shrink-only baseline of pre-existing cross-schema public.* references in sqlc queries.
	allowedPublicRefsInSqlc = map[string]bool{
		"resumes.sql: public.profiles": true,
	}
)

// TestSchemaQualifiedRefs_NoNewPublicRefsInSqlc ensures sqlc query files stay
// inside linear_job and do not add new direct `public.*` table references.
func TestSchemaQualifiedRefs_NoNewPublicRefsInSqlc(t *testing.T) {
	queriesDir := filepath.Join("..", "..", "db", "sqlc", "queries")
	entries, err := os.ReadDir(queriesDir)
	if err != nil {
		t.Fatalf("read sqlc queries dir: %v", err)
	}

	var refs []string
	seen := map[string]bool{}
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".sql") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(queriesDir, entry.Name()))
		if err != nil {
			t.Fatalf("read %s: %v", entry.Name(), err)
		}
		for _, m := range publicPrefixRef.FindAllStringSubmatch(string(raw), -1) {
			key := entry.Name() + ": public." + m[1]
			seen[key] = true
			if !allowedPublicRefsInSqlc[key] {
				refs = append(refs, key)
			}
		}
	}
	if len(refs) > 0 {
		t.Fatalf("unexpected public.* references in sqlc queries:\n%s", strings.Join(refs, "\n"))
	}
	for allowed := range allowedPublicRefsInSqlc {
		if !seen[allowed] {
			t.Logf("baselined public ref removed (%s) — remove it from allowedPublicRefsInSqlc", allowed)
		}
	}
}
