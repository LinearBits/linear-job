package resume

import (
	"encoding/json"
	"math"
	"testing"
)

func TestExtractResumeStructureExcludesContactAndPresentationFromContentHash(t *testing.T) {
	base := json.RawMessage(`{
		"contact":{"name":"Ada Lovelace","email":"ada@example.com","phone":"555-0100"},
		"summary":"Distributed systems engineer.",
		"skills":[{"name":"Go","category":"Backend","tags":["go"],"weight":1}],
		"experience":[{"company":"Acme","role":"Staff Engineer","start":"2022","end":"Present","bullets":[{"text":"Built low-latency queues."}]}],
		"templateId":"classic",
		"presentation":{"accentColor":"#0F172A","fontFamily":"sans"}
	}`)
	recontactedAndRestyled := json.RawMessage(`{
		"contact":{"name":"Ada Lovelace","email":"ada@new-domain.dev","phone":"555-9999"},
		"summary":"Distributed systems engineer.",
		"skills":[{"name":"Go","category":"Backend","tags":["go"],"weight":1}],
		"experience":[{"company":"Acme","role":"Staff Engineer","start":"2022","end":"Present","bullets":[{"text":"Built low-latency queues."}]}],
		"templateId":"modern",
		"presentation":{"accentColor":"#3730A3","fontFamily":"serif"}
	}`)
	editedBullet := json.RawMessage(`{
		"contact":{"name":"Ada Lovelace","email":"ada@example.com","phone":"555-0100"},
		"summary":"Distributed systems engineer.",
		"skills":[{"name":"Go","category":"Backend","tags":["go"],"weight":1}],
		"experience":[{"company":"Acme","role":"Staff Engineer","start":"2022","end":"Present","bullets":[{"text":"Built 2x faster low-latency queues."}]}],
		"templateId":"classic"
	}`)

	tplA, _, hashA, secA := extractResumeStructure(base)
	tplB, _, hashB, secB := extractResumeStructure(recontactedAndRestyled)
	_, _, hashC, secC := extractResumeStructure(editedBullet)

	if tplA != "classic" || tplB != "modern" {
		t.Fatalf("unexpected templates: %q, %q", tplA, tplB)
	}
	if hashA == "" || hashA != hashB {
		t.Fatalf("contentHash changed on contact/template edit: %q vs %q", hashA, hashB)
	}
	if secA["contact"] == secB["contact"] {
		t.Fatal("expected contact section hash to change")
	}
	if hashA == hashC {
		t.Fatal("expected contentHash to change when experience bullet changes")
	}
	if secA["summary"] != secC["summary"] || secA["skills"] != secC["skills"] {
		t.Fatal("expected untouched section hashes to remain stable")
	}
}

func TestComputeAndResolveVariantPatchPropagatesBaseAndTemplateInheritance(t *testing.T) {
	base := json.RawMessage(`{
		"contact":{"name":"Ada","email":"old@example.com"},
		"summary":"Base summary.",
		"skills":[{"name":"Go"},{"name":"Python"}],
		"experience":[{"company":"Acme","role":"Engineer","bullets":[{"text":"Original bullet."}]}],
		"education":[{"school":"MIT","degree":"BS CS"}],
		"templateId":"classic",
		"presentation":{"accentColor":"#0F172A"}
	}`)
	tailored := json.RawMessage(`{
		"contact":{"name":"Ada","email":"old@example.com"},
		"summary":"Tailored Go summary.",
		"skills":[{"name":"Go"},{"name":"Python"}],
		"experience":[{"company":"Acme","role":"Engineer","bullets":[{"text":"Original bullet."}]}],
		"education":[{"school":"MIT","degree":"BS CS"}],
		"templateId":"classic",
		"presentation":{"accentColor":"#0F172A"}
	}`)

	patchRaw := computeVariantPatch(base, tailored)
	var patch ResumeVariantPatch
	if err := json.Unmarshal(patchRaw, &patch); err != nil {
		t.Fatalf("unmarshal patch: %v", err)
	}
	if patch.Summary == nil || *patch.Summary != "Tailored Go summary." {
		t.Fatalf("expected summary in patch, got %+v", patch)
	}
	if patch.Contact != nil || patch.Skills != nil || patch.Experience != nil || patch.Education != nil {
		t.Fatalf("expected unchanged sections omitted from patch, got %+v", patch)
	}

	// Update base contact, education, and template. Inheriting variant picks up all three.
	updatedBase := json.RawMessage(`{
		"contact":{"name":"Ada","email":"new@example.com"},
		"summary":"Base summary.",
		"skills":[{"name":"Go"},{"name":"Python"}],
		"experience":[{"company":"Acme","role":"Engineer","bullets":[{"text":"Original bullet."}]}],
		"education":[{"school":"MIT","degree":"MS CS"}],
		"templateId":"executive",
		"presentation":{"accentColor":"#1D4ED8"}
	}`)
	resolvedRaw := resolveVariantMapping(updatedBase, tailored, patchRaw, "", nil, false)
	var resolved Mapping
	if err := json.Unmarshal(resolvedRaw, &resolved); err != nil {
		t.Fatalf("unmarshal resolved: %v", err)
	}
	if resolved.Summary != "Tailored Go summary." {
		t.Fatalf("expected tailored summary preserved, got %q", resolved.Summary)
	}
	if resolved.Contact.Email != "new@example.com" {
		t.Fatalf("expected updated base email propagated, got %q", resolved.Contact.Email)
	}
	if len(resolved.Education) != 1 || resolved.Education[0].Degree != "MS CS" {
		t.Fatalf("expected updated base education propagated, got %+v", resolved.Education)
	}
	if resolved.TemplateID != "executive" || resolved.Presentation == nil || resolved.Presentation.AccentColor != "#1D4ED8" {
		t.Fatalf("expected inherited template/presentation, got tpl=%q pres=%+v", resolved.TemplateID, resolved.Presentation)
	}

	// Explicit variant template override wins over base template.
	overriddenRaw := resolveVariantMapping(updatedBase, tailored, patchRaw, "modern", json.RawMessage(`{"accentColor":"#0F766E"}`), false)
	var overridden Mapping
	if err := json.Unmarshal(overriddenRaw, &overridden); err != nil {
		t.Fatalf("unmarshal overridden: %v", err)
	}
	if overridden.TemplateID != "modern" || overridden.Presentation == nil || overridden.Presentation.AccentColor != "#0F766E" {
		t.Fatalf("expected explicit override, got tpl=%q pres=%+v", overridden.TemplateID, overridden.Presentation)
	}
}

