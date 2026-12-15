package resumefocus

import (
	"encoding/json"
	"testing"
)

func TestPublicMappingDropsHiddenSectionsAndPrivateKeys(t *testing.T) {
	in := json.RawMessage(`{
		"contact": {"name": "Ada", "email": "ada@example.test"},
		"summary": "Builds compilers",
		"experience": [{"company": "Acme"}],
		"presentation": {"hiddenSections": ["experience"]},
		"clientDraftNotes": "private"
	}`)
	var out map[string]json.RawMessage
	if err := json.Unmarshal(PublicMapping(in), &out); err != nil {
		t.Fatal(err)
	}
	if _, ok := out["clientDraftNotes"]; ok {
		t.Error("a private client key reached the public copy")
	}
	if string(out["experience"]) != "[]" {
		t.Errorf("hidden experience = %s, want []", out["experience"])
	}
	if string(out["summary"]) != `"Builds compilers"` {
		t.Errorf("visible summary changed: %s", out["summary"])
	}
	var contact map[string]string
	if err := json.Unmarshal(out["contact"], &contact); err != nil || contact["email"] != "ada@example.test" {
		t.Errorf("contact should be kept for a chosen recipient: %s", out["contact"])
	}
	if got := string(PublicMapping(json.RawMessage(`not json`))); got != "{}" {
		t.Errorf("undecodable mapping = %s, want {}", got)
	}
}
