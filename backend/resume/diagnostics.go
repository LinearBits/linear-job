package resume

import (
	"encoding/json"
	"math"
	"strings"
	"time"
)

// ParseDiagnostics mirrors the Python service's ParseDiagnostics contract field
// for field, so Python-produced and Go-synthesized diagnostics can be compared
// like for like in the Studio's engine picker and compare view.
type ParseDiagnostics struct {
	Confidence         float64            `json:"confidence"`
	RecognizedSections []string           `json:"recognizedSections"`
	MissingFields      []string           `json:"missingFields"`
	Warnings           []string           `json:"warnings"`
	Metrics            map[string]float64 `json:"metrics"`
	// Ungrounded lists parsed values not found word for word in the uploaded
	// file (see groundMapping). Empty for hand-edited mappings.
	Ungrounded []UngroundedLine `json:"ungrounded,omitempty"`
	// Unplaced lists lines of the uploaded file that no section holds.
	Unplaced []string `json:"unplaced,omitempty"`
}

// ExtractionInfo records which extractor turned the uploaded bytes into text.
// The Studio surfaces Source so a user can tell a hardened multi-format read
// from the narrower Go fallback.
type ExtractionInfo struct {
	Source    string             `json:"source"` // "python" | "go"
	FormatID  string             `json:"formatId,omitempty"`
	MediaType string             `json:"mediaType,omitempty"`
	SizeBytes int                `json:"sizeBytes,omitempty"`
	Truncated bool               `json:"truncated,omitempty"`
	Warnings  []string           `json:"warnings,omitempty"`
	Metrics   map[string]float64 `json:"metrics,omitempty"`
}

// ResumeParseDiagnostics is the persisted provenance for the mapping currently
// stored on a resume: which engine produced it and how well it did. Owner-only —
// handleGetResume strips it for non-owners alongside rawText and contact PII,
// because metrics describe a source file the viewer cannot download and
// missingFields is an inventory of what someone's resume lacks.
type ResumeParseDiagnostics struct {
	ParserID         string           `json:"parserId"`
	ParserName       string           `json:"parserName,omitempty"`
	ParserKind       string           `json:"parserKind,omitempty"` // nlp | llm | basic
	Engine           string           `json:"engine"`               // python | byok-ai | hybrid | basic
	SelectedParserID string           `json:"selectedParserId,omitempty"`
	Diagnostics      ParseDiagnostics `json:"diagnostics"`
	DurationMs       float64          `json:"durationMs,omitempty"`
	Extraction       *ExtractionInfo  `json:"extraction,omitempty"`
	ProducedAt       time.Time        `json:"producedAt"`
}

// Engine lanes. These are provenance labels, not parse_mode values — parse_mode
// stays basic|python|ai|hybrid so no check constraint has to change when a new
// engine class appears.
const (
	engineLanePython = "python"
	engineLaneBYOKAI = "byok-ai"
	engineLaneHybrid = "hybrid"
	engineLaneBasic  = "basic"
)

// emptyDiagnosticsJSON is what the column defaults to and what a hand edit
// resets it to; both decode to a nil *ResumeParseDiagnostics.
var emptyDiagnosticsJSON = []byte(`{}`)

// decodeParseDiagnostics reads the stored column. A missing, empty, or
// unparseable blob yields nil rather than an error: provenance is decoration on
// top of the mapping, and failing a resume load over it would be wrong.
func decodeParseDiagnostics(raw []byte) *ResumeParseDiagnostics {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" || trimmed == "{}" || trimmed == "null" {
		return nil
	}
	var out ResumeParseDiagnostics
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil
	}
	if out.ParserID == "" && out.Engine == "" {
		return nil
	}
	return &out
}

// encodeParseDiagnostics produces a column value that always satisfies the
// jsonb_typeof(...) = 'object' constraint.
func encodeParseDiagnostics(d *ResumeParseDiagnostics) []byte {
	if d == nil {
		return emptyDiagnosticsJSON
	}
	encoded, err := json.Marshal(d)
	if err != nil {
		return emptyDiagnosticsJSON
	}
	return encoded
}

// basicParseDiagnostics labels a deterministic Go mapping. Used by the plain
// create path and by every fallback in processing.go, so a resume that never
// reached an ML engine still reports which lane produced it.
func basicParseDiagnostics(mapping json.RawMessage, extraction *ExtractionInfo) *ResumeParseDiagnostics {
	return &ResumeParseDiagnostics{
		ParserID:    engineLaneBasic,
		ParserName:  "Built-in mapper",
		ParserKind:  engineLaneBasic,
		Engine:      engineLaneBasic,
		Diagnostics: diagnosticsFromMapping(mapping),
		Extraction:  extraction,
		ProducedAt:  time.Now().UTC(),
	}
}

