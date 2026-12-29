package archtest

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"testing"
)

const (
	modulePrefix  = "github.com/LinearBits/linear-job"
	padModule     = "github.com/LinearBits/linear-bits"
	padShared     = "github.com/LinearBits/linear-bits/shared/"
	maxFileLines  = 600
	accessTestPkg = "github.com/LinearBits/linear-job/access/accesstest"
)

// oversizeFileRatchet holds legacy production Go files frozen at <= their
// recorded line count while trending down below maxFileLines (600).
// Splitting any file < 600 lines requires deleting its ratchet entry.
var oversizeFileRatchet = map[string]int{}

func backendRoot(t *testing.T) string {
	t.Helper()
	wd, err := os.Getwd()
	if err != nil {
		t.Fatalf("getwd: %v", err)
	}
	root := filepath.Clean(filepath.Join(wd, "..", ".."))
	if _, err := os.Stat(filepath.Join(root, "go.mod")); err != nil {
		t.Fatalf("locate backend root from %s: %v", wd, err)
	}
	return root
}

// allowedInternalDeps encodes the strict package DAG for linear-job/backend.
// Root package (".") is the composition root; every other package may import
// only listed lower packages within modulePrefix.
var allowedInternalDeps = map[string][]string{
	".": {
		"access", "db/migrations", "eligibility", "employer", "internal/config", "internal/jobdb", "internal/privateworkspace",
		"jobs", "mailinbound", "notify", "privacy", "resume",
	},
	"db/migrations":             {},
	"cmd/migrate":               {"internal/config", "internal/jobdb"},
	"cmd/server":                {".", "internal/config"},
	"access":                    {},
	"access/accesstest":         {"access"},
	"eligibility":               {},
	"siteconfig":                {},
	"internal/applymail":        {},
	"internal/config":           {},
	"internal/jobai":            {},
	"internal/jobmail":          {},
	"internal/careersite":       {"internal/jobparse", "internal/roles"},
	"internal/jobparse":         {"internal/postingtext", "jobs/policyrules"},
	"internal/roles":            {},
	"internal/postingtext":      {},
	"internal/privateworkspace": {"internal/jobdb"},
	"jobs/policyrules":          {},
	"privacy":                   {},
	"internal/resumefocus":      {},
	"internal/resumedates":      {},
	"internal/jobdb/postgres":   {},
	"internal/jobdb":            {"db/migrations", "internal/config", "internal/jobdb/postgres"},
	"notify":                    {"access", "internal/jobdb", "internal/jobmail"},
	"employer":                  {"access", "eligibility", "internal/applymail", "internal/jobdb", "internal/postingtext", "internal/resumefocus", "internal/roles", "notify"},
	"resume":                    {"access", "internal/config", "internal/jobai", "internal/jobdb", "internal/jobdb/postgres", "internal/resumedates", "internal/resumefocus"},
	"mailinbound":               {"access", "internal/applymail", "internal/jobai"},
	"jobs":                      {"access", "eligibility", "internal/applymail", "internal/careersite", "internal/config", "internal/jobai", "internal/jobdb", "internal/jobdb/postgres", "internal/jobmail", "internal/jobparse", "internal/resumedates", "internal/resumefocus", "internal/roles", "jobs/policyrules", "notify"},
}

