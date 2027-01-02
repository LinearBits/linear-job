package jobs

import (
	"context"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mcp"

	"github.com/LinearBits/linear-job/access"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// SmartApplyPlanRequest evaluates any tracked application, catalog job, or raw
// posting URL/JD to recommend the optimal application channel, résumé, and fixes.
type SmartApplyPlanRequest struct {
	ApplicationID string `json:"applicationId"`
	JobID         string `json:"jobId"`
	Title         string `json:"title"`
	Company       string `json:"company"`
	URL           string `json:"url"`
	ApplyEmail    string `json:"applyEmail"`
	Description   string `json:"description"`
}

// SmartApplyActionItem is a concrete pre-apply fix or optimization step.
type SmartApplyActionItem struct {
	Code       string `json:"code"`
	Severity   string `json:"severity"` // "blocker" | "warning" | "tip"
	Label      string `json:"label"`
	Detail     string `json:"detail"`
	ActionPath string `json:"actionPath,omitempty"`
}

// SmartApplyPlan is the deterministic pre-apply execution blueprint.
type SmartApplyPlan struct {
	RecommendedChannel string                 `json:"recommendedChannel"` // "first_party" | "email" | "ai_apply" | "assisted"
	AvailableChannels  []string               `json:"availableChannels"`
	ConfidenceScore    int                    `json:"confidenceScore"` // 0..100
	ReadyToApply       bool                   `json:"readyToApply"`
	Eligible           bool                   `json:"eligible"`
	EligibilityReason  string                 `json:"eligibilityReason,omitempty"`
	ATS                ATSAdapterSpec         `json:"ats"`
	ApplyEmail         string                 `json:"applyEmail,omitempty"`
	ApplyURL           string                 `json:"applyUrl,omitempty"`
	RecommendedResume  *ResumeRecommendation  `json:"recommendedResume,omitempty"`
	ResumeOptions      []ResumeRecommendation `json:"resumeOptions"`
	MissingVaultFields []string               `json:"missingVaultFields"`
	ReapplyConflict    *ReapplyConflict       `json:"reapplyConflict,omitempty"`
	HasApplyInbox      bool                   `json:"hasApplyInbox"`
	ExtensionConnected bool                   `json:"extensionConnected"`
	EstimatedSeconds   int                    `json:"estimatedSeconds"`
	ActionItems        []SmartApplyActionItem `json:"actionItems"`
}

func init() {
	RegisterFeatureModule(StaticFeatureModule{
		ID:          "smart-apply",
		Group:       "apply",
		Description: "Unified Smart Apply Readiness Planner and One-Click Express Apply Pipeline.",
		Workspace:   "apply",
		Endpoints: []string{
			"POST /api/jobs/apply/plan",
			"POST /api/jobs/apply/express",
		},
		Mount: func(h *Handler, mux access.Router) {
			mux.HandleFunc("POST /api/jobs/apply/plan", h.handleSmartApplyPlan)
			mux.HandleFunc("POST /api/jobs/apply/express", h.handleExpressApply)
		},
		ToolsFn: func(_ context.Context, h *Handler, p *jobcontract.Profile) []mcp.Tool {
			return []mcp.Tool{
				{
					Scope:       scopeRead,
					Name:        "plan_application",
					Title:       "Plan best way to apply for a job",
					Description: "Evaluates eligibility, ATS compatibility, best résumé, vault readiness, and recommended apply channel for a job or tracked application.",
					InputSchema: mcp.Input(mcp.Fields{
						"applicationId": mcp.Text("Tracked application UUID (optional).", 36),
						"jobId":         mcp.Text("Job posting UUID (optional).", 36),
						"title":         mcp.Text("Role title if evaluating an untracked role.", 160),
						"company":       mcp.Text("Employer name.", 160),
						"url":           mcp.Text("Application URL.", 400),
						"description":   mcp.Text("Job description excerpt.", 4000),
					}),
					Annotations: mcp.ReadOnly(),
					Run: func(ctx context.Context, args map[string]any) (any, error) {
						req := SmartApplyPlanRequest{
							ApplicationID: argString(args, "applicationId"),
							JobID:         argString(args, "jobId"),
							Title:         argString(args, "title"),
							Company:       argString(args, "company"),
							URL:           argString(args, "url"),
							Description:   argString(args, "description"),
						}
						return h.buildSmartApplyPlan(ctx, p, req), nil
					},
				},
			}
		},
	})
}

func (h *Handler) handleSmartApplyPlan(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireMember(w, r)
	if !ok {
		return
	}
	var req SmartApplyPlanRequest
	if !decodeJSONBody(w, r, &req) {
		return
	}
	if strings.TrimSpace(req.ApplicationID) == "" && strings.TrimSpace(req.JobID) == "" &&
		strings.TrimSpace(req.URL) == "" && strings.TrimSpace(req.Title) == "" && strings.TrimSpace(req.Description) == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "missing_target",
			"Provide an applicationId, jobId, url, title, or job description to plan an application.")
		return
	}
	if jid := strings.TrimSpace(req.JobID); jid != "" {
		if _, err := database.ParseUUID(jid); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "invalid_id", "invalid jobId")
			return
		}
		visible, err := h.jobVisibleTo(r.Context(), jid, p.ID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return
		}
		if !visible {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "not_found", "job not found")
			return
		}
		if h.repo != nil {
			job, err := h.repo.GetJob(r.Context(), jid)
			if err != nil || job == nil || (job.OwnerProfileID != "" && job.OwnerProfileID != p.ID) {
				httputil.WriteErrForRequest(w, r, http.StatusNotFound, "not_found", "job not found")
				return
			}
		}
	}
	plan := h.buildSmartApplyPlan(r.Context(), p, req)
	writeNoStoreJSON(w, http.StatusOK, plan)
}

