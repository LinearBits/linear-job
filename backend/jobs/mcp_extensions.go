package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mcp"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// MCPConnectorAllowed checks whether Jobs MCP tools/resources are active for p.
func (h *Handler) MCPConnectorAllowed(ctx context.Context, p *jobcontract.Profile) bool {
	if h == nil {
		return false
	}
	if !h.mcpEnabled(ctx, jobcontract.FlagJobs) || !h.mcpEnabled(ctx, jobcontract.FlagJobsConnectors) {
		return false
	}
	return h.connectorAllowed(ctx, p)
}

// MCPContribution exposes all Jobs MCP tools, resources, templates, and prompts
// to the LinearBits host MCP server.
func (h *Handler) MCPContribution(ctx context.Context, p *jobcontract.Profile) jobcontract.MCPContribution {
	if h == nil {
		return jobcontract.MCPContribution{}
	}
	return jobcontract.MCPContribution{
		Tools:             h.jobsMCPTools(ctx, p),
		Resources:         h.mcpResources(ctx, p),
		ResourceTemplates: h.mcpResourceTemplates(ctx, p),
		Prompts:           h.mcpPrompts(),
	}
}

func (h *Handler) mcpExtendedTools(ctx context.Context, p *jobcontract.Profile, add func(mcp.Tool, func(context.Context, *Handler, *jobcontract.Profile, map[string]any) (any, error), ...jobcontract.FeatureFlagKey)) {
	add(mcp.Tool{
		Name: "list_resumes", Title: "List uploaded résumés",
		Description: "List your uploaded résumés and tailored variants with active selection.",
		InputSchema: mcp.Input(nil),
	}, mcpListResumes, jobcontract.FlagJobsResumes)

	add(mcp.Tool{
		Name: "get_resume", Title: "Inspect a résumé",
		Description: "Read structured sections (summary, skills, experience titles, education) of one owned résumé without raw PII.",
		InputSchema: mcp.Input(mcp.Fields{"resumeId": mcp.Text("Resume UUID from list_resumes.", 36)}, "resumeId"),
	}, mcpGetResume, jobcontract.FlagJobsResumes)

	add(mcp.Tool{
		Name: "list_cover_letters", Title: "List cover letters",
		Description: "List saved cover letters with linked role and company metadata.",
		InputSchema: mcp.Input(mcp.Fields{"limit": mcp.Integer(1, 25)}),
	}, mcpListCoverLetters, jobcontract.FlagJobsWritingKit)

	add(mcp.Tool{
		Name: "list_answers", Title: "List application vault answers",
		Description: "List reusable application Q&A entries in your vault.",
		InputSchema: mcp.Input(mcp.Fields{"limit": mcp.Integer(1, 25)}),
	}, mcpListAnswers, jobcontract.FlagJobsWritingKit)

	add(mcp.Tool{
		Name: "update_application_note", Title: "Update application tracker notes", Scope: scopeWrite,
		Annotations: mcp.Hints{Idempotent: true},
		Description: "Update notes on a tracked application after explicit confirmation.",
		InputSchema: mcp.Input(mcp.Fields{
			"applicationId": mcp.Text("Application ID from list_applications.", 36),
			"notes":         mcp.Text("Updated note text for this application.", 1000),
		}, "applicationId", "notes"),
	}, mcpUpdateApplicationNote)

	h.mcpTrackerTools(ctx, p, add)
}

