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

// PatchResumeOptions configures token-saving prompt prefix caching and
// delta-scoping for PatchResumeChunksCached.
type PatchResumeOptions struct {
	// PromptCacheKey identifies the invariant base résumé revision for provider
	// prefix cache affinity (e.g. "lb-resume-<id>-<hash>").
	PromptCacheKey string
	// SkillHints supplies canonical Encyclopedia/JD skill signals without
	// inflating the prompt with raw boilerplate.
	SkillHints []string
	// LeanDelta restricts tailoring output to Summary, Skills, and at most 2
	// highest-impact experience/project entries to cut completion tokens.
	LeanDelta bool
}

// PatchResumeResult returns the raw schema-validated patch JSON along with
// upstream token telemetry (including provider prompt-cache hits).
type PatchResumeResult struct {
	Raw                json.RawMessage
	PromptTokens       int
	CompletionTokens   int
	CachedPromptTokens int
}

const resumePatchSystemPrompt = `You are an elite résumé editor and typographic designer operating on a Vector-RAG chunk subset of a candidate's résumé to save tokens.

Strict Rules:
- Truthfulness is mandatory: NEVER invent employers, roles, degrees, metrics, or skills not supported by the retrieved chunks or explicit user instruction.
- The job description and target role say what the EMPLOYER wants, not what the candidate did. Never claim a domain, tool, skill, responsibility or result from them (for example "payments" or "idempotency") unless the retrieved chunks already show it. You may reorder, reword and use the employer's vocabulary for work the chunks already describe; a requirement the candidate does not show stays out of the résumé.
- Return ONLY a JSON patch matching the schema.
- Set "summary" to "" if the summary chunk was not provided or does not need changes.
- Set "skills" to [] if the skills chunk was not provided or does not need changes.
- In "experiencePatches" and "projectPatches", include ONLY the entries (by their exact integer "index" from the retrieved chunks) whose bullets you improved. Keep the same number of bullets per patched entry unless the user instruction explicitly asks to add or remove a bullet.
- If mode is not "redesign", set all string fields in "design" to "" and "sectionOrder" to [].`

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
	res, err := PatchResumeChunksCached(ctx, c, mode, chunkContextJSON, instruction, focus, targetRole, jobDescription, styleGoal, PatchResumeOptions{})
	if err != nil {
		return nil, err
	}
	return res.Raw, nil
}

// PatchResumeChunksCached places the invariant instructions and candidate résumé
// chunks in a stable provider-cached prefix ahead of the variable job-specific
// suffix so repeated tailoring of the same résumé hits Anthropic/OpenAI/Gemini
// prompt prefix caches.
func PatchResumeChunksCached(ctx context.Context, c *llm.Client,
	mode string,
	chunkContextJSON json.RawMessage,
	instruction string,
	focus string,
	targetRole string,
	jobDescription string,
	styleGoal string,
	opts PatchResumeOptions,
) (PatchResumeResult, error) {
	if !c.Enabled() {
		return PatchResumeResult{}, llm.NotConfigured()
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
		taskDirective = `Perform a world-class Content + Visual Presentation Redesign of this résumé.
1. Content: Sharpen the summary (if present in chunks) and rewrite the retrieved experience/project bullets with strong active verbs, concrete scope, and clear impact while preserving 100% of factual truth.
2. Visual Presentation (design object): Select the best templateId from ["classic", "classic-serif", "ivy", "compact", "executive", "modern", "minimal", "faang", "academic", "product", "editorial", "swiss", "slate", "mono", "atlas", "horizon", "timeline", "bold", "elegant", "cascade", "briefing", "graduate", "scholar", "federal", "pivot", "principal"] ("briefing" suits a senior leader on one page, "graduate" a first job, "scholar" research and teaching, "federal" government jobs, "pivot" a career change, "principal" a dense senior engineering history), an ATS-safe hex accentColor (e.g. "#0F172A", "#3730A3", "#0F766E", "#1E293B", "#1D4ED8", "#9F1239"), fontFamily ("sans" | "serif" | "mono"), lineHeight ("compact" | "comfortable" | "relaxed"), pageMargin ("narrow" | "standard" | "wide"), sectionSpacing ("tight" | "standard" | "airy"), headingStyle ("rule" | "plain" | "accent"), skillLayout ("inline" | "chips" | "grouped"), and optimal sectionOrder (subset/order of ["summary", "skills", "experience", "projects", "education", "certifications", "awards", "publications", "languages"]), plus a 1-2 sentence rationale explaining why this layout + content upgrade fits the candidate's profile.`
	case "tailor":
		taskDirective = `Tailor the retrieved résumé chunks to align with the target role and job description.
Prioritize relevant skills, sharpen the summary for the role, and reframe the retrieved experience/project bullets to surface matching keywords and impact truthfully.`
		if opts.LeanDelta {
			taskDirective += "\nLean delta mode: modify ONLY the summary, reordered skills, and at most 2 highest-impact experience entries; omit unchanged entries to minimize output tokens."
		}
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
	if len(opts.SkillHints) > 0 {
		contextLines = append(contextLines, "Key Target Skills: "+truncate(strings.Join(opts.SkillHints, ", "), 400))
	}
	if strings.TrimSpace(styleGoal) != "" {
		contextLines = append(contextLines, "Visual Style Goal: "+truncate(styleGoal, 300))
	}
	if strings.TrimSpace(instruction) != "" && mode != "edit" {
		contextLines = append(contextLines, "Additional Direction: "+truncate(instruction, 1000))
	}
	if strings.TrimSpace(jobDescription) != "" {
		limit := 3500
		if opts.LeanDelta {
			limit = 1800
		}
		contextLines = append(contextLines, "Job Description Excerpt:\n"+truncate(jobDescription, limit))
	}
	extraContext := ""
	if len(contextLines) > 0 {
		extraContext = "\n\nContext:\n" + strings.Join(contextLines, "\n")
	}

	// Resume-first prefix: candidate chunks sit in the cached prefix so
	// repeated tailorings of the same résumé reuse the prefix across jobs.
	cachedPrefix := "Retrieved Vector Chunks JSON:\n" + string(chunkContextJSON)
	userPrompt := taskDirective + extraContext

	res, err := c.CompleteJSONCached(
		ctx,
		resumePatchSystemPrompt,
		userPrompt,
		"resume_chunk_patch",
		resumeChunkPatchSchema,
		0,
		llm.PromptCacheOptions{
			CachedPrefix:   cachedPrefix,
			PromptCacheKey: opts.PromptCacheKey,
		},
	)
	if err != nil {
		return PatchResumeResult{}, err
	}
	return PatchResumeResult{
		Raw:                res.Raw,
		PromptTokens:       res.PromptTokens,
		CompletionTokens:   res.CompletionTokens,
		CachedPromptTokens: res.CachedPromptTokens,
	}, nil
}
