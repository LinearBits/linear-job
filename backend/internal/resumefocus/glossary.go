package resumefocus

import (
	"encoding/json"
	"strings"

	"github.com/LinearBits/linear-bits/shared/resumeread"
)

// pruneGlossary keeps the terms the document still prints. An explanation of
// something in a hidden section would tell a reader what the owner hid.
func pruneGlossary(document map[string]json.RawMessage) {
	raw, ok := document["glossary"]
	if !ok {
		return
	}
	delete(document, "glossary")
	var terms []Term
	if json.Unmarshal(raw, &terms) != nil {
		return
	}
	var printed strings.Builder
	for key, section := range document {
		var value any
		if key != "presentation" && key != "templateId" && json.Unmarshal(section, &value) == nil {
			writeStrings(&printed, value)
		}
	}
	kept := make([]Term, 0, len(terms))
	for _, term := range terms {
		if resumeread.Mentions(printed.String(), term.Term) {
			kept = append(kept, term)
		}
	}
	if len(kept) == 0 {
		return
	}
	if encoded, err := json.Marshal(kept); err == nil {
		document["glossary"] = encoded
	}
}

func writeStrings(b *strings.Builder, value any) {
	switch value := value.(type) {
	case string:
		b.WriteString(value)
		b.WriteByte('\n')
	case []any:
		for _, item := range value {
			writeStrings(b, item)
		}
	case map[string]any:
		for _, item := range value {
			writeStrings(b, item)
		}
	}
}