func (h *Handler) mcpResources(ctx context.Context, p *jobcontract.Profile) []mcp.Resource {
	resources := []mcp.Resource{
		{
			URI:         "linearbits://jobs/pipeline",
			Name:        "jobs_pipeline",
			Title:       "Application pipeline summary",
			Description: "Application counts by status and prioritized follow-up queue.",
			MIMEType:    "application/json",
			Scope:       scopeRead,
			Read: func(rCtx context.Context, uri string) (*mcp.ResourceContents, error) {
				if p == nil {
					return nil, mcp.UserError("Sign in required.")
				}
				out, err := mcpGetPipelineSummary(rCtx, h, p, map[string]any{"limit": float64(10)})
				if err != nil {
					return nil, mcpTranslateUserError(err)
				}
				raw, _ := json.MarshalIndent(out, "", "  ")
				return &mcp.ResourceContents{URI: uri, MIMEType: "application/json", Text: string(raw)}, nil
			},
		},
	}
	if h.mcpEnabled(ctx, jobcontract.FlagJobsAiApply) {
		resources = append(resources,
			mcp.Resource{
				URI:         "linearbits://jobs/preferences",
				Name:        "jobs_preferences",
				Title:       "Job search preferences",
				Description: "Target titles, places, levels, compensation floor, and role searches.",
				MIMEType:    "application/json",
				Scope:       scopeRead,
				Read: func(rCtx context.Context, uri string) (*mcp.ResourceContents, error) {
					if p == nil {
						return nil, mcp.UserError("Sign in required.")
					}
					out, err := mcpGetPreferences(rCtx, h, p, nil)
					if err != nil {
						return nil, mcpTranslateUserError(err)
					}
					raw, _ := json.MarshalIndent(out, "", "  ")
					return &mcp.ResourceContents{URI: uri, MIMEType: "application/json", Text: string(raw)}, nil
				},
			},
			mcp.Resource{
				URI:         "linearbits://jobs/credits",
				Name:        "jobs_credits",
				Title:       "AI Apply credits",
				Description: "Remaining AI Apply credits and monthly allowance.",
				MIMEType:    "application/json",
				Scope:       scopeRead,
				Read: func(rCtx context.Context, uri string) (*mcp.ResourceContents, error) {
					if p == nil {
						return nil, mcp.UserError("Sign in required.")
					}
					out, err := mcpGetCredits(rCtx, h, p, nil)
					if err != nil {
						return nil, mcpTranslateUserError(err)
					}
					raw, _ := json.MarshalIndent(out, "", "  ")
					return &mcp.ResourceContents{URI: uri, MIMEType: "application/json", Text: string(raw)}, nil
				},
			},
		)
	}
	return resources
}

func (h *Handler) mcpResourceTemplates(_ context.Context, p *jobcontract.Profile) []mcp.ResourceTemplate {
	return []mcp.ResourceTemplate{
		{
			URITemplate: "linearbits://jobs/posting/{id}",
			Name:        "job_posting",
			Title:       "Job posting details",
			Description: "Inspect an active job posting, skills, eligibility, and salary benchmark.",
			MIMEType:    "application/json",
			Scope:       scopeRead,
			Match:       func(uri string) bool { return strings.HasPrefix(uri, "linearbits://jobs/posting/") },
			Read: func(rCtx context.Context, uri string) (*mcp.ResourceContents, error) {
				if p == nil {
					return nil, mcp.UserError("Sign in required.")
				}
				id := strings.TrimPrefix(uri, "linearbits://jobs/posting/")
				out, err := mcpGetJob(rCtx, h, p, map[string]any{"jobId": id})
				if err != nil {
					return nil, mcpTranslateUserError(err)
				}
				raw, _ := json.MarshalIndent(out, "", "  ")
				return &mcp.ResourceContents{URI: uri, MIMEType: "application/json", Text: string(raw)}, nil
			},
		},
		{
			URITemplate: "linearbits://jobs/application/{id}",
			Name:        "job_application",
			Title:       "Tracked job application",
			Description: "Inspect one tracked application's role, status, dates, and kit readiness.",
			MIMEType:    "application/json",
			Scope:       scopeRead,
			Match:       func(uri string) bool { return strings.HasPrefix(uri, "linearbits://jobs/application/") },
			Read: func(rCtx context.Context, uri string) (*mcp.ResourceContents, error) {
				if p == nil {
					return nil, mcp.UserError("Sign in required.")
				}
				id := strings.TrimPrefix(uri, "linearbits://jobs/application/")
				out, err := mcpGetApplication(rCtx, h, p, map[string]any{"applicationId": id})
				if err != nil {
					return nil, mcpTranslateUserError(err)
				}
				raw, _ := json.MarshalIndent(out, "", "  ")
				return &mcp.ResourceContents{URI: uri, MIMEType: "application/json", Text: string(raw)}, nil
			},
			Complete: func(rCtx context.Context, argName, val string) ([]string, error) {
				if p == nil || argName != "id" || h.repo == nil {
					return []string{}, nil
				}
				page, err := h.repo.ListApplications(rCtx, p.ID, 10, 0, "", val)
				if err != nil {
					return []string{}, nil
				}
				ids := make([]string, 0, len(page.Applications))
				for _, a := range page.Applications {
					ids = append(ids, a.ID)
				}
				return ids, nil
			},
		},
	}
}

