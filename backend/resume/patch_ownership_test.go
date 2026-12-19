package resume

import (
	"bytes"
	"encoding/json"
	"reflect"
	"testing"
)

func TestApplyResumePatchOwnsRetainedSkillMetadata(t *testing.T) {
	original := Mapping{Skills: []Skill{{Name: "Go", Category: "backend", Tags: []string{"go"}, Weight: 0.8}}}
	patched, _, err := ApplyResumePatchOrFullMapping(original,
		json.RawMessage(`{"skills":["Go"],"experiencePatches":[]}`), false)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(patched.Skills, original.Skills) {
		t.Fatalf("retained skill metadata changed: %+v", patched.Skills)
	}
	patched.Skills[0].Tags[0] = "edited-result"
	if got := original.Skills[0].Tags[0]; got != "go" {
		t.Fatalf("editing the result changed the source skill tag to %q", got)
	}
}

func TestApplyFullResumeMappingOwnsSourceFallbacks(t *testing.T) {
	for _, applyDesign := range []bool{false, true} {
		t.Run(map[bool]string{false: "preserve design", true: "apply design"}[applyDesign], func(t *testing.T) {
			scale, bold := 1.1, true
			original := Mapping{
				Contact:    Contact{Name: "Alex Rivera", Email: "alex@example.invalid", Links: []string{"https://example.invalid/alex"}},
				TemplateID: "classic",
				Presentation: &ResumePresentation{
					SectionOrder:      []string{"summary", "skills"},
					HiddenSections:    []string{"awards"},
					SectionAlignments: map[string]string{"summary": "center"},
					SectionTitles:     map[string]string{"summary": "Profile"},
					LockedTargets:     []string{"section:summary"},
					FontScale:         &scale,
					SourceStyle:       &SourceStyle{HeadingBold: &bold, ContactOrder: []string{"email", "links"}},
				},
			}
			before, err := json.Marshal(original)
			if err != nil {
				t.Fatal(err)
			}
			patched, _, err := ApplyResumePatchOrFullMapping(original,
				json.RawMessage(`{"summary":"Rewritten","skills":[],"experience":[]}`), applyDesign)
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(patched.Contact, original.Contact) {
				t.Fatalf("source contact fallback changed: %+v", patched.Contact)
			}
			if !applyDesign {
				expected, err := json.Marshal(Mapping{
					Summary: "Rewritten", Skills: []Skill{}, Experience: []Experience{}, Contact: original.Contact,
					TemplateID: original.TemplateID, Presentation: original.Presentation,
				})
				if err != nil {
					t.Fatal(err)
				}
				actual, err := json.Marshal(patched)
				if err != nil || !bytes.Equal(actual, expected) {
					t.Fatalf("fallback wire payload changed: %s; error: %v", actual, err)
				}
				patched.Presentation.SectionOrder[0] = "edited-result"
				patched.Presentation.HiddenSections[0] = "edited-result"
				patched.Presentation.SectionAlignments["summary"] = "right"
				patched.Presentation.SectionTitles["summary"] = "Edited result"
				patched.Presentation.LockedTargets[0] = "edited-result"
				*patched.Presentation.FontScale = 1.2
				*patched.Presentation.SourceStyle.HeadingBold = false
				patched.Presentation.SourceStyle.ContactOrder[0] = "edited-result"
			}
			patched.Contact.Links[0] = "https://example.invalid/edited"
			after, err := json.Marshal(original)
			if err != nil || !bytes.Equal(after, before) {
				t.Fatalf("editing the result changed the source mapping: %s; error: %v", after, err)
			}
		})
	}
}