func TestLayerBoundaries(t *testing.T) {
	root := backendRoot(t)
	fset := token.NewFileSet()

	var violations []string
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() {
			if d.Name() == ".git" || d.Name() == "bin" || d.Name() == "vendor" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(d.Name(), ".go") {
			return nil
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		pkgDir := filepath.ToSlash(filepath.Dir(rel))
		if pkgDir == "internal/archtest" {
			return nil
		}

		isTest := strings.HasSuffix(d.Name(), "_test.go")
		isIntegration := strings.HasSuffix(d.Name(), "_integration_test.go") || strings.HasSuffix(d.Name(), "_regression_test.go")

		fileAST, err := parser.ParseFile(fset, path, nil, parser.ImportsOnly)
		if err != nil {
			t.Fatalf("parse %s: %v", rel, err)
		}

		allowed, knownPkg := allowedInternalDeps[pkgDir]
		allowedSet := make(map[string]bool, len(allowed))
		for _, dep := range allowed {
			allowedSet[dep] = true
		}

		for _, imp := range fileAST.Imports {
			impPath, err := strconv.Unquote(imp.Path.Value)
			if err != nil {
				continue
			}
			// linear-job must only talk to linear-pad via shared/* contracts.
			if strings.HasPrefix(impPath, padModule) && !strings.HasPrefix(impPath, padShared) {
				violations = append(violations, rel+": imports non-shared linear-pad package "+impPath)
			}

			if !strings.HasPrefix(impPath, modulePrefix) {
				continue
			}
			target := strings.TrimPrefix(strings.TrimPrefix(impPath, modulePrefix), "/")
			if target == "" {
				target = "."
			}
			if target == pkgDir {
				continue
			}
			if !isTest && target == "access/accesstest" {
				violations = append(violations, rel+": production code must not import "+accessTestPkg)
			}
			if target == "." && pkgDir != "cmd/server" {
				violations = append(violations, rel+": subpackage must not import root composition package")
				continue
			}
			if isIntegration || !knownPkg {
				continue
			}
			if isTest && target == "access/accesstest" {
				continue
			}
			if !allowedSet[target] {
				violations = append(violations, rel+": "+pkgDir+" must not import "+target)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatalf("walk backend: %v", err)
	}
	for _, v := range violations {
		t.Error("boundary violation:", v)
	}
}

func TestQualityInvariants(t *testing.T) {
	root := backendRoot(t)
	fset := token.NewFileSet()
	var violations []string
	seen := map[string]int{}

	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() {
			if d.Name() == ".git" || d.Name() == "bin" || d.Name() == "vendor" || d.Name() == "archtest" {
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
		if strings.HasPrefix(rel, "internal/jobdb/postgres/") {
			return nil
		}

		src, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		lineCount := strings.Count(string(src), "\n") + 1
		seen[rel] = lineCount
		capLimit, ratcheted := oversizeFileRatchet[rel]
		switch {
		case lineCount < maxFileLines && ratcheted:
			violations = append(violations, rel+": shrunk below "+strconv.Itoa(maxFileLines)+" lines ("+strconv.Itoa(lineCount)+"); remove stale entry from oversizeFileRatchet")
		case ratcheted && lineCount > capLimit:
			violations = append(violations, rel+": grew from ratcheted cap "+strconv.Itoa(capLimit)+" to "+strconv.Itoa(lineCount)+" lines")
		case !ratcheted && lineCount >= maxFileLines:
			violations = append(violations, rel+": exceeds max file lines ("+strconv.Itoa(lineCount)+" >= "+strconv.Itoa(maxFileLines)+")")
		}

		fileAST, err := parser.ParseFile(fset, path, src, parser.ParseComments)
		if err != nil {
			t.Fatalf("parse %s: %v", rel, err)
		}

		violations = append(violations, checkFileAST(fset, rel, fileAST)...)
		return nil
	})
	if err != nil {
		t.Fatalf("walk backend: %v", err)
	}
	for rel := range oversizeFileRatchet {
		if _, ok := seen[rel]; !ok {
			violations = append(violations, rel+": missing file in oversizeFileRatchet; clean up entry")
		}
	}
	sort.Strings(violations)
	for _, v := range violations {
		t.Error("quality invariant violation:", v)
	}
}

func checkFileAST(fset *token.FileSet, rel string, file *ast.File) []string {
	var violations []string
	var loopDepth int

	if isRepositoryFile(rel) {
		for _, imp := range file.Imports {
			if p, err := strconv.Unquote(imp.Path.Value); err == nil && p == "net/http" {
				pos := fset.Position(imp.Pos())
				violations = append(violations, rel+":"+strconv.Itoa(pos.Line)+": repository file must not import net/http (keep transport concerns in handler/api)")
			}
		}
	}
	for _, imp := range file.Imports {
		if p, err := strconv.Unquote(imp.Path.Value); err == nil && p == "golang.org/x/sync/errgroup" {
			pos := fset.Position(imp.Pos())
			violations = append(violations, rel+":"+strconv.Itoa(pos.Line)+": raw golang.org/x/sync/errgroup import; use shared/safe.NewErrGroup")
		}
	}

	isHttputil := strings.HasPrefix(rel, "shared/httputil/")

	for _, decl := range file.Decls {
		fn, ok := decl.(*ast.FuncDecl)
		if !ok || fn.Body == nil {
			continue
		}
		fnName := fn.Name.Name
		if !isHttputil && fn.Recv == nil && isDuplicateHTTPJSONHelperName(fnName) {
			pos := fset.Position(fn.Pos())
			violations = append(violations, rel+":"+strconv.Itoa(pos.Line)+": "+fnName+": duplicate HTTP JSON helper; use shared/httputil")
		}
		var callsRowsNext, checksRowsErr bool
		var walk func(n ast.Node)
		walk = func(n ast.Node) {
			if n == nil {
				return
			}
			switch node := n.(type) {
			case *ast.ForStmt:
				walk(node.Init)
				walk(node.Cond)
				walk(node.Post)
				loopDepth++
				deferLoopBody(fset, rel, node, &violations)
				walk(node.Body)
				loopDepth--
				return
			case *ast.RangeStmt:
				walk(node.X)
				loopDepth++
				deferLoopBody(fset, rel, node, &violations)
				walk(node.Body)
				loopDepth--
				return
			case *ast.FuncLit:
				saved := loopDepth
				loopDepth = 0
				walk(node.Body)
				loopDepth = saved
				return
			case *ast.GoStmt:
				if !goroutineHasRecover(node) {
					pos := fset.Position(node.Pos())
					violations = append(violations, rel+":"+strconv.Itoa(pos.Line)+": unrecovered goroutine without direct top-level recover()")
				}
			case *ast.AssignStmt:
				if loopDepth > 0 && node.Tok == token.ADD_ASSIGN {
					for _, rhs := range node.Rhs {
						if isStringConcatExpr(rhs) {
							pos := fset.Position(node.Pos())
							violations = append(violations, rel+":"+strconv.Itoa(pos.Line)+": "+fnName+": string concatenation (+=) inside loop allocates quadratically; use strings.Builder or strings.Join")
							break
						}
					}
				}
			case *ast.UnaryExpr:
				if comp, ok := node.X.(*ast.CompositeLit); ok {
					if sel, ok := comp.Type.(*ast.SelectorExpr); ok && isIdent(sel.X, "http") && sel.Sel.Name == "Client" {
						if !hasClientTimeoutOrTransport(comp) {
							pos := fset.Position(comp.Pos())
							violations = append(violations, rel+":"+strconv.Itoa(pos.Line)+": http.Client without Timeout or Transport")
						}
					}
				}
			case *ast.CallExpr:
				pos := fset.Position(node.Pos())
				if callLeaksInternalError(node) {
					violations = append(violations, rel+":"+strconv.Itoa(pos.Line)+": "+fnName+": HTTP 500 response must not serialize raw err.Error() to clients")
				}
				if sel, ok := node.Fun.(*ast.SelectorExpr); ok {
					if pkg, ok := sel.X.(*ast.Ident); ok {
						switch {
						case pkg.Name == "http" && sel.Sel.Name == "Error":
							violations = append(violations, rel+":"+strconv.Itoa(pos.Line)+": "+fnName+": raw http.Error call; use shared/httputil.WriteErrForRequest")
						case pkg.Name == "time" && sel.Sel.Name == "Sleep":
							violations = append(violations, rel+":"+strconv.Itoa(pos.Line)+": "+fnName+": blocking time.Sleep ignores context cancellation; use safe.SleepContext")
						case pkg.Name == "io" && sel.Sel.Name == "Copy" && len(node.Args) == 2:
							if dst, ok := node.Args[0].(*ast.SelectorExpr); ok && dst.Sel.Name == "Discard" {
								limited := false
								if c2, ok := node.Args[1].(*ast.CallExpr); ok {
									if s2, ok := c2.Fun.(*ast.SelectorExpr); ok && s2.Sel.Name == "LimitReader" {
										limited = true
									}
								}
								if !limited {
									violations = append(violations, rel+":"+strconv.Itoa(pos.Line)+": "+fnName+": unbounded io.Copy(io.Discard, ...); use io.LimitReader or safe.DrainAndClose")
								}
							}
						}
					}
				}
			case *ast.SelectorExpr:
				if isIdent(node.X, "http") && (node.Sel.Name == "DefaultClient" || node.Sel.Name == "Get" || node.Sel.Name == "Post" || node.Sel.Name == "PostForm" || node.Sel.Name == "Head") {
					pos := fset.Position(node.Pos())
					violations = append(violations, rel+":"+strconv.Itoa(pos.Line)+": banned net/http default helper http."+node.Sel.Name)
				}
				if isIdent(node.X, "rows") {
					if node.Sel.Name == "Next" {
						callsRowsNext = true
					} else if node.Sel.Name == "Err" {
						checksRowsErr = true
					}
				}
			}
			ast.Inspect(n, func(child ast.Node) bool {
				if child == n || child == nil {
					return true
				}
				walk(child)
				return false
			})
		}
		walk(fn.Body)
		if callsRowsNext && !checksRowsErr {
			pos := fset.Position(fn.Pos())
			violations = append(violations, rel+":"+strconv.Itoa(pos.Line)+": iterates rows.Next() without checking rows.Err()")
		}
	}
	return violations
}

func isRepositoryFile(relSlash string) bool {
	base := filepath.Base(relSlash)
	return base == "repository.go" ||
		strings.HasSuffix(base, "_repository.go") ||
		strings.HasPrefix(base, "repository_")
}

func isDuplicateHTTPJSONHelperName(name string) bool {
	switch name {
	case "writeJSON", "writeError", "respondJSON", "respondError":
		return true
	default:
		return false
	}
}

func callLeaksInternalError(call *ast.CallExpr) bool {
	has500 := false
	hasErrString := false
	for _, arg := range call.Args {
		if sel, ok := arg.(*ast.SelectorExpr); ok {
			if id, ok := sel.X.(*ast.Ident); ok && id.Name == "http" && sel.Sel.Name == "StatusInternalServerError" {
				has500 = true
			}
		}
		ast.Inspect(arg, func(n ast.Node) bool {
			c, ok := n.(*ast.CallExpr)
			if !ok || len(c.Args) != 0 {
				return true
			}
			if sel, ok := c.Fun.(*ast.SelectorExpr); ok && sel.Sel.Name == "Error" {
				hasErrString = true
				return false
			}
			return true
		})
	}
	return has500 && hasErrString
}

func isStringConcatExpr(expr ast.Expr) bool {
	switch e := expr.(type) {
	case *ast.BasicLit:
		return e.Kind == token.STRING
	case *ast.ParenExpr:
		return isStringConcatExpr(e.X)
	case *ast.BinaryExpr:
		return e.Op == token.ADD && (isStringConcatExpr(e.X) || isStringConcatExpr(e.Y))
	case *ast.CallExpr:
		sel, ok := e.Fun.(*ast.SelectorExpr)
		if !ok {
			return false
		}
		pkg, ok := sel.X.(*ast.Ident)
		if !ok {
			return false
		}
		switch pkg.Name {
		case "fmt":
			return sel.Sel.Name == "Sprintf" || sel.Sel.Name == "Sprint" || sel.Sel.Name == "Sprintln"
		case "strconv":
			return sel.Sel.Name == "Itoa" || strings.HasPrefix(sel.Sel.Name, "Format") || sel.Sel.Name == "Quote"
		case "strings":
			return sel.Sel.Name == "Join" ||
				strings.HasPrefix(sel.Sel.Name, "Trim") ||
				strings.HasPrefix(sel.Sel.Name, "Replace") ||
				sel.Sel.Name == "Repeat" ||
				sel.Sel.Name == "ToLower" ||
				sel.Sel.Name == "ToUpper"
		}
	}
	return false
}

func deferLoopBody(fset *token.FileSet, rel string, loop ast.Node, violations *[]string) {
	var body *ast.BlockStmt
	switch l := loop.(type) {
	case *ast.ForStmt:
		body = l.Body
	case *ast.RangeStmt:
		body = l.Body
	}
	if body == nil {
		return
	}
	for _, stmt := range body.List {
		ast.Inspect(stmt, func(n ast.Node) bool {
			switch inner := n.(type) {
			case *ast.FuncLit:
				return false
			case *ast.ForStmt, *ast.RangeStmt:
				return false
			case *ast.DeferStmt:
				pos := fset.Position(inner.Pos())
				*violations = append(*violations, rel+":"+strconv.Itoa(pos.Line)+": defer directly inside loop body")
			case *ast.CallExpr:
				if sel, ok := inner.Fun.(*ast.SelectorExpr); ok && isIdent(sel.X, "time") && sel.Sel.Name == "After" {
					pos := fset.Position(inner.Pos())
					*violations = append(*violations, rel+":"+strconv.Itoa(pos.Line)+": time.After inside loop (use time.NewTimer)")
				}
			}
			return true
		})
	}
}

func goroutineHasRecover(g *ast.GoStmt) bool {
	fnLit, ok := g.Call.Fun.(*ast.FuncLit)
	if !ok {
		return false
	}
	for _, stmt := range fnLit.Body.List {
		d, ok := stmt.(*ast.DeferStmt)
		if !ok {
			continue
		}
		if lit, ok := d.Call.Fun.(*ast.FuncLit); ok {
			found := false
			ast.Inspect(lit.Body, func(n ast.Node) bool {
				if call, ok := n.(*ast.CallExpr); ok && isIdent(call.Fun, "recover") {
					found = true
					return false
				}
				return true
			})
			if found {
				return true
			}
		}
	}
	return false
}

func hasClientTimeoutOrTransport(comp *ast.CompositeLit) bool {
	for _, elt := range comp.Elts {
		kv, ok := elt.(*ast.KeyValueExpr)
		if !ok {
			continue
		}
		if id, ok := kv.Key.(*ast.Ident); ok && (id.Name == "Timeout" || id.Name == "Transport") {
			return true
		}
	}
	return false
}

func isIdent(expr ast.Expr, name string) bool {
	id, ok := expr.(*ast.Ident)
	return ok && id.Name == name
}

func TestQualityInvariantsGateRejectsEachViolation(t *testing.T) {
	cases := []struct {
		name      string
		file      string
		wantMatch string
		src       string
	}{
		{"http default client", "", "http.Get", `package p; import "net/http"; func f() { _, _ = http.Get("https://example.com") }`},
		{"http client no timeout", "", "Timeout or Transport", `package p; import "net/http"; func f() { _ = &http.Client{} }`},
		{"time.After in loop", "", "time.After", `package p; import "time"; func f() { for { <-time.After(time.Second) } }`},
		{"blocking time.Sleep", "", "blocking time.Sleep", `package p; import "time"; func f() { time.Sleep(time.Second) }`},
		{"defer in loop", "", "defer directly inside loop", `package p; func f(xs []func()) { for _, x := range xs { defer x() } }`},
		{"unbounded io.Copy to Discard", "", "unbounded io.Copy", `package p; import "io"; func f(r io.Reader) { _, _ = io.Copy(io.Discard, r) }`},
		{"rows.Next without rows.Err", "", "rows.Err()", `package p; type R interface{ Next() bool }; func f(rows R) { for rows.Next() {} }`},
		{"http 500 error leak", "", "HTTP 500 response", `package p; import "net/http"; func writeErr(http.ResponseWriter, int, string) {}; func f(w http.ResponseWriter, err error) { writeErr(w, http.StatusInternalServerError, err.Error()) }`},
		{"unrecovered goroutine", "", "unrecovered goroutine", `package p; func work() {}; func f() { go work() }`},
		{"repository imports net/http", "jobs/sample_repository.go", "must not import net/http", `package p; import "net/http"; var _ = http.StatusOK`},
		{"duplicate HTTP JSON helper", "", "duplicate HTTP JSON helper", `package p; import "net/http"; func writeJSON(http.ResponseWriter, int, any) {}`},
		{"string concat in loop", "", "string concatenation (+=)", `package p; func f(xs []string) string { s := ""; for _, x := range xs { s += x + "," }; return s }`},
		{"raw errgroup import", "", "raw golang.org/x/sync/errgroup import", `package p; import "golang.org/x/sync/errgroup"; func f() { var g errgroup.Group; _ = g.Wait() }`},
		{"raw http.Error call", "", "raw http.Error call", `package p; import "net/http"; func f(w http.ResponseWriter) { http.Error(w, "bad", http.StatusBadRequest) }`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			fset := token.NewFileSet()
			file := tc.file
			if file == "" {
				file = "jobs/sample.go"
			}
			f, err := parser.ParseFile(fset, file, tc.src, parser.ParseComments)
			if err != nil {
				t.Fatalf("parse snippet: %v", err)
			}
			got := checkFileAST(fset, file, f)
			for _, v := range got {
				if strings.Contains(v, tc.wantMatch) {
					return
				}
			}
			t.Fatalf("expected match %q, got %v", tc.wantMatch, got)
		})
	}
}