func (h *Handler) mcpPrompts() []mcp.Prompt {
	return []mcp.Prompt{
		{
			Name: "plan_job_search", Title: "Plan today's job search",
			Description: "Review the pipeline and prioritize follow-ups.",
			Requires:    []string{"get_pipeline_summary", "get_application"},
			Text:        "Review my pipeline counts and follow-up suggestions. Check the top applications and give me three prioritized next steps with dates and reasons. Draft only. Do not send messages or change anything.",
		},
		{
			Name: "prepare_for_role", Title: "Prepare for a role",
			Description: "Turn a job's requirements into a study plan using LinearBits Learn.",
			Requires:    []string{"get_job", "search_learning", "get_learning_progress"},
			Arguments: []mcp.PromptArgument{
				{Name: "role", Description: "Optional target role or job ID to prepare for.", Required: false},
			},
			Render: func(_ context.Context, args map[string]string) (string, error) {
				if role := strings.TrimSpace(args["role"]); role != "" {
					return "Use get_job for \"" + role + "\". Compare its listed skills with my learning progress, distinguish evidence from assumptions, and use search_learning to find relevant exercises. Propose a seven-day plan with links and one practice interview question. Do not change any records.", nil
				}
				return "Ask which job I want to prepare for if unclear. Compare its listed skills with my learning progress, distinguish evidence from assumptions, and use search_learning to find relevant exercises. Propose a seven-day plan with links and one practice interview question. Do not change any records.", nil
			},
		},
		{
			Name: "draft_follow_up", Title: "Draft an application follow-up",
			Description: "Inspect an application and draft a concise, tailored follow-up message.",
			Requires:    []string{"get_application"},
			Arguments: []mcp.PromptArgument{
				{Name: "applicationId", Description: "Application ID to follow up on.", Required: true},
				{Name: "tone", Description: "Optional tone (concise, warm, direct).", Required: false},
			},
			Render: func(_ context.Context, args map[string]string) (string, error) {
				appID := strings.TrimSpace(args["applicationId"])
				if appID == "" {
					return "", mcp.UserError("Provide an application ID.")
				}
				tone := strings.TrimSpace(args["tone"])
				if tone == "" {
					tone = "concise and professional"
				}
				return "Inspect application " + appID + " with get_application (and get_job if jobId is present). Draft a " + tone + " follow-up message referencing my status and timeline. Draft only — do not send messages or modify records.", nil
			},
		},
	}
}

func mcpTranslateUserError(err error) error {
	var userErr mcpUserError
	if errors.As(err, &userErr) {
		return mcp.UserError(userErr.Error())
	}
	return err
}

func mcpListResumes(ctx context.Context, h *Handler, p *jobcontract.Profile, _ map[string]any) (any, error) {
	if h.resumes == nil {
		return map[string]any{"resumes": []any{}}, nil
	}
	activeID, activeVariantID, _, _ := h.preferredExtensionResumeSelection(ctx, p.ID)
	cat, ok := h.resumes.(extensionResumeCatalogSource)
	if !ok {
		return map[string]any{"activeResumeId": activeID, "activeResumeVariantId": activeVariantID, "resumes": []any{}}, nil
	}
	raw, err := cat.ExtensionResumeCatalog(ctx, p.ID)
	if err != nil {
		return nil, err
	}
	var items any = []any{}
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &items)
	}
	return map[string]any{
		"activeResumeId":        activeID,
		"activeResumeVariantId": activeVariantID,
		"resumes":               items,
	}, nil
}

