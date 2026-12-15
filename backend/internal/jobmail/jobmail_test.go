package jobmail

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"path/filepath"
	"strings"
	"testing"

	"github.com/LinearBits/linear-bits/shared/mail"
)

func TestCandidateLetterPreservesWordsWithoutMarketing(t *testing.T) {
	body := "Hello <team>,\n\nA & B\nThank you, Ada"
	page := CandidateLetterHTML(body)
	if strings.Contains(page, "<team>") || strings.Contains(page, "LinearBits team") || strings.Contains(page, "Practice problem") {
		t.Fatal("candidate words were not escaped or marketing was added")
	}
	if !strings.Contains(page, "Hello &lt;team&gt;") || !strings.Contains(page, "A &amp; B") {
		t.Fatal("candidate text missing")
	}
}

func TestEveryJobsMessageRendersItsSample(t *testing.T) {
	registered := map[string]bool{}
	for _, msg := range mail.Messages() {
		registered[msg.ID] = true
	}
	for _, msg := range messages() {
		if !registered[msg.ID] {
			t.Errorf("%s is not registered with the host catalog", msg.ID)
		}
		if !strings.HasPrefix(msg.SourcePath, "linear-job-oss/backend/") {
			t.Errorf("%s: source %q is not a Jobs file", msg.ID, msg.SourcePath)
		}
		if _, err := mail.RenderMessageSample(msg.ID); err != nil {
			t.Errorf("%s: %v", msg.ID, err)
		}
	}
}

// Every Jobs file that sends mail must be reviewable from Admin Templates.
func TestCatalogCoversJobsMailOwners(t *testing.T) {
	sources := map[string]bool{}
	for _, spec := range mail.Messages() {
		sources[spec.SourcePath] = true
	}
	carriers := map[string]bool{
		"linear-job-oss/backend/notify/worker.go":            true,
		"linear-job-oss/backend/internal/jobmail/jobmail.go": true,
	}
	methods := map[string]bool{"SendNotification": true, "SendFrom": true, "SendPlain": true, "SendPlainReplyTo": true, "SendRaw": true, "SendTemplate": true, "SendPasswordReset": true, "SendAccountActivation": true, "SendCompInvitation": true, "SendCompGranted": true, "SendSavedSearchDigest": true, "SendVerificationCode": true, "SendPlatformReport": true}
	const backend = "../.."
	err := filepath.WalkDir(backend, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() && (d.Name() == "bin" || d.Name() == "node_modules") {
			return filepath.SkipDir
		}
		if d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		file, err := parser.ParseFile(token.NewFileSet(), path, nil, parser.SkipObjectResolution)
		if err != nil {
			return err
		}
		relative, err := filepath.Rel(backend, path)
		if err != nil {
			return err
		}
		relative = "linear-job-oss/backend/" + filepath.ToSlash(relative)
		ast.Inspect(file, func(node ast.Node) bool {
			call, ok := node.(*ast.CallExpr)
			if !ok {
				return true
			}
			selector, ok := call.Fun.(*ast.SelectorExpr)
			if !ok || !methods[selector.Sel.Name] {
				return true
			}
			if !sources[relative] && !carriers[relative] {
				t.Errorf("outbound owner %s (%s) has no catalog message", relative, selector.Sel.Name)
			}
			return true
		})
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}