func TestBuildChunkPatchContextRespectsSelectionOnShortResume(t *testing.T) {
	var m Mapping
	_ = json.Unmarshal([]byte(`{
		"summary":"Backend eng",
		"skills":[{"name":"Go"}],
		"experience":[
			{"company":"A","role":"R1","bullets":[{"text":"B1"}]},
			{"company":"B","role":"R2","bullets":[{"text":"B2"}]}
		]
	}`), &m)
	selected := []ResumeChunk{
		{Section: "summary", SourcePath: "summary"},
		{Section: "skills", SourcePath: "skills"},
		{Section: "experience", SourcePath: "experience[0]"},
		{Section: "education", SourcePath: "education[0]"},
	}
	raw := BuildChunkPatchContext(m, selected)
	var payload ChunkPatchContextPayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		t.Fatalf("unmarshal payload: %v", err)
	}
	if len(payload.ExperienceChunks) != 1 || payload.ExperienceChunks[0].Index != 0 {
		t.Fatalf("expected only experience[0], got %+v", payload.ExperienceChunks)
	}
}

func TestSelectRelevantChunksWithQueryEmbeddingUsesNeuralVector(t *testing.T) {
	chunks := []ResumeChunk{
		{Ordinal: 0, Section: "experience", SourcePath: "experience[0]", Content: "alpha", TokenCount: 10, Embedding: []float64{1, 0, 0}, EmbeddingModel: "test-neural"},
		{Ordinal: 1, Section: "experience", SourcePath: "experience[1]", Content: "beta", TokenCount: 10, Embedding: []float64{0, 1, 0}, EmbeddingModel: "test-neural"},
	}
	selected, _ := SelectRelevantChunksWithQueryEmbedding(
		json.RawMessage(`{}`), chunks, "unrelated", []float64{0, 1, 0}, "auto", "", 1, false,
	)
	if len(selected) != 1 || selected[0].SourcePath != "experience[1]" {
		t.Fatalf("expected neural match experience[1], got %+v", selected)
	}
	if math.IsNaN(CosineSimilarity([]float64{0, 1, 0}, selected[0].Embedding)) {
		t.Fatal("unexpected NaN cosine")
	}
}

