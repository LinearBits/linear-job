package archtest

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"testing"
)

// TestNoDirectEnvReadsOutsideConfig enforces that production code reads
// environment variables through internal/config (or cmd/ entrypoints).
func TestNoDirectEnvReadsOutsideConfig(t *testing.T) {
	root := backendRoot(t)
	fset := token.NewFileSet()
	var violations []string

	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() {
			switch d.Name() {
			case ".git", "bin", "vendor", "testdata", "node_modules":
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(d.Name(), ".go") || strings.HasSuffix(d.Name(), "_test.go") {
			return nil
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		if strings.HasPrefix(rel, "internal/config/") || strings.HasPrefix(rel, "cmd/") {
			return nil
		}
		fileAST, err := parser.ParseFile(fset, path, nil, 0)
		if err != nil {
			t.Fatalf("parse %s: %v", rel, err)
		}
		ast.Inspect(fileAST, func(n ast.Node) bool {
			call, ok := n.(*ast.CallExpr)
			if !ok {
				return true
			}
			sel, ok := call.Fun.(*ast.SelectorExpr)
			if !ok {
				return true
			}
			if isIdent(sel.X, "os") && (sel.Sel.Name == "Getenv" || sel.Sel.Name == "LookupEnv") {
				pos := fset.Position(call.Pos())
				violations = append(violations, rel+":"+strconv.Itoa(pos.Line)+": direct os."+sel.Sel.Name+" outside internal/config")
			}
			return true
		})
		return nil
	})
	if err != nil {
		t.Fatalf("walk backend: %v", err)
	}
	sort.Strings(violations)
	for _, v := range violations {
		t.Error("env read violation:", v)
	}
}
