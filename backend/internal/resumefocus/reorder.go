// Package resumefocus provides rule-based resume mapping focus reordering
// and local semantic embeddings shared cleanly across job matching and resume
// customization without cross-feature imports.
package resumefocus

import (
	"bytes"
	"encoding/json"
	"sort"
	"strings"
)

// SourceStyle is the uploaded file's design, as the "original" template and
// exports redraw it. Sizes are points; colours are lowercase #rrggbb.
type SourceStyle struct {
	BodyFont         string   `json:"bodyFont,omitempty"`
	BodyFamily       string   `json:"bodyFamily,omitempty"`
	BodySize         float64  `json:"bodySize,omitempty"`
	HeadingFont      string   `json:"headingFont,omitempty"`
	HeadingFamily    string   `json:"headingFamily,omitempty"`
	HeadingSize      float64  `json:"headingSize,omitempty"`
	HeadingCase      string   `json:"headingCase,omitempty"`
	HeadingBold      *bool    `json:"headingBold,omitempty"`
	HeadingColor     string   `json:"headingColor,omitempty"`
	HeadingRule      bool     `json:"headingRule,omitempty"`
	NameFont         string   `json:"nameFont,omitempty"`
	NameFamily       string   `json:"nameFamily,omitempty"`
	NameSize         float64  `json:"nameSize,omitempty"`
	NameColor        string   `json:"nameColor,omitempty"`
	NameCase         string   `json:"nameCase,omitempty"`
	TextColor        string   `json:"textColor,omitempty"`
	MetaColor        string   `json:"metaColor,omitempty"`
	MetaItalic       bool     `json:"metaItalic,omitempty"`
	DateAlign        string   `json:"dateAlign,omitempty"`
	BulletGlyph      string   `json:"bulletGlyph,omitempty"`
	ContactSeparator string   `json:"contactSeparator,omitempty"`
	ContactOrder     []string `json:"contactOrder,omitempty"`
	HeaderAlign      string   `json:"headerAlign,omitempty"`
	MarginInches     float64  `json:"marginInches,omitempty"`
	LineSpacing      float64  `json:"lineSpacing,omitempty"`
	Columns          int      `json:"columns,omitempty"`
	RunningHeader    bool     `json:"runningHeader,omitempty"`
	PageNumbers      bool     `json:"pageNumbers,omitempty"`
}

// Mapping is the structured resume document used for customization.
type Mapping struct {
	Contact        Contact         `json:"contact"`
	Summary        string          `json:"summary"`
	Skills         []Skill         `json:"skills"`
	Experience     []Experience    `json:"experience"`
	Projects       []Project       `json:"projects"`
	Education      []Education     `json:"education"`
	Certifications []Certification `json:"certifications"`
	// Optional extended sections. omitempty keeps legacy résumés (which lack these)
	// and empty ones clean; the AI parser fills them, the rules reorder preserves
	// them, and redaction re-marshals them untouched.
	Awards       []string            `json:"awards,omitempty"`
	Publications []string            `json:"publications,omitempty"`
	Languages    []string            `json:"languages,omitempty"`
	TemplateID   string              `json:"templateId,omitempty"`
	Presentation *ResumePresentation `json:"presentation,omitempty"`
	// Glossary explains the specialist terms on the résumé for its hover cards.
	Glossary []Term `json:"glossary,omitempty"`
}

// Term is one explained term: what it is, and what to ask about it.
type Term struct {
	Term string   `json:"term"`
	What string   `json:"what"`
	Ask  []string `json:"ask,omitempty"`
}

type ResumePresentation struct {
	AccentColor         string            `json:"accentColor,omitempty"`
	TextColor           string            `json:"textColor,omitempty"`
	HeaderAlignment     string            `json:"headerAlignment,omitempty"`
	SectionOrder        []string          `json:"sectionOrder,omitempty"`
	SectionAlignments   map[string]string `json:"sectionAlignments,omitempty"`
	SectionBulletStyles map[string]string `json:"sectionBulletStyles,omitempty"`
	FontFamily          string            `json:"fontFamily,omitempty"`
	FontScale           *float64          `json:"fontScale,omitempty"`
	LineHeight          string            `json:"lineHeight,omitempty"`
	PageMargin          string            `json:"pageMargin,omitempty"`
	SectionSpacing      string            `json:"sectionSpacing,omitempty"`
	HeadingStyle        string            `json:"headingStyle,omitempty"`
	SkillLayout         string            `json:"skillLayout,omitempty"`
	HiddenSections      []string          `json:"hiddenSections,omitempty"`
	SectionTitles       map[string]string `json:"sectionTitles,omitempty"`
	LockedTargets       []string          `json:"lockedTargets,omitempty"`
	// SourceStyle is the uploaded file's own design, which the "original"
	// template redraws; other templates carry it untouched.
	SourceStyle *SourceStyle `json:"sourceStyle,omitempty"`
}

