package resume

import (
	"encoding/json"
	"strings"
	"testing"
)

// A non-owner reading a public résumé must not get the sections its owner hid:
// the share link and every rendered copy leave them out.
func TestRedactContactForPublicBlanksHiddenSections(t *testing.T) {
	source := json.RawMessage(`{"contact":{"name":"Jane","email":"jane@example.com"},
		"summary":"private summary","skills":[{"name":"Go"}],
		"projects":[{"name":"Stealth startup","bullets":[]}],
		"presentation":{"hiddenSections":["summary","projects"]}}`)
	out := string(redactContactForPublic(source))
	for _, leak := range []string{"private summary", "Stealth startup", "jane@example.com"} {
		if strings.Contains(out, leak) {
			t.Fatalf("non-owner view leaks %q: %s", leak, out)
		}
	}
	if !strings.Contains(out, `"Go"`) || !strings.Contains(out, `"hiddenSections"`) {
		t.Fatalf("visible content or presentation lost: %s", out)
	}
}

func TestRedactContactForPublicDropsPrivateClientKeys(t *testing.T) {
	source := json.RawMessage(`{"contact":{"name":"Jane"},"summary":"public","draftNotes":"salary floor 180k","presentation":{"futureLayout":{"columns":2}}}`)
	out := string(redactContactForPublic(source))
	if strings.Contains(out, "draftNotes") || strings.Contains(out, "180k") {
		t.Fatalf("non-owner view leaks a private client key: %s", out)
	}
	if !strings.Contains(out, `"public"`) || !strings.Contains(out, `"futureLayout"`) {
		t.Fatalf("public body or presentation lost: %s", out)
	}
}
