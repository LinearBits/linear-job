package archtest

// Handlers and services reach data through their store interfaces. Two
// shortcuts bypass them: asserting the store back to the concrete Postgres
// *Repository, and taking the raw pool with Pool(). Both are allowed only in
// repository files (and Pool() in internal/jobdb, which owns the pool). Today's
// uses are frozen per file in a shrink-only baseline: move the query into the
// repository, behind the interface, and lower the count.

import (
	"bufio"
	"fmt"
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
	storeAccessBaselineFile = "internal/archtest/testdata/store_access_baseline.txt"
	storeAccessUpdateEnv    = "UPDATE_STORE_ACCESS_BASELINE"
)

func TestHandlersUseStoreInterfaces(t *testing.T) {
	root := backendRoot(t)
	counts := map[string]int{}
	fset := token.NewFileSet()
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			if name := d.Name(); name == "testdata" || name == "vendor" || name == "node_modules" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		rel, _ := filepath.Rel(root, path)
		rel = filepath.ToSlash(rel)
		if isRepositoryFile(rel) {
			return nil
		}
		file, err := parser.ParseFile(fset, path, nil, parser.SkipObjectResolution)
		if err != nil {
			return err
		}
		poolOwner := strings.HasPrefix(rel, "internal/jobdb/")
		for kind, n := range storeShortcuts(file, rel, poolOwner) {
			counts[rel+"\t"+kind] += n
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}

	baselinePath := filepath.Join(root, filepath.FromSlash(storeAccessBaselineFile))
	baseline := map[string]int{}
	f, err := os.Open(baselinePath)
	switch {
	case os.IsNotExist(err):
		writeStoreAccessBaseline(t, baselinePath, counts)
		t.Fatalf("wrote %s; review and commit it", storeAccessBaselineFile)
	case err != nil:
		t.Fatal(err)
	default:
		scanner := bufio.NewScanner(f)
		for scanner.Scan() {
			line := strings.TrimSpace(scanner.Text())
			if line == "" || strings.HasPrefix(line, "#") {
				continue
			}
			key, n, ok := strings.Cut(line, " ")
			count, convErr := strconv.Atoi(n)
			if !ok || convErr != nil {
				t.Fatalf("malformed baseline line %q", line)
			}
			baseline[key] = count
		}
		f.Close()
	}
	if os.Getenv(storeAccessUpdateEnv) == "1" {
		for key, allowed := range baseline {
			if counts[key] < allowed {
				baseline[key] = counts[key]
			}
		}
		writeStoreAccessBaseline(t, baselinePath, baseline)
	}

	var problems []string
	for key, n := range counts {
		if allowed := baseline[key]; n > allowed {
			file, kind, _ := strings.Cut(key, "\t")
			problems = append(problems, fmt.Sprintf("%s: %d %s (baseline %d): add a method to the store interface and implement it in the repository", file, n, kind, allowed))
		}
	}
	for key, allowed := range baseline {
		if n := counts[key]; n < allowed {
			file, kind, _ := strings.Cut(key, "\t")
			problems = append(problems, fmt.Sprintf("%s: %s fell to %d (baseline %d): lower %s (or rerun with %s=1)", file, kind, n, allowed, storeAccessBaselineFile, storeAccessUpdateEnv))
		}
	}
	sort.Strings(problems)
	for _, p := range problems {
		t.Error(p)
	}
}

// storeShortcuts counts *Repository type assertions, Pool() calls, and
// runtime h.repo.(...) assertions in jobs/ (outside jobs/stores_bind.go).
func storeShortcuts(file *ast.File, rel string, poolOwner bool) map[string]int {
	found := map[string]int{}
	checkJobsRepoAssert := strings.HasPrefix(rel, "jobs/") && rel != "jobs/stores_bind.go"
	ast.Inspect(file, func(n ast.Node) bool {
		switch node := n.(type) {
		case *ast.TypeAssertExpr:
			if star, ok := node.Type.(*ast.StarExpr); ok && namesRepository(star.X) {
				found["repository-downcast"]++
			}
			if checkJobsRepoAssert {
				if sel, ok := node.X.(*ast.SelectorExpr); ok && isIdent(sel.X, "h") && sel.Sel.Name == "repo" {
					found["repo-type-assert"]++
				}
			}
		case *ast.TypeSwitchStmt:
			ast.Inspect(node.Body, func(c ast.Node) bool {
				if clause, ok := c.(*ast.CaseClause); ok {
					for _, expr := range clause.List {
						if star, ok := expr.(*ast.StarExpr); ok && namesRepository(star.X) {
							found["repository-downcast"]++
						}
					}
				}
				return true
			})
		case *ast.CallExpr:
			if sel, ok := node.Fun.(*ast.SelectorExpr); ok && sel.Sel.Name == "Pool" && len(node.Args) == 0 && !poolOwner {
				found["pool-call"]++
			}
		}
		return true
	})
	return found
}

func namesRepository(expr ast.Expr) bool {
	switch x := expr.(type) {
	case *ast.Ident:
		return x.Name == "Repository"
	case *ast.SelectorExpr:
		return x.Sel.Name == "Repository"
	}
	return false
}

func writeStoreAccessBaseline(t *testing.T, path string, counts map[string]int) {
	t.Helper()
	keys := make([]string, 0, len(counts))
	for key, n := range counts {
		if n > 0 {
			keys = append(keys, key)
		}
	}
	sort.Strings(keys)
	var b strings.Builder
	b.WriteString("# <file>\\t<shortcut> <count>: shrink-only. Move the query behind the store interface and lower the count.\n")
	for _, key := range keys {
		b.WriteString(key + " " + strconv.Itoa(counts[key]) + "\n")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(b.String()), 0o600); err != nil {
		t.Fatal(err)
	}
}