// laneParseDiagnostics synthesizes provenance for a completed parse whose engine
// did not report its own. parseMode is the persisted lane; anything that is not
// a recognized ML lane is treated as the deterministic baseline.
func laneParseDiagnostics(parseMode string, mapping json.RawMessage, extraction *ExtractionInfo) *ResumeParseDiagnostics {
	switch parseMode {
	case "ai":
		return &ResumeParseDiagnostics{
			ParserID:    engineLaneBYOKAI,
			ParserName:  "Your AI provider",
			ParserKind:  "llm",
			Engine:      engineLaneBYOKAI,
			Diagnostics: diagnosticsFromMapping(mapping),
			Extraction:  extraction,
			ProducedAt:  time.Now().UTC(),
		}
	case "hybrid":
		return &ResumeParseDiagnostics{
			ParserID:    engineLaneHybrid,
			ParserName:  "Your AI provider + Python parser",
			ParserKind:  "llm",
			Engine:      engineLaneHybrid,
			Diagnostics: diagnosticsFromMapping(mapping),
			Extraction:  extraction,
			ProducedAt:  time.Now().UTC(),
		}
	default:
		return basicParseDiagnostics(mapping, extraction)
	}
}

// diagnosticsWeights mirrors the Python service's _diagnostics weighting so a
// synthesized score sits on the same scale as an engine-reported one. Anything
// else would make the compare view's confidence column meaningless.
var diagnosticsWeights = []struct {
	field  string
	weight float64
}{
	{"name", 0.12},
	{"email", 0.10},
	{"phone", 0.04},
	{"location", 0.04},
	{"summary", 0.12},
	{"skills", 0.14},
	{"experience", 0.22},
	{"education", 0.10},
	{"projects", 0.04},
}

// requiredDiagnosticFields are the ones worth telling a user about when absent.
var requiredDiagnosticFields = []string{"name", "email", "summary", "skills", "experience", "education"}

// diagnosticsFromMapping synthesizes engine-comparable diagnostics for mappings
// produced outside the Python service (the BYOK AI lane, the hybrid merge, and
// the deterministic basic fallback). The result is a completeness signal, not an
// engine's own confidence — callers label the lane so the UI can say so.
func diagnosticsFromMapping(raw json.RawMessage) ParseDiagnostics {
	diag := ParseDiagnostics{
		RecognizedSections: []string{},
		MissingFields:      []string{},
		Warnings:           []string{},
		Metrics:            map[string]float64{},
	}

	var mapping Mapping
	if len(raw) == 0 || json.Unmarshal(raw, &mapping) != nil {
		diag.MissingFields = append(diag.MissingFields, requiredDiagnosticFields...)
		return diag
	}

	present := map[string]bool{
		"name":       strings.TrimSpace(mapping.Contact.Name) != "",
		"email":      strings.TrimSpace(mapping.Contact.Email) != "",
		"phone":      strings.TrimSpace(mapping.Contact.Phone) != "",
		"location":   strings.TrimSpace(mapping.Contact.Location) != "",
		"summary":    strings.TrimSpace(mapping.Summary) != "",
		"skills":     len(mapping.Skills) > 0,
		"experience": len(mapping.Experience) > 0,
		"education":  len(mapping.Education) > 0,
		"projects":   len(mapping.Projects) > 0,
	}

	var confidence float64
	for _, w := range diagnosticsWeights {
		if present[w.field] {
			confidence += w.weight
		}
	}

	// Section names use the same vocabulary the Python parsers emit so the two
	// sources render identically in the review notice.
	for _, section := range []struct {
		name    string
		present bool
	}{
		{"contact", present["name"] || present["email"]},
		{"summary", present["summary"]},
		{"skills", present["skills"]},
		{"experience", present["experience"]},
		{"education", present["education"]},
		{"projects", present["projects"]},
		{"certifications", len(mapping.Certifications) > 0},
		{"languages", len(mapping.Languages) > 0},
	} {
		if section.present {
			diag.RecognizedSections = append(diag.RecognizedSections, section.name)
		}
	}
	confidence += math.Min(0.08, float64(len(diag.RecognizedSections))*0.01)

	for _, field := range requiredDiagnosticFields {
		if !present[field] {
			diag.MissingFields = append(diag.MissingFields, field)
		}
	}

	diag.Confidence = math.Min(1, math.Round(confidence*1000)/1000)
	diag.Metrics["recognizedSectionCount"] = float64(len(diag.RecognizedSections))
	diag.Metrics["skillCount"] = float64(len(mapping.Skills))
	diag.Metrics["experienceCount"] = float64(len(mapping.Experience))
	diag.Metrics["educationCount"] = float64(len(mapping.Education))
	diag.Metrics["projectCount"] = float64(len(mapping.Projects))
	diag.Metrics["certificationCount"] = float64(len(mapping.Certifications))

	return diag
}
