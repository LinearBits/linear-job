package resume

import (
	"encoding/json"
	"testing"
)

func mustMapping(t *testing.T, m Mapping) json.RawMessage {
	t.Helper()
	raw, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func TestDiagnosticsFromMappingReportsEveryRequiredFieldMissingWhenEmpty(t *testing.T) {
	diag := diagnosticsFromMapping(mustMapping(t, Mapping{}))

	if diag.Confidence != 0 {
		t.Fatalf("confidence = %v, want 0 for an empty mapping", diag.Confidence)
	}
	if len(diag.RecognizedSections) != 0 {
		t.Fatalf("recognizedSections = %v, want none", diag.RecognizedSections)
	}
	if len(diag.MissingFields) != len(requiredDiagnosticFields) {
		t.Fatalf("missingFields = %v, want all %d required fields", diag.MissingFields, len(requiredDiagnosticFields))
	}
}

// Unparseable input must still produce a usable document rather than an error:
// diagnostics are decoration on top of the mapping, never a load-blocker.
func TestDiagnosticsFromMappingToleratesGarbage(t *testing.T) {
	diag := diagnosticsFromMapping(json.RawMessage(`not json at all`))

	if len(diag.MissingFields) != len(requiredDiagnosticFields) {
		t.Fatalf("missingFields = %v, want all required fields", diag.MissingFields)
	}
	if diag.Metrics == nil || diag.Warnings == nil || diag.RecognizedSections == nil {
		t.Fatal("slices and maps must be non-nil so the JSON encodes as [] / {} rather than null")
	}
}

func TestDiagnosticsFromMappingScoresCompleteResumeHighAndCapsAtOne(t *testing.T) {
	complete := Mapping{
		Contact: Contact{
			Name: "Maya Chen", Email: "maya@example.test",
			Phone: "+1 555 0100", Location: "Berlin", Links: []string{"https://example.test"},
		},
		Summary:        "Staff engineer focused on developer platforms.",
		Skills:         []Skill{{Name: "Go"}, {Name: "TypeScript"}},
		Experience:     []Experience{{Company: "Northstar", Role: "Staff Engineer"}},
		Education:      []Education{{School: "TU Berlin", Degree: "BSc"}},
		Projects:       []Project{{Name: "linear-pad"}},
		Certifications: []Certification{{Name: "CKA"}},
		Languages:      []string{"English"},
	}

	diag := diagnosticsFromMapping(mustMapping(t, complete))

	if diag.Confidence <= 0.9 {
		t.Fatalf("confidence = %v, want > 0.9 for a complete resume", diag.Confidence)
	}
	if diag.Confidence > 1 {
		t.Fatalf("confidence = %v, must never exceed 1", diag.Confidence)
	}
	if len(diag.MissingFields) != 0 {
		t.Fatalf("missingFields = %v, want none", diag.MissingFields)
	}
	if diag.Metrics["experienceCount"] != 1 || diag.Metrics["skillCount"] != 2 {
		t.Fatalf("metrics = %v, want counts derived from the mapping", diag.Metrics)
	}
}

// The column is `not null` with a `jsonb_typeof(...) = 'object'` check, so the
// nil encoding has to be a JSON object and not `null`.
func TestEncodeParseDiagnosticsAlwaysProducesAJSONObject(t *testing.T) {
	encoded := encodeParseDiagnostics(nil)

	var probe map[string]any
	if err := json.Unmarshal(encoded, &probe); err != nil {
		t.Fatalf("nil diagnostics must encode as a JSON object, got %q: %v", encoded, err)
	}
	if len(probe) != 0 {
		t.Fatalf("nil diagnostics encoded as %q, want an empty object", encoded)
	}
}

func TestDecodeParseDiagnosticsTreatsEmptyAndUnusableValuesAsAbsent(t *testing.T) {
	for name, raw := range map[string]string{
		"empty":         "",
		"empty object":  "{}",
		"null":          "null",
		"garbage":       "{{{",
		"no provenance": `{"diagnostics":{"confidence":0.9}}`,
	} {
		if got := decodeParseDiagnostics([]byte(raw)); got != nil {
			t.Fatalf("%s: decoded %+v, want nil", name, got)
		}
	}
}

func TestDecodeParseDiagnosticsRoundTrips(t *testing.T) {
	original := &ResumeParseDiagnostics{
		ParserID: "layout-v1", ParserName: "Layout-Aware Resume Parser", ParserKind: "nlp",
		Engine:           engineLanePython,
		SelectedParserID: "layout-v1",
		Diagnostics:      ParseDiagnostics{Confidence: 0.82, RecognizedSections: []string{"contact", "experience"}},
		DurationMs:       1400,
	}

	decoded := decodeParseDiagnostics(encodeParseDiagnostics(original))
	if decoded == nil {
		t.Fatal("round trip lost the diagnostics entirely")
	}
	if decoded.ParserID != "layout-v1" || decoded.SelectedParserID != "layout-v1" || decoded.Engine != engineLanePython {
		t.Fatalf("decoded = %+v, want the original provenance", decoded)
	}
	if decoded.Diagnostics.Confidence != 0.82 {
		t.Fatalf("confidence = %v, want 0.82", decoded.Diagnostics.Confidence)
	}
}

func TestLaneParseDiagnosticsLabelsEachEngineLane(t *testing.T) {
	mapping := mustMapping(t, Mapping{Summary: "hi"})

	for parseMode, wantEngine := range map[string]string{
		"ai":      engineLaneBYOKAI,
		"hybrid":  engineLaneHybrid,
		"basic":   engineLaneBasic,
		"":        engineLaneBasic,
		"unknown": engineLaneBasic,
	} {
		got := laneParseDiagnostics(parseMode, mapping, nil)
		if got.Engine != wantEngine {
			t.Fatalf("parseMode %q => engine %q, want %q", parseMode, got.Engine, wantEngine)
		}
		if got.ProducedAt.IsZero() {
			t.Fatalf("parseMode %q: producedAt must be stamped", parseMode)
		}
	}
}