func TestBuildChunkPatchContextOmitsTemplateUnlessRequested(t *testing.T) {
	m := Mapping{TemplateID: "executive", Summary: "Staff engineer"}
	selected := []ResumeChunk{{Section: "summary", SourcePath: "summary"}}

	plainRaw := BuildChunkPatchContext(m, selected)
	var plain ChunkPatchContextPayload
	if err := json.Unmarshal(plainRaw, &plain); err != nil {
		t.Fatalf("unmarshal plain: %v", err)
	}
	if plain.CurrentTemplate != "" {
		t.Fatalf("expected currentTemplate omitted for cache stability, got %q", plain.CurrentTemplate)
	}

	redesignRaw := BuildChunkPatchContextWithTemplate(m, selected)
	var redesign ChunkPatchContextPayload
	if err := json.Unmarshal(redesignRaw, &redesign); err != nil {
		t.Fatalf("unmarshal redesign: %v", err)
	}
	if redesign.CurrentTemplate != "executive" {
		t.Fatalf("expected currentTemplate=executive for redesign, got %q", redesign.CurrentTemplate)
	}
}

func TestApplyResumePatchSummaryOnlyDoesNotWipeSections(t *testing.T) {
	orig := Mapping{
		Summary:    "Old summary",
		Experience: []Experience{{Company: "Acme", Role: "Eng", Bullets: []Bullet{{Text: "Shipped v1"}}}},
		Education:  []Education{{School: "MIT", Degree: "BS"}},
	}
	patched, _, err := ApplyResumePatchOrFullMapping(orig, json.RawMessage(`{"summary":"New tailored summary","skills":["Go","Rust"]}`), false)
	if err != nil {
		t.Fatalf("ApplyResumePatchOrFullMapping: %v", err)
	}
	if patched.Summary != "New tailored summary" {
		t.Fatalf("expected updated summary, got %q", patched.Summary)
	}
	if len(patched.Experience) != 1 || patched.Experience[0].Company != "Acme" {
		t.Fatalf("experience was wiped: %+v", patched.Experience)
	}
	if len(patched.Education) != 1 || patched.Education[0].School != "MIT" {
		t.Fatalf("education was wiped: %+v", patched.Education)
	}
}

func TestVariantAndPresentationPreserveUnknownJSONFields(t *testing.T) {
	base := json.RawMessage(`{
		"contact":{"name":"Ada","headline":"Systems Lead","tagline":"Fast code"},
		"summary":"Base",
		"templateId":"classic",
		"presentation":{"accentColor":"#0F172A","futureLayout":"grid-v2"},
		"futureTopLevel":{"keep":true}
	}`)
	updated, err := applyPresentationToMapping(base, "modern", json.RawMessage(`{"accentColor":"#3730A3","futureLayout":"grid-v3"}`))
	if err != nil {
		t.Fatalf("applyPresentationToMapping: %v", err)
	}
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(updated, &obj); err != nil {
		t.Fatalf("unmarshal updated: %v", err)
	}
	if string(obj["futureTopLevel"]) != `{"keep":true}` {
		t.Fatalf("lost futureTopLevel: %s", string(obj["futureTopLevel"]))
	}
	var pres map[string]any
	_ = json.Unmarshal(obj["presentation"], &pres)
	if pres["futureLayout"] != "grid-v3" {
		t.Fatalf("lost futureLayout in presentation: %+v", pres)
	}

	resolved := resolveVariantMapping(base, nil, json.RawMessage(`{"v":1,"summary":"Tailored"}`), "", nil, false)
	var resObj map[string]json.RawMessage
	_ = json.Unmarshal(resolved, &resObj)
	if string(resObj["futureTopLevel"]) != `{"keep":true}` {
		t.Fatalf("resolveVariantMapping lost futureTopLevel: %s", string(resObj["futureTopLevel"]))
	}
	var resPres map[string]any
	_ = json.Unmarshal(resObj["presentation"], &resPres)
	if resPres["futureLayout"] != "grid-v2" {
		t.Fatalf("resolveVariantMapping lost inherited futureLayout: %+v", resPres)
	}

	_, _, hashA, secA := extractResumeStructure(base)
	changedHeadline := json.RawMessage(`{
		"contact":{"name":"Ada","headline":"Principal Architect","tagline":"Fast code"},
		"summary":"Base",
		"templateId":"classic"
	}`)
	_, _, hashB, secB := extractResumeStructure(changedHeadline)
	if hashA != hashB {
		t.Fatalf("expected contentHash stable on headline edit, got %q vs %q", hashA, hashB)
	}
	if secA["headline"] == secB["headline"] {
		t.Fatal("expected sectionHashes[headline] to change when contact.headline changes")
	}
}

func TestFinalizeChunkSelectionDoesNotFabricateSavings(t *testing.T) {
	chunks := []ResumeChunk{{Ordinal: 0, SourcePath: "experience[0]", TokenCount: 100}}
	_, stats := finalizeChunkSelection(chunks, chunks, 100, 1, "local", "vector_rag", "auto")
	if stats.SavedTokens != 0 || stats.SavedPercent != 0 {
		t.Fatalf("expected 0 savings when full context is sent, got %+v", stats)
	}
}
