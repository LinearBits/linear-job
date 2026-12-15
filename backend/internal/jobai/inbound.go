package jobai

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/LinearBits/linear-bits/shared/llm"
)

// The enum mirrors the vocabulary documented on
// linear_job.jobtrace_email_messages.label (migration 050). That column is free
// text so the list can grow without a migration, but a value outside this set
// would not match the label index's callers, so keep the two in sync.
var emailClassificationSchema = map[string]any{
	"type": "object",
	"properties": map[string]any{
		"label": map[string]any{
			"type": "string",
			"enum": []string{
				"rejection", "interview", "offer", "assessment_invite", "incomplete_application",
				"application_confirmation", "eeo_form", "recruiter", "newsletter", "auto_reply", "other",
			},
		},
		"confidence":     map[string]any{"type": "integer"},
		"summary":        map[string]any{"type": "string"},
		"starts_at":      map[string]any{"type": "string"},
		"ends_at":        map[string]any{"type": "string"},
		"timezone":       map[string]any{"type": "string"},
		"location":       map[string]any{"type": "string"},
		"action_url":     map[string]any{"type": "string"},
		"recruiter_name": map[string]any{"type": "string"},
		"recruiter_role": map[string]any{"type": "string"},
		"company_name":   map[string]any{"type": "string"},
		"job_title":      map[string]any{"type": "string"},
	},
	"required": []string{
		"label", "confidence", "summary", "starts_at", "ends_at",
		"timezone", "location", "action_url",
		"recruiter_name", "recruiter_role", "company_name", "job_title",
	},
	llm.OptionalKeyword:    []string{"recruiter_name", "recruiter_role", "company_name", "job_title"},
	"additionalProperties": false,
}

// ClassifyInboundEmail categorises one message that arrived in a candidate's
// apply inbox so the mailbox can label it, returning the label, a 0-100
// confidence, and a one-line summary. Callers must treat an error as "leave the
// message unlabeled" — classification is never a reason to drop the mail.
func ClassifyInboundEmail(ctx context.Context, c *llm.Client, subject, from, bodyText string) (json.RawMessage, error) {
	if !c.Enabled() {
		return nil, llm.NotConfigured()
	}
	prompt := fmt.Sprintf(`Classify this email, sent to a job candidate's application inbox, into exactly one label.

rejection                — the application was declined.
interview                — invites the candidate to talk to a human (call, screen, onsite) or to pick a time.
offer                    — extends or discusses a job offer, contract, or start date.
assessment_invite        — asks the candidate to complete an assessment, test, take-home, or coding challenge.
incomplete_application   — the application is not finished: missing details, a step to complete, or a link to continue applying.
application_confirmation — confirms the application was received or submitted.
eeo_form                 — asks for a voluntary equal-opportunity or diversity self-identification form.
recruiter                — a person (recruiter, hiring manager) reaching out or following up who fits none of the above.
newsletter               — job alerts, marketing, newsletters, or other bulk mail.
auto_reply               — machine-generated noise such as out-of-office replies.
other                    — anything that fits none of the above.

Judge by intent, not tone: a rejection stays "rejection" however warmly it is written, and a receipt stays "application_confirmation" even when it is personalised. If a message both rejects and invites a future application, prefer "rejection". If it both confirms receipt and asks for a missing step, prefer "incomplete_application". Set confidence 0-100 for how certain you are, and summarise the message in one short sentence for the candidate. Never invent details the email does not contain.

For an interview email, extract a concrete confirmed start and end only when the message states an unambiguous date, time, and timezone. Return RFC3339 timestamps with an explicit offset. If duration is omitted, set ends_at to 30 minutes after starts_at. If the candidate still has to pick a time, or the timezone is ambiguous, leave both timestamps empty. Return an IANA timezone only when it is explicit or unambiguous, the meeting place or video-call URL in location, and the employer's scheduling or meeting URL in action_url. For every non-interview label, leave starts_at, ends_at, timezone, location, and action_url empty.

Also extract recruiter_name, recruiter_role, company_name, and job_title when explicitly stated in the email (otherwise empty strings). Never guess or invent names, companies, or titles.

Current UTC time: %s

From: %s
Subject: %s
Body: %s`,
		time.Now().UTC().Format(time.RFC3339), truncate(from, 200), truncate(subject, 400), truncate(bodyText, 4000))
	return completeJSON(ctx, c, prompt, "email_classification", emailClassificationSchema)
}
