package jobai

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/LinearBits/linear-bits/shared/llm"
)

// PolishResume rewrites summary, bullets, and skills to elevate executive impact,
// strengthen action verbs, eliminate passive voice, and improve flow.
// Factual details are strictly preserved; if a bullet lacks measurable metrics,
// a bracketed placeholder like "[cut X% latency]" may be suggested.
func PolishResume(ctx context.Context, c *llm.Client, mapping json.RawMessage, focus string) (json.RawMessage, error) {
	if !c.Enabled() {
		return nil, llm.NotConfigured()
	}
	var focusLine string
	if f := strings.TrimSpace(focus); f != "" {
		focusLine = fmt.Sprintf("Target Career Focus: %s\n", f)
	}
	prompt := fmt.Sprintf(`Polish this entire resume to elevate executive impact, strengthen action verbs, eliminate passive voice, fix grammatical inconsistencies, and sharpen bullet conciseness.
CRITICAL RULES:
1. NEVER invent facts, employers, degrees, dates, certifications, or projects. Keep all factual details strictly accurate.
2. If a bullet point lacks a quantifiable metric or result, you may suggest a bracketed placeholder like "[cut X%% latency]", "[scaled to X requests/sec]", "[saved $X]", or "[improved metric by X%%]" so the user knows where to supply their real figures.
3. Return the polished resume strictly matching the input JSON schema.

%sMapping:
%s`, focusLine, resumeContent(mapping))
	return completeJSON(ctx, c, prompt, "resume_polish", llm.ResumeMappingSchema())
}

// EditResume updates a resume mapping according to a user's prompt or instruction.
// Factual details from the original and instruction are preserved.
func EditResume(ctx context.Context, c *llm.Client, mapping json.RawMessage, instruction string) (json.RawMessage, error) {
	if !c.Enabled() {
		return nil, llm.NotConfigured()
	}
	prompt := fmt.Sprintf(`Update this resume according to the candidate's specific instruction below.
CRITICAL RULES:
1. Execute the user's instruction precisely (e.g. adding a role, rephrasing a section, tailoring to a goal, cutting length).
2. NEVER invent facts, employers, degrees, dates, or certifications beyond what the user provided in the instruction.
3. If new metrics are not provided, you may suggest bracketed placeholders like "[improved metric by X%%]".
4. Return the updated resume strictly matching the input JSON schema.

Candidate Instruction:
%s

Mapping:
%s`, strings.TrimSpace(instruction), resumeContent(mapping))
	return completeJSON(ctx, c, prompt, "resume_edit", llm.ResumeMappingSchema())
}

// RewriteBullet rewrites a single résumé bullet to be stronger: a leading
// action verb, one concise line, and quantified impact when the original
// supports it — without inventing metrics, employers, or facts. Plain text in,
// plain text out (no bullet symbol).
func RewriteBullet(ctx context.Context, c *llm.Client, bullet, role, company, focus string) (string, error) {
	if !c.Enabled() {
		return "", llm.NotConfigured()
	}
	var ctxLine string
	if role != "" || company != "" {
		ctxLine = fmt.Sprintf("Role context: %s at %s.\n", strings.TrimSpace(role), strings.TrimSpace(company))
	}
	var focusLine string
	if focus != "" {
		focusLine = fmt.Sprintf("Emphasize relevance to: %s.\n", strings.TrimSpace(focus))
	}
	prompt := fmt.Sprintf(`Rewrite this single résumé bullet to be stronger. Start with a strong past-tense action verb, keep it to one concise line, and quantify impact with a metric when the original implies one — but NEVER invent numbers, employers, technologies, or facts not present in the original. If no metric is derivable, sharpen clarity and impact without fabricating one. Return only the rewritten bullet text: no leading bullet symbol, no surrounding quotes, no preamble.

%s%sOriginal bullet:
%s`, ctxLine, focusLine, truncate(bullet, 2000))
	return c.Complete(ctx, "You are a resume editor who writes tight, truthful, high-impact bullet points.", prompt)
}
