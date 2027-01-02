package archtest

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

// TestBareHTTPClientAndHandBuiltErrorGates enforces zero bare &http.Client{}
// literals and zero hand-built error maps across linear-job production Go code.
func TestBareHTTPClientAndHandBuiltErrorGates(t *testing.T) {
	t.Parallel()
	root, err := filepath.Abs("../..")
	if err != nil {
		t.Fatal(err)
	}
	fset := token.NewFileSet()
	err = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			switch d.Name() {
			case ".git", "testdata", "bin", "archtest", "jobdb":
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		rel, _ := filepath.Rel(root, path)
		file, err := parser.ParseFile(fset, path, nil, 0)
		if err != nil {
			return err
		}
		ast.Inspect(file, func(node ast.Node) bool {
			switch n := node.(type) {
			case *ast.CompositeLit:
				if sel, ok := n.Type.(*ast.SelectorExpr); ok && sel.Sel.Name == "Client" {
					if pkg, ok := sel.X.(*ast.Ident); ok && pkg.Name == "http" {
						pos := fset.Position(n.Pos())
						t.Errorf("%s:%d: bare http.Client composite literal — use shared/egress.NewClient", rel, pos.Line)
					}
				}
			case *ast.CallExpr:
				sel, ok := n.Fun.(*ast.SelectorExpr)
				if !ok {
					return true
				}
				if pkg, ok := sel.X.(*ast.Ident); ok && pkg.Name == "httputil" && sel.Sel.Name == "WriteErr" {
					pos := fset.Position(n.Pos())
					t.Errorf("%s:%d: bare httputil.WriteErr — use httputil.WriteErrForRequest", rel, pos.Line)
					return true
				}
				if sel.Sel.Name != "WriteJSON" || len(n.Args) != 3 {
					return true
				}
				if !isErrorStatusExpr(n.Args[1]) {
					return true
				}
				lit, ok := n.Args[2].(*ast.CompositeLit)
				if !ok {
					return true
				}
				if _, isMap := lit.Type.(*ast.MapType); !isMap {
					return true
				}
				for _, elt := range lit.Elts {
					kv, ok := elt.(*ast.KeyValueExpr)
					if !ok {
						continue
					}
					if key, ok := kv.Key.(*ast.BasicLit); ok && key.Kind == token.STRING {
						if s, err := strconv.Unquote(key.Value); err == nil && s == "error" {
							pos := fset.Position(n.Pos())
							t.Errorf("%s:%d: hand-built error JSON map — use shared/httputil.WriteProblem", rel, pos.Line)
						}
					}
				}
			}
			return true
		})
		return nil
	})
	if err != nil {
		t.Fatalf("walk backend: %v", err)
	}
}

func isErrorStatusExpr(expr ast.Expr) bool {
	switch e := expr.(type) {
	case *ast.SelectorExpr:
		switch e.Sel.Name {
		case "StatusBadRequest", "StatusUnauthorized", "StatusPaymentRequired",
			"StatusForbidden", "StatusNotFound", "StatusMethodNotAllowed",
			"StatusConflict", "StatusGone", "StatusPreconditionFailed",
			"StatusRequestEntityTooLarge", "StatusUnsupportedMediaType",
			"StatusUnprocessableEntity", "StatusTooManyRequests",
			"StatusInternalServerError", "StatusNotImplemented", "StatusBadGateway",
			"StatusServiceUnavailable", "StatusGatewayTimeout":
			return true
		}
	case *ast.BasicLit:
		n, err := strconv.Atoi(e.Value)
		return err == nil && n >= 400 && n < 600
	}
	return false
}
