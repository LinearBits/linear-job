package resume

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"

	"github.com/LinearBits/linear-job/internal/resumefocus"
)

// ResumeVariantPatch stores only the content sections that differ from the
// parent base résumé. Contact details, templateId, presentation, and untouched
// sections are omitted so updates to the base résumé propagate cleanly and
// variant rows stay small.
type ResumeVariantPatch struct {
	Version        int                          `json:"v"`
	Summary        *string                      `json:"summary,omitempty"`
	Skills         *[]resumefocus.Skill         `json:"skills,omitempty"`
	Experience     *[]resumefocus.Experience    `json:"experience,omitempty"`
	Projects       *[]resumefocus.Project       `json:"projects,omitempty"`
	Education      *[]resumefocus.Education     `json:"education,omitempty"`
	Certifications *[]resumefocus.Certification `json:"certifications,omitempty"`
	Awards         *[]string                    `json:"awards,omitempty"`
	Publications   *[]string                    `json:"publications,omitempty"`
	Languages      *[]string                    `json:"languages,omitempty"`
	Contact        *resumefocus.Contact         `json:"contact,omitempty"`
}

func sha256HexBytes(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func sha256HexJSON(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		return ""
	}
	return sha256HexBytes(b)
}

// extractResumeStructure splits a mapping JSON into its template/presentation
// metadata and canonical section/content hashes. contentHash excludes contact,
// templateId, and presentation so changing styling or contact info never busts
// tailoring caches or cross-job reuse.
func extractResumeStructure(raw json.RawMessage) (templateID string, presentation json.RawMessage, contentHash string, sectionHashes map[string]string) {
	templateID = "classic"
	presentation = json.RawMessage(`{}`)
	sectionHashes = map[string]string{}
	if len(raw) == 0 || !json.Valid(raw) {
		return templateID, presentation, "", sectionHashes
	}
	var m Mapping
	if err := json.Unmarshal(raw, &m); err != nil {
		return templateID, presentation, "", sectionHashes
	}
	if tid := strings.TrimSpace(m.TemplateID); tid != "" {
		templateID = tid
	}
	// Preserve unknown/future presentation keys by pulling the raw JSON field.
	var top map[string]json.RawMessage
	if err := json.Unmarshal(raw, &top); err == nil {
		if rawPres, ok := top["presentation"]; ok && len(rawPres) > 0 && string(rawPres) != "null" && isJSONObject(rawPres) {
			presentation = rawPres
		}
	}
	sectionHashes["contact"] = sha256HexJSON(m.Contact)
	sectionHashes["headline"] = sha256HexJSON(struct {
		Headline string `json:"headline"`
		Tagline  string `json:"tagline"`
	}{Headline: m.Contact.Headline, Tagline: m.Contact.Tagline})
	sectionHashes["summary"] = sha256HexJSON(m.Summary)
	sectionHashes["skills"] = sha256HexJSON(m.Skills)
	sectionHashes["experience"] = sha256HexJSON(m.Experience)
	sectionHashes["projects"] = sha256HexJSON(m.Projects)
	sectionHashes["education"] = sha256HexJSON(m.Education)
	sectionHashes["certifications"] = sha256HexJSON(m.Certifications)
	sectionHashes["awards"] = sha256HexJSON(m.Awards)
	sectionHashes["publications"] = sha256HexJSON(m.Publications)
	sectionHashes["languages"] = sha256HexJSON(m.Languages)

	evidence := map[string]any{
		"summary":        m.Summary,
		"skills":         m.Skills,
		"experience":     m.Experience,
		"projects":       m.Projects,
		"education":      m.Education,
		"certifications": m.Certifications,
		"awards":         m.Awards,
		"publications":   m.Publications,
		"languages":      m.Languages,
	}
	contentHash = sha256HexJSON(evidence)
	return templateID, presentation, contentHash, sectionHashes
}

// computeVariantPatch computes a minimal section-level delta from baseRaw to
// tailoredRaw. Contact is included only when it actually changed (e.g. a
// translated résumé). Template and presentation metadata are stored separately
// on resume_variants so inheritance works cleanly.
func computeVariantPatch(baseRaw, tailoredRaw json.RawMessage) json.RawMessage {
	var base, tailored Mapping
	if err := json.Unmarshal(baseRaw, &base); err != nil {
		return nil
	}
	if err := json.Unmarshal(tailoredRaw, &tailored); err != nil {
		return nil
	}
	patch := ResumeVariantPatch{Version: 1}
	if sha256HexJSON(base.Summary) != sha256HexJSON(tailored.Summary) {
		s := tailored.Summary
		patch.Summary = &s
	}
	if sha256HexJSON(base.Skills) != sha256HexJSON(tailored.Skills) {
		sk := tailored.Skills
		if sk == nil {
			sk = []resumefocus.Skill{}
		}
		patch.Skills = &sk
	}
	if sha256HexJSON(base.Experience) != sha256HexJSON(tailored.Experience) {
		ex := tailored.Experience
		if ex == nil {
			ex = []resumefocus.Experience{}
		}
		patch.Experience = &ex
	}
	if sha256HexJSON(base.Projects) != sha256HexJSON(tailored.Projects) {
		pr := tailored.Projects
		if pr == nil {
			pr = []resumefocus.Project{}
		}
		patch.Projects = &pr
	}
	if sha256HexJSON(base.Education) != sha256HexJSON(tailored.Education) {
		ed := tailored.Education
		if ed == nil {
			ed = []resumefocus.Education{}
		}
		patch.Education = &ed
	}
	if sha256HexJSON(base.Certifications) != sha256HexJSON(tailored.Certifications) {
		ce := tailored.Certifications
		if ce == nil {
			ce = []resumefocus.Certification{}
		}
		patch.Certifications = &ce
	}
	if sha256HexJSON(base.Awards) != sha256HexJSON(tailored.Awards) {
		aw := tailored.Awards
		if aw == nil {
			aw = []string{}
		}
		patch.Awards = &aw
	}
	if sha256HexJSON(base.Publications) != sha256HexJSON(tailored.Publications) {
		pu := tailored.Publications
		if pu == nil {
			pu = []string{}
		}
		patch.Publications = &pu
	}
	if sha256HexJSON(base.Languages) != sha256HexJSON(tailored.Languages) {
		la := tailored.Languages
		if la == nil {
			la = []string{}
		}
		patch.Languages = &la
	}
	if sha256HexJSON(base.Contact) != sha256HexJSON(tailored.Contact) {
		co := tailored.Contact
		patch.Contact = &co
	}
	encoded, err := json.Marshal(patch)
	if err != nil {
		return nil
	}
	return json.RawMessage(encoded)
}