type Contact struct {
	Name string `json:"name"`
	// Headline is the title under the name ("Senior Software Engineer");
	// Tagline the focus line under it ("Java Full Stack | React | AWS").
	Headline string   `json:"headline,omitempty"`
	Tagline  string   `json:"tagline,omitempty"`
	Email    string   `json:"email"`
	Phone    string   `json:"phone"`
	Location string   `json:"location"`
	Links    []string `json:"links"`
}

type Skill struct {
	Name     string   `json:"name"`
	Category string   `json:"category"`
	Tags     []string `json:"tags"`
	Weight   float64  `json:"weight"`
}

// UnmarshalJSON accepts either the structured object form or a bare string ("Go"),
// so résumés containing plain string skills unmarshal cleanly.
func (s *Skill) UnmarshalJSON(b []byte) error {
	var str string
	if err := json.Unmarshal(b, &str); err == nil {
		s.Name = str
		return nil
	}
	type alias Skill
	var a alias
	if err := json.Unmarshal(b, &a); err != nil {
		return err
	}
	*s = Skill(a)
	return nil
}

type Bullet struct {
	Text string   `json:"text"`
	Tags []string `json:"tags"`
}

// UnmarshalJSON accepts either the structured object form or a bare string,
// so résumés containing plain string bullets unmarshal cleanly.
func (bullet *Bullet) UnmarshalJSON(b []byte) error {
	var str string
	if err := json.Unmarshal(b, &str); err == nil {
		bullet.Text = str
		return nil
	}
	type alias Bullet
	var a alias
	if err := json.Unmarshal(b, &a); err != nil {
		return err
	}
	*bullet = Bullet(a)
	return nil
}

type Experience struct {
	Company  string   `json:"company"`
	Role     string   `json:"role"`
	Location string   `json:"location,omitempty"`
	Start    string   `json:"start"`
	End      string   `json:"end"`
	Current  bool     `json:"current,omitempty"`
	Bullets  []Bullet `json:"bullets"`
}

type Project struct {
	Name string `json:"name"`
	// Role is the line beside the name ("Independent Product Development").
	Role    string   `json:"role,omitempty"`
	Link    string   `json:"link,omitempty"`
	Tags    []string `json:"tags"`
	Bullets []Bullet `json:"bullets"`
}

type Education struct {
	School   string `json:"school"`
	Degree   string `json:"degree"`
	Location string `json:"location,omitempty"`
	Start    string `json:"start"`
	End      string `json:"end"`
	Details  string `json:"details"`
}

// Certification is a structured credential.
type Certification struct {
	Name   string `json:"name"`
	Issuer string `json:"issuer,omitempty"`
	Date   string `json:"date,omitempty"`
	URL    string `json:"url,omitempty"`
}

// UnmarshalJSON accepts either the structured object form or a legacy bare
// string ("AWS Certified"), so résumés stored before this upgrade keep loading.
// Any write path re-marshals them in the structured form, so the data heals itself.
func (c *Certification) UnmarshalJSON(b []byte) error {
	var s string
	if err := json.Unmarshal(b, &s); err == nil {
		c.Name = s
		return nil
	}
	// alias avoids recursing back into this method.
	type alias Certification
	var a alias
	if err := json.Unmarshal(b, &a); err != nil {
		return err
	}
	*c = Certification(a)
	return nil
}

// Display renders the credential as a single human-readable line.
func (c Certification) Display() string {
	var parts []string
	for _, s := range []string{c.Name, c.Issuer, c.Date} {
		if t := strings.TrimSpace(s); t != "" {
			parts = append(parts, t)
		}
	}
	return strings.Join(parts, " - ")
}

// PreservePresentationMetadata copies UI-owned presentation fields from a
// source mapping onto an AI-produced mapping without overwriting any explicit
// values in the AI output.
func PreservePresentationMetadata(src, out json.RawMessage) json.RawMessage {
	var from map[string]json.RawMessage
	if err := json.Unmarshal(src, &from); err != nil {
		return out
	}
	var m map[string]json.RawMessage
	if err := json.Unmarshal(out, &m); err != nil {
		return out
	}
	if m == nil {
		return out
	}
	changed := false
	if value, ok := from["templateId"]; ok {
		existing, exists := m["templateId"]
		var outputTemplateID *string
		if !exists || json.Unmarshal(existing, &outputTemplateID) != nil || outputTemplateID == nil ||
			strings.TrimSpace(*outputTemplateID) == "" {
			m["templateId"] = value
			changed = true
		}
	}
	if value, ok := from["glossary"]; ok {
		if _, exists := m["glossary"]; !exists {
			m["glossary"] = value
			changed = true
		}
	}
	if value, ok := from["presentation"]; ok {
		existing, exists := m["presentation"]
		if !exists {
			m["presentation"] = value
			changed = true
		} else {
			var sourceFields, outputFields map[string]json.RawMessage
			sourceOK := json.Unmarshal(value, &sourceFields) == nil && sourceFields != nil
			outputOK := json.Unmarshal(existing, &outputFields) == nil && outputFields != nil
			if sourceOK && !outputOK {
				m["presentation"] = value
				changed = true
			} else if sourceOK {
				if mergeMissingJSONFields(sourceFields, outputFields) {
					mergedPresentation, err := json.Marshal(outputFields)
					if err == nil {
						m["presentation"] = mergedPresentation
						changed = true
					}
				}
			}
		}
	}
	if !changed {
		return out
	}
	merged, err := json.Marshal(m)
	if err != nil {
		return out
	}
	return merged
}