func mcpGetResume(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	if h.resumes == nil {
		return nil, mcpUserError{"Résumés are unavailable."}
	}
	id := argString(args, "resumeId")
	if _, err := database.ParseUUID(id); err != nil {
		return nil, mcpUserError{"Give a résumé UUID from list_resumes."}
	}
	raw, found, err := h.resumes.ResumeMappingForOwner(ctx, id, p.ID)
	if err != nil {
		return nil, err
	}
	if !found {
		return nil, mcpUserError{"No such résumé."}
	}
	var mapped map[string]any
	if json.Unmarshal(raw, &mapped) != nil || mapped == nil {
		return nil, mcpUserError{"Unable to read résumé structure."}
	}
	// Redact contact email/phone/address from MCP output unless profile:read is
	// also granted, while preserving headline/skills/experience/education.
	if !mcp.HasScope(ctx, "profile:read") {
		if contact, ok := mapped["contact"].(map[string]any); ok {
			delete(contact, "email")
			delete(contact, "phone")
			delete(contact, "address")
		}
	}
	return map[string]any{"id": id, "mapping": mapped}, nil
}

func mcpListCoverLetters(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	if h.repo == nil {
		return map[string]any{"coverLetters": []map[string]any{}}, nil
	}
	limit := argInt(args, "limit", 10, 1, 25)
	rows, err := h.repo.PageCoverLetters(ctx, p.ID, "", limit, 0)
	if err != nil {
		return nil, err
	}
	items := make([]map[string]any, 0, len(rows))
	for _, cl := range rows {
		items = append(items, map[string]any{
			"id":         cl.ID,
			"title":      clampLen(cl.Title, maxTitleLen),
			"jobTitle":   clampLen(cl.JobTitle, maxTitleLen),
			"jobCompany": clampLen(cl.JobCompany, maxShortFieldLen),
			"tone":       cl.Tone,
			"updatedAt":  cl.UpdatedAt,
		})
	}
	return map[string]any{"coverLetters": items}, nil
}

func mcpListAnswers(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	if h.repo == nil {
		return map[string]any{"answers": []map[string]any{}}, nil
	}
	limit := argInt(args, "limit", 10, 1, 25)
	page, err := h.repo.PageAnswers(ctx, p.ID, "", "", limit, 0, nil)
	if err != nil {
		return nil, err
	}
	items := make([]map[string]any, 0, len(page.Answers))
	for _, ans := range page.Answers {
		items = append(items, map[string]any{
			"id":        ans.ID,
			"category":  ans.Category,
			"question":  clampLen(ans.Question, 240),
			"answer":    clampLen(ans.Answer, 600),
			"isDefault": ans.IsDefault,
		})
	}
	return map[string]any{"answers": items, "totals": page.Totals}, nil
}

func mcpUpdateApplicationNote(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	if h.repo == nil {
		return nil, mcpUserError{"Application tracker is unavailable."}
	}
	id := argString(args, "applicationId")
	if _, err := database.ParseUUID(id); err != nil {
		return nil, mcpUserError{"Give an application id from list_applications."}
	}
	notes := clampLen(argString(args, "notes"), 1000)
	updated, err := h.repo.UpdateApplication(ctx, id, p.ID, ApplicationUpdate{Notes: &notes})
	if err != nil {
		return nil, err
	}
	if updated == nil {
		return nil, mcpUserError{"No such application."}
	}
	h.publishApplication(p.ID, updated, ApplicationChangeSourceWeb)
	return map[string]any{"application": appBrief(*updated), "notes": updated.Notes}, nil
}
