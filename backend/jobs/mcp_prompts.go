package jobs

import (
	"context"
	"slices"
	"strings"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mcp"
)

// findApplication opens every prompt about one tracked application. The person
// names it by title or company, because nobody knows an application ID by heart.
const findApplication = `Use this application: {{application}}. Find it with list_applications and read it with get_application. If more than one matches, ask me which.
`

func (h *Handler) mcpPrompts(p *jobcontract.Profile) []mcp.Prompt {
	application := mcp.TemplateArgument{
		Name: "application", Description: "Job title or company of a tracked application, or its ID.", Required: true,
		Complete: h.completeApplications(p, applicationLabel),
	}
	tones := []string{"concise", "warm", "direct", "formal"}

	return mcp.PromptsFrom([]mcp.PromptTemplate{
		{
			Name: "plan_job_search", Title: "Plan today's job search",
			Description: "Review the pipeline and prioritize follow-ups.",
			Requires:    []string{"get_pipeline_summary", "get_application"},
			Text: `Review my pipeline counts and follow-up suggestions with get_pipeline_summary. Check the top applications with get_application and give me three prioritized next steps with dates and reasons.
Draft only. Do not send messages or change anything.`,
		},
		{
			Name: "find_roles", Title: "Find roles that fit me",
			Description: "Rank saved roles that fit and plan where to look next.",
			Requires:    []string{"list_applications", "get_job"},
			Arguments: []mcp.TemplateArgument{
				{
					Name: "role", Description: "Role to look for. Leave empty to use your job preferences.",
					Values: []string{"software engineer", "frontend developer", "backend developer", "data analyst", "product designer", "product manager", "QA engineer"},
				},
				{Name: "place", Description: "City, region or country."},
				{Name: "remote", Description: "Where the work happens.", Values: []string{"remote only", "hybrid", "on site", "any"}},
				{Name: "seniority", Description: "Level.", Values: []string{"intern", "entry level", "mid level", "senior", "staff", "manager", "director"}},
			},
			Text: `Help me find roles that fit. {{if role}}Role: {{role}}.{{end}} {{if place}}Place: {{place}}.{{end}} {{if remote}}Work setup: {{remote}}.{{end}} {{if seniority}}Level: {{seniority}}.{{end}}
If get_preferences is available, fill the gaps from my job preferences. What I wrote above wins.
If list_resumes is available, find my active résumé, and read it if get_resume is available. Otherwise ask me for my main skills.
Look at my saved roles with list_applications and open the ones with a job ID with get_job. Rank up to five. For each, give one reason it fits and one gap.
These tools cannot search for open jobs. If you can search the web, find open roles and give me the link to each posting. If you cannot, give me five search phrases to paste into job sites.
Never list an opening you have not seen. If create_application is available, offer to track the roles I pick.`,
		},
		{
			Name: "tailor_application", Title: "Tailor my résumé for one job",
			Description: "Match your résumé to one posting and suggest honest edits.",
			Requires:    []string{"list_applications", "get_application", "get_job", "list_resumes", "get_resume"},
			Arguments: []mcp.TemplateArgument{
				application,
				{
					Name: "focus", Description: "What to bring forward.", Default: "skills in the posting",
					Values: []string{"skills in the posting", "results", "leadership", "career change"},
				},
			},
			Text: `Tailor my résumé for one job. Focus: {{focus}}.
` + findApplication + `Read the posting with get_job if the application has a job ID. If it has none, ask me to paste the posting.
Find my active résumé with list_resumes and read it with get_resume.
Show a table of the main requirements: what my résumé already proves, what is there but easy to miss, and what is missing.
Then suggest up to six edits as before and after, and a three-sentence opening for a cover letter.
Use only what is in my résumé or what I tell you. Do not add a skill, title, date or number that is not there. Show me the edits and do not save anything.`,
		},
		{
			Name: "prepare_for_role", Title: "Prepare for a role",
			Description: "Turn a job's requirements into a study plan using LinearBits Learn.",
			Requires:    []string{"get_job", "search_learning", "get_learning_progress"},
			Arguments: []mcp.TemplateArgument{
				{Name: "role", Description: "Target role or job ID to prepare for."},
			},
			Text: `{{if role}}Use get_job for {{role}}. If that is not a job ID, ask me for the posting.{{else}}Ask which job I want to prepare for if unclear, and read it with get_job.{{end}}
Compare its listed skills with my progress in get_learning_progress, distinguish evidence from assumptions, and use search_learning to find relevant exercises.
Propose a seven-day plan with links and one practice interview question. Do not change any records.`,
		},
		{
			Name: "prepare_interview_stage", Title: "Prepare for an interview stage",
			Description: "Likely questions, your own examples and a short plan for the next stage.",
			Requires:    []string{"list_applications", "get_application", "get_job"},
			Arguments: []mcp.TemplateArgument{
				application,
				{
					Name: "stage", Description: "Which stage is next.", Required: true,
					Values: []string{"recruiter call", "hiring manager", "technical", "system design", "take-home task", "panel", "final round"},
				},
				{Name: "time", Description: "Time you have to prepare.", Values: []string{"1 hour", "one evening", "3 days", "1 week"}},
			},
			Text: `Prepare me for my next interview. Stage: {{stage}}. {{if time}}Time I have: {{time}}.{{end}}
` + findApplication + `Read the posting with get_job if the application has a job ID. If list_application_timeline is available, check what happened in earlier stages.
Tell me what this stage usually tests. Give me eight likely questions, and say which come from the posting and which are common for the stage.
If get_resume is available, match my own experience to the four most important questions as situation, action and result. Leave a blank for any detail my résumé does not have.
If search_learning is available and the stage is technical, suggest up to three lessons or problems.
Finish with five questions I can ask them and a plan for the time I have. Then offer to practice one question at a time.`,
		},
		{
			Name: "draft_follow_up", Title: "Draft an application follow-up",
			Description: "Inspect an application and draft a concise, tailored follow-up message.",
			Requires:    []string{"get_application", "get_job"},
			Arguments: []mcp.TemplateArgument{
				{
					Name: "applicationId", Description: "Application ID to follow up on.", Required: true,
					Complete: h.completeApplications(p, func(a Application) string { return a.ID }),
				},
				{Name: "tone", Description: "Tone of the message.", Default: "concise and professional", Values: tones},
				{Name: "daysSince", Description: "Days since you last heard from them.", Values: []string{"3", "5", "7", "10", "14", "21"}},
			},
			Text: `Inspect application {{applicationId}} with get_application, and with get_job if it has a job ID.
Draft a follow-up message about my status and timeline. Tone: {{tone}}. {{if daysSince}}Days since I last heard from them: {{daysSince}}.{{else}}Work out how long it has been from the dates in the record.{{end}}
Keep it under 120 words, with a subject line, one reason I still want the role and one clear question. Do not apologize for writing.
Draft only. Do not send messages or modify records. Once I tell you I sent it, offer to record the follow-up if log_follow_up is available.`,
		},
		{
			Name: "thank_you_note", Title: "Write a thank-you note",
			Description: "A short note after an interview that mentions what you talked about.",
			Requires:    []string{"list_applications", "get_application"},
			Arguments: []mcp.TemplateArgument{
				application,
				{Name: "interviewer", Description: "Who you spoke with."},
				{Name: "topic", Description: "One thing you talked about."},
				{Name: "tone", Description: "Tone of the note.", Default: "warm", Values: tones},
			},
			Text: `Write a thank-you note after my interview. Tone: {{tone}}. {{if interviewer}}It is for {{interviewer}}.{{else}}Ask me who I spoke with.{{end}}
` + findApplication + `{{if topic}}Mention this from our talk: {{topic}}.{{else}}Ask me for one thing we talked about, so the note is not generic.{{end}}
Keep it under 100 words, with a subject line. Thank them, name the one thing, link it to how I can help, and end without pressure.
Give me one version, and a shorter one I can send as a chat message. These are drafts for me to send.`,
		},
		{
			Name: "weekly_pipeline_review", Title: "Review my job search this week",
			Description: "See what moved, what is stuck and what to do next week.",
			Requires:    []string{"get_pipeline_summary", "list_applications"},
			Arguments: []mcp.TemplateArgument{
				{
					Name: "focus", Description: "What to look at most.", Default: "everything",
					Values: []string{"everything", "follow-ups", "interviews", "stuck applications", "saved roles"},
				},
			},
			Text: `Review my job search for the past week. Focus: {{focus}}.
Start with the counts and follow-ups in get_pipeline_summary, then look through my open applications with list_applications.
If list_unread_mail is available, list employer mail I have not read. Bodies are not included, so do not guess what they say.
If list_application_timeline is available, use it to see when an application last moved.
Show what is new or moved this week, what has been quiet for more than ten days, and what needs me now. Give a date for each.
Suggest what to follow up, what to close and what to drop, with one reason each.
Finish with a plan for next week: three things to do, each with a day. If update_application is available, offer to update the ones I agree to.`,
		},
		{
			Name: "negotiation_notes", Title: "Prepare to negotiate an offer",
			Description: "Talking points, a fallback and wording for an offer conversation.",
			Requires:    []string{"list_applications", "get_application", "get_job"},
			Arguments: []mcp.TemplateArgument{
				application,
				{
					Name: "priority", Description: "What matters most to you.",
					Values: []string{"base salary", "signing bonus", "equity", "remote work", "start date", "job title", "paid time off"},
				},
				{Name: "target", Description: "What you want to ask for, in your own words."},
			},
			Text: `Help me prepare to negotiate an offer. {{if priority}}What matters most: {{priority}}.{{end}} {{if target}}What I want to ask for: {{target}}.{{end}}
` + findApplication + `Read the posting and its pay details with get_job if the application has a job ID.
Ask me for the written offer, my deadline and any other offer before you give numbers. Do not state market pay without a source I can check.
Then give me one page: what to ask for first and why, up to three reasons based on my real experience, what I could accept instead, and what I should not say.
Write the wording for a call and for an email. Add a polite reply in case they say no.
This is preparation, not legal or tax advice. Do not contact anyone.`,
		},
	})
}

func applicationLabel(a Application) string {
	title, company := strings.TrimSpace(a.JobTitle), strings.TrimSpace(a.JobCompany)
	if title == "" || company == "" {
		return title + company
	}
	return title + " at " + company
}

// completeApplications suggests the member's tracked applications as label
// writes them.
func (h *Handler) completeApplications(p *jobcontract.Profile, label func(Application) string) func(context.Context, string) ([]string, error) {
	return func(ctx context.Context, value string) ([]string, error) {
		out := []string{}
		if p == nil || h.repo == nil {
			return out, nil
		}
		value = strings.TrimSpace(value)
		// The tracker searches titles and companies apart, so a value that is
		// already "title at company" is looked up by its title.
		search, _, both := strings.Cut(value, " at ")
		page, err := h.repo.ListApplications(ctx, p.ID, 20, 0, "", search)
		if err != nil {
			return out, nil //nolint:nilerr // no suggestions beats a failed completion
		}
		for _, a := range page.Applications {
			text := label(a)
			if text == "" || slices.Contains(out, text) || (both && !strings.Contains(strings.ToLower(applicationLabel(a)), strings.ToLower(value))) {
				continue
			}
			out = append(out, text)
		}
		return out, nil
	}
}