func (h *Handler) buildSmartApplyPlan(ctx context.Context, p *jobcontract.Profile, req SmartApplyPlanRequest) SmartApplyPlan {
	plan := SmartApplyPlan{
		Eligible:           true,
		AvailableChannels:  []string{"assisted"},
		ResumeOptions:      []ResumeRecommendation{},
		MissingVaultFields: []string{},
		ActionItems:        []SmartApplyActionItem{},
	}

	var app *Application
	var job *JobDetail
	if id := strings.TrimSpace(req.ApplicationID); id != "" {
		if _, err := database.ParseUUID(id); err == nil && h.repo != nil {
			if loaded, err := h.repo.GetApplication(ctx, id, p.ID); err == nil && loaded != nil {
				app = loaded
			}
		}
	}
	jobID := strings.TrimSpace(req.JobID)
	if jobID == "" && app != nil {
		jobID = app.JobID
	}
	if jobID != "" {
		if _, err := database.ParseUUID(jobID); err == nil && h.repo != nil {
			visible, verr := h.jobVisibleTo(ctx, jobID, p.ID)
			if verr == nil && visible {
				if loaded, err := h.repo.GetJob(ctx, jobID); err == nil && loaded != nil &&
					(loaded.OwnerProfileID == "" || loaded.OwnerProfileID == p.ID) {
					job = loaded
				}
			}
		}
	}

	title := firstNonEmpty(strings.TrimSpace(req.Title), appFieldOrEmpty(app, func(a *Application) string { return a.JobTitle }), jobFieldOrEmpty(job, func(j *JobDetail) string { return j.Title }))
	company := firstNonEmpty(strings.TrimSpace(req.Company), appFieldOrEmpty(app, func(a *Application) string { return a.JobCompany }), jobFieldOrEmpty(job, func(j *JobDetail) string { return j.CompanyName }))
	desc := strings.TrimSpace(req.Description)
	if desc == "" && job != nil {
		desc = job.Description
	}
	if desc == "" && app != nil {
		desc = app.CapturedDescription
	}
	applyURL := firstNonEmpty(strings.TrimSpace(req.URL), jobFieldOrEmpty(job, func(j *JobDetail) string { return j.ApplyURL }), appFieldOrEmpty(app, func(a *Application) string { return firstNonEmpty(a.ApplyURL, a.SourceURL, a.CanonicalURL) }))
	storedEmail := strings.TrimSpace(req.ApplyEmail)
	if storedEmail == "" && job != nil {
		storedEmail = job.ApplyEmail
	}
	applyEmail := firstNonEmpty(ResolveApplyEmail(storedEmail, applyURL), ExtractMailto(applyURL))
	plan.ApplyEmail = applyEmail
	plan.ApplyURL = safeApplyURL(applyURL)

	sourceHint := ""
	if job != nil {
		sourceHint = job.Source
	} else if app != nil {
		sourceHint = app.ATSProvider
	}
	plan.ATS = LookupATSAdapter(applyURL, sourceHint)
	plan.EstimatedSeconds = plan.ATS.TypicalFillSeconds
	if plan.EstimatedSeconds <= 0 {
		plan.EstimatedSeconds = 45
	}

	if job != nil {
		if res := job.applicationEligibility(); !res.CanApply {
			plan.Eligible = false
			plan.EligibilityReason = res.Reason
			plan.ActionItems = append(plan.ActionItems, SmartApplyActionItem{
				Code:     "posting_ineligible",
				Severity: "blocker",
				Label:    "Posting is not currently eligible",
				Detail:   res.Reason,
			})
		}
	}

	if app != nil && h.storesView().aiApplyStore != nil {
		cooldown := 30
		if settings, err := h.storesView().aiApplyStore.GetAIApplySettings(ctx, p.ID); err == nil && settings.ReapplyCooldownDays > 0 {
			cooldown = settings.ReapplyCooldownDays
		}
		if conflict, err := h.checkApplicationReapplyConflict(ctx, p.ID, app, cooldown); err == nil && conflict != nil {
			plan.ReapplyConflict = conflict
			plan.ActionItems = append(plan.ActionItems, SmartApplyActionItem{
				Code:     "reapply_cooldown",
				Severity: "warning",
				Label:    "Recent application to this employer",
				Detail:   "You applied to a similar role here recently. Review before re-applying.",
			})
		}
	}

	var vault *ApplicantProfile
	if h.repo != nil {
		vault, _ = h.repo.GetApplicantProfile(ctx, p.ID)
	}
	plan.MissingVaultFields = missingVaultEssentials(vault)
	if len(plan.MissingVaultFields) > 0 {
		plan.ActionItems = append(plan.ActionItems, SmartApplyActionItem{
			Code:       "vault_incomplete",
			Severity:   "warning",
			Label:      "Complete applicant profile essentials",
			Detail:     "Missing: " + strings.Join(plan.MissingVaultFields, ", "),
			ActionPath: "/jobs/apply/profile",
		})
	}
	if vault != nil && vault.ApplyInboxEnabled && strings.TrimSpace(vault.ApplyInboxAddress) != "" {
		plan.HasApplyInbox = true
	}
	plan.ExtensionConnected = h.extensionRunner(ctx, p.ID).Connected

	rec := h.recommendResumesForJob(ctx, p.ID, JobMatchData{
		ID: jobID, Title: title, CompanyName: company, Description: desc,
	})
	plan.ResumeOptions = rec.Recommendations
	if len(rec.Recommendations) > 0 {
		top := rec.Recommendations[0]
		plan.RecommendedResume = &top
	} else {
		plan.ActionItems = append(plan.ActionItems, SmartApplyActionItem{
			Code:       "missing_resume",
			Severity:   "blocker",
			Label:      "Upload or create a résumé",
			Detail:     "Add at least one résumé in Résumé Studio before submitting.",
			ActionPath: "/jobs/resumes",
		})
	}

	isFirstParty := job != nil && (strings.EqualFold(job.Source, "employer") ||
		strings.EqualFold(job.ApplicationChannel, "internal") ||
		strings.HasPrefix(strings.ToLower(strings.TrimSpace(applyURL)), "/jobs/"))
	if isFirstParty {
		plan.ATS = LookupATSAdapter("", "linearbits")
		plan.EstimatedSeconds = plan.ATS.TypicalFillSeconds
		plan.AvailableChannels = append([]string{"first_party"}, plan.AvailableChannels...)
	}
	if applyEmail != "" {
		plan.AvailableChannels = append([]string{"email"}, plan.AvailableChannels...)
	}
	canBrowserAI := plan.ApplyURL != "" && !aiApplyJobBoardURL(plan.ApplyURL)
	if canBrowserAI {
		plan.AvailableChannels = append(plan.AvailableChannels, "ai_apply")
	}

	switch {
	case isFirstParty:
		plan.RecommendedChannel = "first_party"
		plan.EstimatedSeconds = 5
	case applyEmail != "" && plan.HasApplyInbox:
		plan.RecommendedChannel = "email"
		plan.EstimatedSeconds = 10
	case canBrowserAI && (plan.ATS.AutomationTier == "full" || plan.ExtensionConnected):
		plan.RecommendedChannel = "ai_apply"
	default:
		plan.RecommendedChannel = "assisted"
	}

	if plan.RecommendedChannel == "ai_apply" && !plan.ExtensionConnected {
		plan.ActionItems = append(plan.ActionItems, SmartApplyActionItem{
			Code:       "connect_companion",
			Severity:   "tip",
			Label:      "Connect Job Companion for browser submission",
			Detail:     "You can queue now and Job Companion will submit automatically once paired.",
			ActionPath: "/jobs/settings/connections",
		})
	}
	if aiApplyJobBoardURL(applyURL) {
		plan.ActionItems = append(plan.ActionItems, SmartApplyActionItem{
			Code:     "job_board_url",
			Severity: "tip",
			Label:    "Job board link detected",
			Detail:   "Use Assisted Apply on the board or paste the employer's direct ATS URL to unlock AI Apply.",
		})
	}

	score := 40
	if plan.Eligible {
		score += 15
	} else {
		score -= 35
	}
	if plan.RecommendedResume != nil {
		score += 15
		if plan.RecommendedResume.Score >= 70 {
			score += 10
		}
	}
	if len(plan.MissingVaultFields) == 0 {
		score += 10
	}
	if plan.HasApplyInbox {
		score += 5
	}
	if plan.ATS.AutomationTier == "native" || plan.ATS.AutomationTier == "full" {
		score += 5
	}
	if plan.ReapplyConflict != nil {
		score -= 15
	}
	plan.ConfidenceScore = min(max(score, 0), 100)
	plan.ReadyToApply = plan.Eligible && plan.RecommendedResume != nil
	return plan
}

func appFieldOrEmpty(a *Application, fn func(*Application) string) string {
	if a == nil {
		return ""
	}
	return fn(a)
}

func jobFieldOrEmpty(j *JobDetail, fn func(*JobDetail) string) string {
	if j == nil {
		return ""
	}
	return fn(j)
}
