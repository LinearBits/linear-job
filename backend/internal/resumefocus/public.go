package resumefocus

import (
	"encoding/json"
	"reflect"
	"strings"
)

var publicMappingKeys = func() map[string]bool {
	keys := map[string]bool{}
	t := reflect.TypeFor[Mapping]()
	for i := range t.NumField() {
		name, _, _ := strings.Cut(t.Field(i).Tag.Get("json"), ",")
		if name != "" && name != "-" {
			keys[name] = true
		}
	}
	return keys
}()

// hiddenSectionBlanks is the empty value each hideable body section takes.
var hiddenSectionBlanks = map[string]json.RawMessage{
	"summary": json.RawMessage(`""`), "skills": json.RawMessage(`[]`),
	"experience": json.RawMessage(`[]`), "projects": json.RawMessage(`[]`),
	"education": json.RawMessage(`[]`), "certifications": json.RawMessage(`[]`),
	"awards": json.RawMessage(`[]`), "publications": json.RawMessage(`[]`),
	"languages": json.RawMessage(`[]`),
}

// KeepPublicSections leaves only what someone other than the owner may read:
// the résumé's own fields (a client may store private keys beside them) minus
// the sections the owner hid. Contact details are left as they are.
func KeepPublicSections(document map[string]json.RawMessage) {
	for key := range document {
		if !publicMappingKeys[key] {
			delete(document, key)
		}
	}
	blankHiddenSections(document)
	pruneGlossary(document)
}

// PublicMapping is KeepPublicSections applied to an encoded mapping. A mapping
// that does not decode becomes an empty object rather than passing through.
func PublicMapping(mapping json.RawMessage) json.RawMessage {
	var document map[string]json.RawMessage
	if err := json.Unmarshal(mapping, &document); err != nil || document == nil {
		return json.RawMessage(`{}`)
	}
	KeepPublicSections(document)
	out, err := json.Marshal(document)
	if err != nil {
		return json.RawMessage(`{}`)
	}
	return out
}

// blankHiddenSections empties the sections presentation.hiddenSections names.
// Every rendered copy and the share link leave them out.
func blankHiddenSections(document map[string]json.RawMessage) {
	var presentation struct {
		HiddenSections []string `json:"hiddenSections"`
	}
	if raw, ok := document["presentation"]; !ok || json.Unmarshal(raw, &presentation) != nil {
		return
	}
	for _, section := range presentation.HiddenSections {
		if blank, ok := hiddenSectionBlanks[section]; ok {
			if _, present := document[section]; present {
				document[section] = blank
			}
		}
	}
}
