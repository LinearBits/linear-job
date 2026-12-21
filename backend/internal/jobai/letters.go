package jobai

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/LinearBits/linear-bits/shared/llm"
)

// GenerateCoverLetter drafts a tailored cover letter for a job posting from
// a resume mapping. Kept as plain text (no schema) since letters are prose.
func GenerateCoverLetter(ctx context.Context, c *llm.Client, mapping json.RawMessage, jobTitle, jobCompany, jobDescription, tone string) (string, error) {
	if !c.Enabled() {
		return "", llm.NotConfigured()
	}
	if tone == "" {
		tone = "professional"
	}
	prompt := fmt.Sprintf(`Write a %s cover letter for a "%s" role at "%s". Use the resume mapping below for facts (experience, skills, projects) — never invent employers, dates, or accomplishments. Reference 2-3 concrete, relevant qualifications tied to the job description. Keep it under 350 words, no placeholders like [Company Name], and do not include a letterhead or date block — just the letter body.

Job description:
%s

Resume mapping:
%s`, tone, jobTitle, jobCompany, truncate(jobDescription, 8000), resumeContent(mapping))
	return c.Complete(ctx, "You are a career coach who writes concise, factual, compelling cover letters.", prompt)
}

// RefineCoverLetter revises an existing cover-letter draft to apply a single
// instruction (e.g. "make it more concise", "emphasize leadership") in the given
// tone, preserving factual content and structure. This is a targeted edit, not a
// regeneration from the résumé/JD — the caller passes the letter it already has.
func RefineCoverLetter(ctx context.Context, c *llm.Client, text, instruction, tone string) (string, error) {
	if !c.Enabled() {
		return "", llm.NotConfigured()
	}
	if tone == "" {
		tone = "professional"
	}
	prompt := fmt.Sprintf(`Revise the cover letter below to apply this single instruction: %q. Keep a %s tone. Preserve every factual claim (employers, dates, accomplishments) — do not invent anything or add placeholders. Change only what the instruction asks; keep the rest intact. Return only the revised letter body — no preamble, no letterhead, no date block.

Cover letter:
%s`, instruction, tone, truncate(text, 8000))
	return c.Complete(ctx, "You are a career coach who edits cover letters precisely, changing only what the instruction asks.", prompt)
}

// AnswerScreeningQuestion drafts a short answer to a common application
// screening question, grounded in the job + resume context when available.
func AnswerScreeningQuestion(ctx context.Context, c *llm.Client, question, jobTitle, jobCompany, jobDescription, resumeSummary string) (string, error) {
	if !c.Enabled() {
		return "", llm.NotConfigured()
	}
	prompt := fmt.Sprintf(`Draft a concise (2-4 sentence), honest, first-person answer to this job application screening question. Do not invent facts not supported by the resume context. If the resume context is empty, give a generic but professional answer.

Question: %s
Role: %s at %s
Job description (may be empty): %s
Resume context (may be empty): %s`, question, jobTitle, jobCompany, truncate(jobDescription, 4000), truncate(resumeSummary, 4000))
	return c.Complete(ctx, "You are a career coach helping a candidate answer job application screening questions.", prompt)
}

// WhyItFits generates a short "why this might be a good fit" narrative plus
// gap callouts for the review deck, given a deterministic match summary plus
// the posting and resume the summary was derived from.
func WhyItFits(ctx context.Context, c *llm.Client, mapping json.RawMessage, jobTitle, jobCompany, jobDescription string, matchedSkills, missingSkills []string, score int) (string, error) {
	if !c.Enabled() {
		return "", llm.NotConfigured()
	}
	prompt := fmt.Sprintf(`In 2-3 sentences, explain why a candidate might be a good fit for a "%s" role at "%s", given a resume-match score of %d/100. Be encouraging but honest about the gaps — mention the strongest 1-2 matches and, if any, the most important gap. Ground every claim in the job description and resume mapping below; the keyword lists are a lint, not the whole picture, so you may cite a relevant qualification they missed. Never invent employers, dates, or accomplishments absent from the resume. Plain text, no markdown.

Matched skills (may be empty): %s
Missing/gap skills (may be empty): %s

Job description (may be empty):
%s

Resume mapping (may be empty):
%s`,
		jobTitle, jobCompany, score, strings.Join(matchedSkills, ", "), strings.Join(missingSkills, ", "),
		truncate(jobDescription, 4000), truncate(resumeContent(mapping), 4000))
	return c.Complete(ctx, "You are a candid, encouraging career coach.", prompt)
}

// JobHeader is the title, company and location a pasted job description names.
type JobHeader struct {
	Title    string `json:"title"`
	Company  string `json:"company"`
	Location string `json:"location"`
}

