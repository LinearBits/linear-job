package resumefocus

import (
	"encoding/json"
	"maps"
	"slices"
	"testing"
)

func TestReorderMappingForFocus_pythonSkillFirst(t *testing.T) {
	scale := 1.15
	mapping := Mapping{
		Contact:    Contact{Name: "Test"},
		TemplateID: "modern",
		Presentation: &ResumePresentation{
			AccentColor:       "#2563eb",
			TextColor:         "#111827",
			HeaderAlignment:   "center",
			SectionOrder:      []string{"summary", "experience", "skills"},
			SectionAlignments: map[string]string{"summary": "center", "skills": "left"},
			FontFamily:        "serif",
			FontScale:         &scale,
			LineHeight:        "relaxed",
			PageMargin:        "wide",
			SectionSpacing:    "airy",
			HeadingStyle:      "accent",
			HiddenSections:    []string{"projects"},
			SectionTitles:     map[string]string{"experience": "Career"},
			LockedTargets:     []string{"section:experience"},
		},
		Skills: []Skill{
			{Name: "Java", Tags: []string{"java"}, Weight: 1},
			{Name: "Python", Tags: []string{"python"}, Weight: 1},
			{Name: "Go", Tags: []string{"go"}, Weight: 1},
		},
		Experience: []Experience{
			{
				Company: "A",
				Role:    "Engineer",
				Bullets: []Bullet{
					{Text: "Built Java services", Tags: []string{"java"}},
					{Text: "Led Python ML pipeline", Tags: []string{"python", "ml"}},
				},
			},
		},
	}
	raw, err := json.Marshal(mapping)
	if err != nil {
		t.Fatal(err)
	}

	out, err := ReorderMappingForFocus(raw, "python")
	if err != nil {
		t.Fatal(err)
	}
	var result Mapping
	if err := json.Unmarshal(out, &result); err != nil {
		t.Fatal(err)
	}

	if result.Skills[0].Name != "Python" {
		t.Fatalf("expected Python skill first, got %q", result.Skills[0].Name)
	}
	if result.Experience[0].Bullets[0].Text != "Led Python ML pipeline" {
		t.Fatalf("expected python bullet first, got %q", result.Experience[0].Bullets[0].Text)
	}
	if result.TemplateID != mapping.TemplateID ||
		result.Presentation == nil ||
		result.Presentation.AccentColor != mapping.Presentation.AccentColor ||
		result.Presentation.TextColor != mapping.Presentation.TextColor ||
		result.Presentation.HeaderAlignment != mapping.Presentation.HeaderAlignment ||
		!slices.Equal(result.Presentation.SectionOrder, mapping.Presentation.SectionOrder) ||
		!maps.Equal(result.Presentation.SectionAlignments, mapping.Presentation.SectionAlignments) ||
		result.Presentation.FontFamily != mapping.Presentation.FontFamily ||
		result.Presentation.FontScale == nil || *result.Presentation.FontScale != scale ||
		result.Presentation.LineHeight != mapping.Presentation.LineHeight ||
		result.Presentation.PageMargin != mapping.Presentation.PageMargin ||
		result.Presentation.SectionSpacing != mapping.Presentation.SectionSpacing ||
		result.Presentation.HeadingStyle != mapping.Presentation.HeadingStyle ||
		!slices.Equal(result.Presentation.HiddenSections, mapping.Presentation.HiddenSections) ||
		!maps.Equal(result.Presentation.SectionTitles, mapping.Presentation.SectionTitles) ||
		!slices.Equal(result.Presentation.LockedTargets, mapping.Presentation.LockedTargets) {
		t.Fatalf("presentation metadata changed: %+v", result)
	}
}

func TestReorderMappingForFocus_emptyFocusNoChange(t *testing.T) {
	raw := json.RawMessage(`{"contact":{},"summary":"","skills":[],"experience":[],"projects":[],"education":[],"certifications":[]}`)
	out, err := ReorderMappingForFocus(raw, "  ")
	if err != nil {
		t.Fatal(err)
	}
	if string(out) != string(raw) {
		t.Fatalf("expected unchanged mapping for empty focus")
	}
}

func TestReorderMappingForFocusPreservesUnknownPresentationMetadata(t *testing.T) {
	raw := json.RawMessage(`{
		"contact":{"name":"Test"},
		"skills":[
			{"name":"Go","tags":["go"],"weight":1},
			{"name":"Python","tags":["python"],"weight":1}
		],
		"experience":[],
		"projects":[],
		"education":[],
		"certifications":[],
		"presentation":{
			"futureLayout":{"columns":2,"grid":{"gap":12}}
		}
	}`)

	out, err := ReorderMappingForFocus(raw, "python")
	if err != nil {
		t.Fatal(err)
	}
	var result struct {
		Skills       []Skill `json:"skills"`
		Presentation struct {
			FutureLayout struct {
				Columns int `json:"columns"`
				Grid    struct {
					Gap int `json:"gap"`
				} `json:"grid"`
			} `json:"futureLayout"`
		} `json:"presentation"`
	}
	if err := json.Unmarshal(out, &result); err != nil {
		t.Fatal(err)
	}
	if result.Skills[0].Name != "Python" {
		t.Fatalf("rules customization was not applied: %+v", result.Skills)
	}
	if result.Presentation.FutureLayout.Columns != 2 || result.Presentation.FutureLayout.Grid.Gap != 12 {
		t.Fatalf("unknown presentation metadata changed: %+v", result.Presentation.FutureLayout)
	}
}

func TestReorderForFocusKeepsStoredWeights(t *testing.T) {
	src, _ := json.Marshal(Mapping{Skills: []Skill{
		{Name: "Java", Tags: []string{"java"}, Weight: 1},
		{Name: "Go", Tags: []string{"go"}, Weight: 1},
	}})
	out := json.RawMessage(src)
	for range 3 {
		var err error
		if out, err = ReorderMappingForFocus(out, "go"); err != nil {
			t.Fatal(err)
		}
	}
	var m Mapping
	if err := json.Unmarshal(out, &m); err != nil {
		t.Fatal(err)
	}
	if m.Skills[0].Name != "Go" || m.Skills[0].Weight != 1 || m.Skills[1].Weight != 1 {
		t.Fatalf("focus should reorder without inflating saved weights: %+v", m.Skills)
	}
}
