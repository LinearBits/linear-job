package archtest

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestRLSBypass_ForbiddenInJobs enforces that Linear Jobs Go packages never
// invoke ERP/host RLS bypass helpers outside reviewed integration boundaries.
func TestRLSBypass_ForbiddenInJobs(t *testing.T) {
	backendRoot := filepath.Join("..", "..")
	fset := token.NewFileSet()
	forbidden := map[string]bool{
		"BypassContext":                 true,
		"ContextForOwnRoleRowsLookup":   true,
	}

	var violations []string
	err := filepath.WalkDir(backendRoot, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() {
			name := d.Name()
			if name == "vendor" || name == ".git" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		src, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		file, err := parser.ParseFile(fset, path, src, 0)
		if err != nil {
			return err
		}
		ast.Inspect(file, func(n ast.Node) bool {
			sel, ok := n.(*ast.SelectorExpr)
			if !ok || !forbidden[sel.Sel.Name] {
				return true
			}
			rel, _ := filepath.Rel(backendRoot, path)
			violations = append(violations, filepath.ToSlash(rel)+": "+sel.Sel.Name)
			return true
		})
		return nil
	})
	if err != nil {
		t.Fatalf("walk jobs backend: %v", err)
	}
	if len(violations) > 0 {
		t.Fatalf("unauthorized RLS bypass calls in linear-job:\n%s", strings.Join(violations, "\n"))
	}
}