func mergeMissingJSONFields(source, output map[string]json.RawMessage) bool {
	changed := false
	for key, sourceValue := range source {
		outputValue, exists := output[key]
		if !exists || bytes.Equal(bytes.TrimSpace(outputValue), []byte("null")) {
			output[key] = sourceValue
			changed = true
			continue
		}

		var sourceObject, outputObject map[string]json.RawMessage
		if json.Unmarshal(sourceValue, &sourceObject) != nil ||
			json.Unmarshal(outputValue, &outputObject) != nil ||
			sourceObject == nil || outputObject == nil {
			continue
		}
		if mergeMissingJSONFields(sourceObject, outputObject) {
			merged, err := json.Marshal(outputObject)
			if err == nil {
				output[key] = merged
				changed = true
			}
		}
	}
	return changed
}

// ReorderMappingForFocus applies rule-based emphasis for a focus keyword.
func ReorderMappingForFocus(mapping json.RawMessage, focus string) (json.RawMessage, error) {
	var m Mapping
	if err := json.Unmarshal(mapping, &m); err != nil {
		return nil, err
	}
	focus = strings.ToLower(strings.TrimSpace(focus))
	if focus == "" {
		return mapping, nil
	}

	rank := func(s Skill) float64 { return s.Weight + tagScore(s.Tags, s.Name, focus)*2 }
	sort.SliceStable(m.Skills, func(i, j int) bool { return rank(m.Skills[i]) > rank(m.Skills[j]) })

	for i := range m.Experience {
		sort.SliceStable(m.Experience[i].Bullets, func(a, b int) bool {
			return bulletScore(m.Experience[i].Bullets[a], focus) > bulletScore(m.Experience[i].Bullets[b], focus)
		})
	}
	sort.SliceStable(m.Experience, func(i, j int) bool {
		return expScore(m.Experience[i], focus) > expScore(m.Experience[j], focus)
	})

	for i := range m.Projects {
		sort.SliceStable(m.Projects[i].Bullets, func(a, b int) bool {
			return bulletScore(m.Projects[i].Bullets[a], focus) > bulletScore(m.Projects[i].Bullets[b], focus)
		})
	}
	sort.SliceStable(m.Projects, func(i, j int) bool {
		return projectScore(m.Projects[i], focus) > projectScore(m.Projects[j], focus)
	})

	out, err := json.Marshal(m)
	if err != nil {
		return nil, err
	}
	return PreservePresentationMetadata(mapping, out), nil
}

func tagScore(tags []string, name, focus string) float64 {
	score := 0.0
	lowerName := strings.ToLower(name)
	if strings.Contains(lowerName, focus) {
		score += 2
	}
	for _, t := range tags {
		lt := strings.ToLower(t)
		if lt == focus || strings.Contains(lt, focus) {
			score += 3
		}
	}
	return score
}

func bulletScore(b Bullet, focus string) float64 {
	score := 0.0
	lt := strings.ToLower(b.Text)
	if strings.Contains(lt, focus) {
		score += 2
	}
	for _, t := range b.Tags {
		tag := strings.ToLower(t)
		if tag == focus || strings.Contains(tag, focus) {
			score += 3
		}
	}
	return score
}

func expScore(e Experience, focus string) float64 {
	score := 0.0
	if strings.Contains(strings.ToLower(e.Role), focus) {
		score += 2
	}
	for _, b := range e.Bullets {
		score += bulletScore(b, focus)
	}
	return score
}

func projectScore(p Project, focus string) float64 {
	score := 0.0
	if strings.Contains(strings.ToLower(p.Name), focus) {
		score += 2
	}
	for _, t := range p.Tags {
		if strings.Contains(strings.ToLower(t), focus) {
			score += 2
		}
	}
	for _, b := range p.Bullets {
		score += bulletScore(b, focus)
	}
	return score
}