var jobHeaderSchema = map[string]any{
	"type": "object",
	"properties": map[string]any{
		"title":    map[string]any{"type": "string"},
		"company":  map[string]any{"type": "string"},
		"location": map[string]any{"type": "string"},
	},
	"required":             []string{"title", "company", "location"},
	"additionalProperties": false,
}

// ExtractJobHeader reads the role title, employer and location from a pasted
// job description. Unknown fields come back empty, never guessed.
func ExtractJobHeader(ctx context.Context, c *llm.Client, description string) (JobHeader, error) {
	if !c.Enabled() {
		return JobHeader{}, llm.NotConfigured()
	}
	prompt := fmt.Sprintf(`Read the job posting below and return the role title, the hiring company and the work location exactly as the posting states them. Use an empty string for anything the posting does not state; never guess a company from the product or a recruiter's agency.

Job posting:
%s`, truncate(description, 6000))
	raw, err := completeJSON(ctx, c, prompt, "job_header", jobHeaderSchema)
	if err != nil {
		return JobHeader{}, err
	}
	var out JobHeader
	if err := json.Unmarshal(raw, &out); err != nil {
		return JobHeader{}, err
	}
	out.Title, out.Company, out.Location = strings.TrimSpace(out.Title), strings.TrimSpace(out.Company), strings.TrimSpace(out.Location)
	return out, nil
}

// GenerateCoverLetterWithNotes is GenerateCoverLetter plus the candidate's own
// instructions (what to stress, what to leave out). Notes never override the
// rule against inventing facts.
func GenerateCoverLetterWithNotes(ctx context.Context, c *llm.Client, mapping json.RawMessage, jobTitle, jobCompany, jobDescription, tone, notes string) (string, error) {
	notes = strings.TrimSpace(notes)
	if notes == "" {
		return GenerateCoverLetter(ctx, c, mapping, jobTitle, jobCompany, jobDescription, tone)
	}
	if !c.Enabled() {
		return "", llm.NotConfigured()
	}
	if tone == "" {
		tone = "professional"
	}
	prompt := fmt.Sprintf(`Write a %s cover letter for a "%s" role at "%s". Use the resume mapping below for facts (experience, skills, projects) — never invent employers, dates, or accomplishments. Reference 2-3 concrete, relevant qualifications tied to the job description. Keep it under 350 words, no placeholders like [Company Name], and do not include a letterhead or date block — just the letter body.

Follow the candidate's notes where they do not conflict with those rules:
%s

Job description:
%s

Resume mapping:
%s`, tone, jobTitle, jobCompany, truncate(notes, 1500), truncate(jobDescription, 8000), resumeContent(mapping))
	return c.Complete(ctx, "You are a career coach who writes concise, factual, compelling cover letters.", prompt)
}

// FollowUpEmail is a short email subject and body.
type FollowUpEmail struct {
	Subject string `json:"subject"`
	Body    string `json:"body"`
}

var followUpEmailSchema = map[string]any{
	"type": "object",
	"properties": map[string]any{
		"subject": map[string]any{"type": "string"},
		"body":    map[string]any{"type": "string"},
	},
	"required":             []string{"subject", "body"},
	"additionalProperties": false,
}

// DraftFollowUpEmail writes a follow-up for an application. history is what
// happened so far (applied date, stage, the latest message); notes are the
// candidate's own instructions.
func DraftFollowUpEmail(ctx context.Context, c *llm.Client, candidateName, jobTitle, jobCompany, history, notes string) (FollowUpEmail, error) {
	if !c.Enabled() {
		return FollowUpEmail{}, llm.NotConfigured()
	}
	prompt := fmt.Sprintf(`Write a short, polite follow-up email from %q about the %q role at %q. Use only the facts in the history; never invent interview dates, names or promises. Ask one clear question about next steps. Keep the body under 120 words, sign off with the candidate's name, and use no placeholders like [Name].

History:
%s

Candidate's notes (follow them where they do not conflict with those rules):
%s`, firstNonEmpty(candidateName, "the candidate"), jobTitle, jobCompany, truncate(history, 3000), truncate(strings.TrimSpace(notes), 1000))
	raw, err := completeJSON(ctx, c, prompt, "follow_up_email", followUpEmailSchema)
	if err != nil {
		return FollowUpEmail{}, err
	}
	var out FollowUpEmail
	if err := json.Unmarshal(raw, &out); err != nil {
		return FollowUpEmail{}, err
	}
	out.Subject, out.Body = strings.TrimSpace(out.Subject), strings.TrimSpace(out.Body)
	return out, nil
}