func isJSONObject(raw json.RawMessage) bool {
	trimmed := strings.TrimSpace(string(raw))
	return len(trimmed) >= 2 && trimmed[0] == '{' && trimmed[len(trimmed)-1] == '}' && json.Valid(raw)
}

func resolveRawMappingObject(raw json.RawMessage) map[string]json.RawMessage {
	if len(raw) == 0 || !isJSONObject(raw) {
		return nil
	}
	var out map[string]json.RawMessage
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil
	}
	return out
}

// resolveVariantMapping layers a delta patch and optional template/presentation
// override on top of the parent base résumé mapping while preserving unknown/future
// keys inside both mapping and presentation. Legacy materialized rows keep their
// own mapping content while still honoring template/presentation inheritance when
// templateID is empty and presentation is nil.
func resolveVariantMapping(
	baseRaw json.RawMessage,
	variantMapping json.RawMessage,
	patchRaw json.RawMessage,
	variantTemplateID string,
	variantPresentation json.RawMessage,
	isLegacy bool,
) json.RawMessage {
	baseObj := resolveRawMappingObject(baseRaw)
	hasBase := baseObj != nil

	var out map[string]json.RawMessage
	if !isLegacy && hasBase && len(patchRaw) > 0 && string(patchRaw) != "null" {
		out = make(map[string]json.RawMessage, len(baseObj)+4)
		for k, v := range baseObj {
			out[k] = v
		}
		var patchObj map[string]json.RawMessage
		var patchMeta struct {
			Version int `json:"v"`
		}
		if err := json.Unmarshal(patchRaw, &patchMeta); err == nil && patchMeta.Version == 1 && json.Unmarshal(patchRaw, &patchObj) == nil {
			for k, v := range patchObj {
				if k == "v" {
					continue
				}
				out[k] = v
			}
		} else if varObj := resolveRawMappingObject(variantMapping); varObj != nil {
			out = varObj
		}
	} else if varObj := resolveRawMappingObject(variantMapping); varObj != nil {
		out = varObj
	} else if hasBase {
		out = make(map[string]json.RawMessage, len(baseObj)+4)
		for k, v := range baseObj {
			out[k] = v
		}
	} else {
		return variantMapping
	}

	// Template & presentation resolution: empty/nil inherits the base résumé's look.
	if tid := strings.TrimSpace(variantTemplateID); tid != "" {
		if encoded, err := json.Marshal(tid); err == nil {
			out["templateId"] = encoded
		}
	} else if hasBase {
		if baseTID, ok := baseObj["templateId"]; ok {
			out["templateId"] = baseTID
		} else {
			delete(out, "templateId")
		}
	}
	if len(variantPresentation) > 0 && string(variantPresentation) != "null" && isJSONObject(variantPresentation) {
		out["presentation"] = variantPresentation
	} else if hasBase {
		if basePres, ok := baseObj["presentation"]; ok {
			out["presentation"] = basePres
		} else {
			delete(out, "presentation")
		}
	}

	encoded, err := json.Marshal(out)
	if err != nil {
		return variantMapping
	}
	return json.RawMessage(encoded)
}

// applyPresentationToMapping replaces templateId and presentation on a mapping
// JSON without altering any career content or dropping unknown/future fields.
func applyPresentationToMapping(raw json.RawMessage, templateID string, presentation json.RawMessage) (json.RawMessage, error) {
	obj := resolveRawMappingObject(raw)
	if obj == nil {
		var m Mapping
		if err := json.Unmarshal(raw, &m); err != nil {
			return nil, err
		}
		encoded, err := json.Marshal(m)
		if err != nil {
			return nil, err
		}
		obj = resolveRawMappingObject(encoded)
	}
	if tid := strings.TrimSpace(templateID); tid != "" {
		encoded, err := json.Marshal(tid)
		if err != nil {
			return nil, err
		}
		obj["templateId"] = encoded
	}
	if len(presentation) > 0 && string(presentation) != "null" {
		if !isJSONObject(presentation) {
			return nil, errors.New("presentation must be a JSON object")
		}
		obj["presentation"] = presentation
	}
	return json.Marshal(obj)
}
