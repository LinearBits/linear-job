package jobai

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/LinearBits/linear-bits/shared/llm"
)

var resumeChunkPatchSchema = map[string]any{
	"type": "object",
	"properties": map[string]any{
		"summary": map[string]any{"type": "string"},
		"skills": map[string]any{
			"type":  "array",
			"items": map[string]any{"type": "string"},
		},
		"experiencePatches": map[string]any{
			"type": "array",
			"items": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"index":   map[string]any{"type": "integer"},
					"bullets": map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
				},
				"required":             []string{"index", "bullets"},
				"additionalProperties": false,
			},
		},
		"projectPatches": map[string]any{
			"type": "array",
			"items": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"index":   map[string]any{"type": "integer"},
					"bullets": map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
				},
				"required":             []string{"index", "bullets"},
				"additionalProperties": false,
			},
		},
		"design": map[string]any{
			"type": "object",
			"properties": map[string]any{
				"templateId":     map[string]any{"type": "string"},
				"accentColor":    map[string]any{"type": "string"},
				"fontFamily":     map[string]any{"type": "string"},
				"lineHeight":     map[string]any{"type": "string"},
				"pageMargin":     map[string]any{"type": "string"},
				"sectionSpacing": map[string]any{"type": "string"},
				"headingStyle":   map[string]any{"type": "string"},
				"skillLayout":    map[string]any{"type": "string"},
				"sectionOrder":   map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
				"rationale":      map[string]any{"type": "string"},
			},
			"required": []string{
				"templateId", "accentColor", "fontFamily", "lineHeight",
				"pageMargin", "sectionSpacing", "headingStyle", "skillLayout",
				"sectionOrder", "rationale",
			},
			"additionalProperties": false,
		},
	},
	"required": []string{
		"summary", "skills", "experiencePatches", "projectPatches", "design",
	},
	"additionalProperties": false,
}

// PatchResumeChunks runs a token-saving Vector-RAG patch operation over only the
// selected résumé chunks instead of sending/echoing the full résumé mapping JSON.
// Mode is one of "polish", "edit", "redesign", or "tailor".
func PatchResumeChunks(ctx context.Context, c *llm.Client,
	mode string,
	chunkContextJSON json.RawMessage,
	instruction string,
	focus string,
	targetRole string,
	jobDescription string,
	styleGoal string,
) (json.RawMessage, error) {
	if !c.Enabled() {
		return nil, llm.NotConfigured()
	}
	mode = strings.ToLower(strings.TrimSpace(mode))
	if mode == "" {
		mode = "polish"
	}

	var taskDirective string
	switch mode {
	case "edit":
		taskDirective = fmt.Sprintf(
			`Apply this specific user instruction to the retrieved résumé chunks: %q.
Modify ONLY the sections or entries relevant to the instruction. Leave unrelated fields empty in the patch (summary="", skills=[], and omit untouched experience/project indices).`,
			truncate(instruction, 2000),
		)
	case "redesign":
		taskDirective = fmt.Sprintf(
			`Perform a world-class Content + Visual Presentation Redesign of this résumé.
1. Content: Sharpen the summary (if present in chunks) and rewrite the retrieved experience/project bullets with strong active verbs, concrete scope, and clear impact while preserving 100%% of factual truth.
2. Visual Presentation (design object): Select the best templateId from ["classic", "classic-serif", "compact", "modern", "minimal", "executive", "faang", "academic", "product"], an ATS-safe hex accentColor (e.g. "#0F172A", "#3730A3", "#0F766E", "#1E293B", "#1D4ED8", "#9F1239"), fontFamily ("sans" | "serif" | "mono"), lineHeight ("compact" | "comfortable" | "relaxed"), pageMargin ("narrow" | "standard" | "wide"), sectionSpacing ("tight" | "standard" | "airy"), headingStyle ("rule" | "plain" | "accent"), skillLayout ("inline" | "chips" | "grouped"), and optimal sectionOrder (subset/order of ["summary", "skills", "experience", "projects", "education", "certifications", "awards", "publications", "languages"]), plus a 1-2 sentence rationale explaining why this layout + content upgrade fits the candidate's profile.`,
		)
	case "tailor":
		taskDirective = `Tailor the retrieved résumé chunks to align with the target role and job description.
Prioritize relevant skills, sharpen the summary for the role, and reframe the retrieved experience/project bullets to surface matching keywords and impact truthfully.`
	default: // "polish"
		taskDirective = `Polish the retrieved résumé chunks for executive clarity and ATS impact.
Replace weak/passive phrasing ("Responsible for", "Worked on", "Helped with") with strong action verbs, tighten wordy clauses, and foreground measurable outcomes. Leave design fields empty unless mode is redesign.`
	}

	var contextLines []string
	if strings.TrimSpace(focus) != "" {
		contextLines = append(contextLines, "Focus / Lens: "+truncate(focus, 300))
	}
	if strings.TrimSpace(targetRole) != "" {
		contextLines = append(contextLines, "Target Role: "+truncate(targetRole, 300))
	}
	if strings.TrimSpace(styleGoal) != "" {
		contextLines = append(contextLines, "Visual Style Goal: "+truncate(styleGoal, 300))
	}
	if strings.TrimSpace(instruction) != "" && mode != "edit" {
		contextLines = append(contextLines, "Additional Direction: "+truncate(instruction, 1000))
	}
	if strings.TrimSpace(jobDescription) != "" {
		contextLines = append(contextLines, "Job Description Excerpt:\n"+truncate(jobDescription, 3500))
	}
	extraContext := ""
	if len(contextLines) > 0 {
		extraContext = "\n\nContext:\n" + strings.Join(contextLines, "\n")
	}

	prompt := fmt.Sprintf(`You are an elite résumé editor and typographic designer operating on a Vector-RAG chunk subset of a candidate's résumé to save tokens.
%s%s

Strict Rules:
- Truthfulness is mandatory: NEVER invent employers, roles, degrees, metrics, or skills not supported by the retrieved chunks or explicit user instruction.
- The job description and target role say what the EMPLOYER wants, not what the candidate did. Never claim a domain, tool, skill, responsibility or result from them (for example "payments" or "idempotency") unless the retrieved chunks already show it. You may reorder, reword and use the employer's vocabulary for work the chunks already describe; a requirement the candidate does not show stays out of the résumé.
- Return ONLY a JSON patch matching the schema.
- Set "summary" to "" if the summary chunk was not provided or does not need changes.
- Set "skills" to [] if the skills chunk was not provided or does not need changes.
- In "experiencePatches" and "projectPatches", include ONLY the entries (by their exact integer "index" from the retrieved chunks) whose bullets you improved. Keep the same number of bullets per patched entry unless the user instruction explicitly asks to add or remove a bullet.
- If mode is not "redesign", set all string fields in "design" to "" and "sectionOrder" to [].

Retrieved Vector Chunks JSON:
%s`, taskDirective, extraContext, string(chunkContextJSON))

	return completeJSON(ctx, c, prompt, "resume_chunk_patch", resumeChunkPatchSchema)
}
