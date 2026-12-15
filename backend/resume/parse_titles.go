package resume

import (
	"encoding/json"
	"strings"
)

// defaultSectionTitles are the headings templates print when a résumé names
// nothing else; a parsed heading equal to one of these is not worth storing.
var defaultSectionTitles = map[string]string{
	"summary":        "summary",
	"skills":         "skills",
	"experience":     "experience",
	"projects":       "projects",
	"education":      "education",
	"certifications": "certifications",
	"awards":         "awards",
	"publications":   "publications",
	"languages":      "languages",
}

// adoptParsedSectionTitlesOver moves the AI parse's top-level "sectionTitles"
// (the headings the résumé itself prints, such as "Selected Product
// Development") and "sectionOrder" (the order it prints them in) into
// presentation, where templates and exports read them. current is the stored
// mapping before the parse (nil for none): its section titles and order (the
// user's renames and reordering) win, and parsed titles only fill sections
// the user never named.
func adoptParsedSectionTitlesOver(current, raw json.RawMessage) json.RawMessage {
	var mapping map[string]json.RawMessage
	if err := json.Unmarshal(raw, &mapping); err != nil || mapping == nil {
		return raw
	}
	titlesRaw, hasTitles := mapping["sectionTitles"]
	orderRaw, hasOrder := mapping["sectionOrder"]
	if !hasTitles && !hasOrder {
		return raw
	}
	delete(mapping, "sectionTitles")
	delete(mapping, "sectionOrder")
	var parsed map[string]string
	_ = json.Unmarshal(titlesRaw, &parsed)
	var order []string
	_ = json.Unmarshal(orderRaw, &order)

	var presentation map[string]json.RawMessage
	if existing, ok := mapping["presentation"]; ok {
		_ = json.Unmarshal(existing, &presentation)
	}
	if presentation == nil {
		presentation = map[string]json.RawMessage{}
	}
	var stored map[string]json.RawMessage
	if len(current) > 0 {
		var currentMapping map[string]json.RawMessage
		if json.Unmarshal(current, &currentMapping) == nil && currentMapping != nil {
			_ = json.Unmarshal(currentMapping["presentation"], &stored)
		}
	}
	titles := map[string]string{}
	if existing, ok := presentation["sectionTitles"]; ok {
		_ = json.Unmarshal(existing, &titles)
	}
	if titles == nil {
		titles = map[string]string{}
	}
	userTitles := false
	if existing, ok := stored["sectionTitles"]; ok {
		var mine map[string]string
		if json.Unmarshal(existing, &mine) == nil {
			for section, title := range mine {
				if strings.TrimSpace(title) != "" {
					titles[section] = title
					userTitles = true
				}
			}
		}
	}
	added := false
	for section, title := range parsed {
		title = strings.Join(strings.Fields(title), " ")
		def, known := defaultSectionTitles[section]
		if !known || title == "" || strings.EqualFold(title, def) {
			continue
		}
		if _, set := titles[section]; set {
			continue
		}
		titles[section] = title
		added = true
	}
	if added || userTitles {
		if encoded, err := json.Marshal(titles); err == nil {
			presentation["sectionTitles"] = encoded
			added = true
		}
	}
	ordered := false
	if mine, ok := stored["sectionOrder"]; ok && len(mine) > 0 && string(mine) != "null" {
		presentation["sectionOrder"] = mine
		ordered = true
	} else if _, set := presentation["sectionOrder"]; !set {
		if clean := knownSectionOrder(order); len(clean) > 1 {
			if encoded, err := json.Marshal(clean); err == nil {
				presentation["sectionOrder"] = encoded
				ordered = true
			}
		}
	}
	if added || ordered {
		if encoded, err := json.Marshal(presentation); err == nil {
			mapping["presentation"] = encoded
		}
	}
	out, err := json.Marshal(mapping)
	if err != nil {
		return raw
	}
	return out
}

// knownSectionOrder keeps the page-section ids, each once, in the given order.
func knownSectionOrder(order []string) []string {
	known := map[string]bool{
		"summary": true, "skills": true, "experience": true, "projects": true, "education": true,
		"certifications": true, "awards": true, "publications": true, "languages": true,
	}
	out := make([]string, 0, len(order))
	seen := map[string]bool{}
	for _, id := range order {
		id = strings.ToLower(strings.TrimSpace(id))
		if known[id] && !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	return out
}

var allowedParsedTemplates = map[string]bool{
	"classic":       true,
	"classic-serif": true,
	"ivy":           true,
	"compact":       true,
	"executive":     true,
	"modern":        true,
	"minimal":       true,
	"faang":         true,
	"academic":      true,
	"product":       true,
	"editorial":     true,
	"swiss":         true,
	"slate":         true,
	"mono":          true,
	"atlas":         true,
	"horizon":       true,
	"timeline":      true,
	"bold":          true,
	"elegant":       true,
	"cascade":       true,
}

// adoptSuggestedTemplateOver validates the LLM-suggested templateId against the
// clean catalog templates and keeps any explicit template already on current.
func adoptSuggestedTemplateOver(current, raw json.RawMessage) json.RawMessage {
	var mapping map[string]json.RawMessage
	if err := json.Unmarshal(raw, &mapping); err != nil || mapping == nil {
		return raw
	}
	var currentTemplate string
	if len(current) > 0 {
		var currentMapping map[string]json.RawMessage
		if json.Unmarshal(current, &currentMapping) == nil && currentMapping != nil {
			_ = json.Unmarshal(currentMapping["templateId"], &currentTemplate)
		}
	}
	currentTemplate = strings.TrimSpace(strings.ToLower(currentTemplate))
	if currentTemplate != "" && currentTemplate != originalTemplateID {
		if encoded, err := json.Marshal(currentTemplate); err == nil {
			mapping["templateId"] = encoded
		}
	} else {
		var suggested string
		_ = json.Unmarshal(mapping["templateId"], &suggested)
		suggested = strings.TrimSpace(strings.ToLower(suggested))
		if !allowedParsedTemplates[suggested] {
			suggested = "classic"
		}
		if encoded, err := json.Marshal(suggested); err == nil {
			mapping["templateId"] = encoded
		}
	}
	out, err := json.Marshal(mapping)
	if err != nil {
		return raw
	}
	return out
}
