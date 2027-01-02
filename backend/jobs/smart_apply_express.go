package jobs

import (
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/pgtext"
	"github.com/google/uuid"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// ExpressApplyRequest executes a streamlined 1-step save + attach + apply flow.
type ExpressApplyRequest struct {
	ApplicationID       string   `json:"applicationId"`
	JobID               string   `json:"jobId"`
	Title               string   `json:"title"`
	Company             string   `json:"company"`
	Location            string   `json:"location"`
	URL                 string   `json:"url"`
	Description         string   `json:"description"`
	Channel             string   `json:"channel"` // "auto" | "assisted" | "ai_apply" | "save_only"
	ResumeID            string   `json:"resumeId"`
	ResumeVariantID     string   `json:"resumeVariantId"`
	Notes               string   `json:"notes"`
	Priority            string   `json:"priority"`
	Tags                []string `json:"tags"`
	FollowUpDays        int      `json:"followUpDays"`
	ForceReapply        bool     `json:"forceReapply"`
	ConfirmNotSubmitted bool     `json:"confirmNotSubmitted"`
}

// ExpressApplyResponse reports the exact outcome of an Express Apply run.
type ExpressApplyResponse struct {
	Channel        string       `json:"channel"`
	Status         string       `json:"status"` // "applied" | "queued" | "saved" | "skipped"
	Application    *Application `json:"application,omitempty"`
	Run            *AIApplyRun  `json:"run,omitempty"`
	CreatedApp     bool         `json:"createdApplication"`
	ResumeSelected string       `json:"resumeSelected,omitempty"`
	SkipReason     string       `json:"skipReason,omitempty"`
	NextStep       string       `json:"nextStep"`
	FollowUpSetAt  *time.Time   `json:"followUpSetAt,omitempty"`
}

func (h *Handler) handleExpressApply(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireMemberWrite(w, r)
	if !ok {
		return
	}
	var req ExpressApplyRequest
	if !decodeJSONBody(w, r, &req) {
		return
	}
	channel := strings.ToLower(strings.TrimSpace(req.Channel))
	if channel == "" {
		channel = "auto"
	}
	switch channel {
	case "auto", "assisted", "ai_apply", "save_only":
	default:
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "invalid_channel",
			"channel must be auto, assisted, ai_apply, or save_only")
		return
	}

	app, created, handled := h.resolveExpressApplication(w, r, p, req)
	if handled || app == nil {
		return
	}

	selectedResumeID := strings.TrimSpace(req.ResumeID)
	selectedVariantID := strings.TrimSpace(req.ResumeVariantID)
	if selectedResumeID == "" && app.ResumeID == nil {
		rec := h.recommendResumesForJob(ctx, p.ID, JobMatchData{
			ID: app.JobID, Title: app.JobTitle, CompanyName: app.JobCompany, Description: req.Description,
		})
		if rec.RecommendedResumeID != "" {
			selectedResumeID = rec.RecommendedResumeID
		}
	}
	if selectedResumeID != "" || selectedVariantID != "" {
		h.applyResumeSelection(ctx, p.ID, app.ID, app.ResumeID, selectedResumeID, selectedVariantID, true, JobMatchData{
			ID: app.JobID, Title: app.JobTitle, CompanyName: app.JobCompany,
		})
	}

	resolvedChannel := channel
	if resolvedChannel == "auto" {
		plan := h.buildSmartApplyPlan(ctx, p, SmartApplyPlanRequest{
			ApplicationID: app.ID, JobID: app.JobID, Title: app.JobTitle, Company: app.JobCompany,
			URL: firstNonEmpty(req.URL, app.SourceURL, app.CanonicalURL), Description: req.Description,
		})
		if (plan.RecommendedChannel == "ai_apply" || plan.RecommendedChannel == "email") && h.storesView().aiApplyStore != nil {
			if code, _ := h.requireEntitlement(ctx, p, jobcontract.FlagAutoApply); code == 0 {
				resolvedChannel = "ai_apply"
			} else {
				resolvedChannel = "assisted"
			}
		} else {
			resolvedChannel = "assisted"
		}
	}

	resp := ExpressApplyResponse{
		Channel:        resolvedChannel,
		Application:    app,
		CreatedApp:     created,
		ResumeSelected: selectedResumeID,
	}

	switch resolvedChannel {
	case "save_only":
		resp.Status = "saved"
		resp.NextStep = "Saved to your pipeline with the best matching résumé attached."
	case "ai_apply":
		store, ok := h.aiApplyStore(w, r)
		if !ok {
			return
		}
		if code, msg := h.requireEntitlement(ctx, p, jobcontract.FlagAutoApply); code != 0 {
			httputil.WriteErrForRequest(w, r, code, "entitlement_required", msg)
			return
		}
		if !ensureAIApplyEnabledOrErr(w, r, ctx, store, p.ID) {
			return
		}
		grant := aiApplyGrantCache{}
		run, _, skip, err := h.queueAIApplyForApplicationWithOptions(ctx, store, p, app.ID, "manual", &grant, aiApplyQueueOptions{
			ForceReapply:        req.ForceReapply,
			ConfirmNotSubmitted: req.ConfirmNotSubmitted,
			ResumeID:            selectedResumeID,
			VariantID:           selectedVariantID,
		})
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not queue AI Apply run")
			return
		}
		if skip != nil {
			resp.Status = "skipped"
			resp.SkipReason = skip.Reason
			resp.NextStep = aiApplySkipCopy(skip.Reason)
		} else {
			resp.Status = "queued"
			resp.Run = &run
			resp.NextStep = "Queued for AI Apply. Monitor live progress in AI Apply Activity."
		}
	case "assisted":
		if app.Status != "saved" {
			httputil.WriteErrForRequest(w, r, http.StatusConflict, "invalid_status",
				"application cannot be marked applied from status "+app.Status)
			return
		}
		if reason, err := h.applicationEligibilityReason(ctx, app.JobID, p.ID); err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not verify job availability")
			return
		} else if reason != "" {
			httputil.WriteErrForRequest(w, r, http.StatusConflict, "posting_ineligible", reason)
			return
		}
		undoDaily, derr := h.takeDailyApplyWithUndo(ctx, p, app)
		if writeDailyJobLimit(w, derr) {
			return
		}
		submitted, err := h.repo.SubmitApplication(ctx, app.ID, p.ID, "assisted")
		if err != nil {
			undoDaily()
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not mark application applied")
			return
		}
		if !submitted {
			undoDaily()
			httputil.WriteErrForRequest(w, r, http.StatusConflict, "submission_conflict",
				"application could not be marked applied; an active submission may already be in progress")
			return
		}
		if refreshed, err := h.repo.GetApplication(ctx, app.ID, p.ID); err == nil && refreshed != nil {
			app = refreshed
			resp.Application = app
		}
		h.publishApplication(p.ID, app, ApplicationChangeSourceWeb)
		h.recordApplicationStageEvent(ctx, app.ID, p.ID, "stage_change", "saved", "applied", "Applied via Express Apply (assisted)")
		resp.Status = "applied"
		resp.NextStep = "Recorded as Applied in your pipeline. A follow-up reminder keeps momentum moving."
	}

	if req.FollowUpDays > 0 && req.FollowUpDays <= 60 {
		t := time.Now().UTC().AddDate(0, 0, req.FollowUpDays)
		resp.FollowUpSetAt = &t
		nextAction := "Follow up on application"
		if updated, err := h.repo.UpdateApplication(ctx, app.ID, p.ID, ApplicationUpdate{
			SetNextFollowUpAt: true,
			NextFollowUpAt:    &t,
			NextAction:        &nextAction,
		}); err == nil && updated != nil {
			resp.Application = updated
		}
	}

	writeNoStoreJSON(w, http.StatusOK, resp)
}

func (h *Handler) resolveExpressApplication(w http.ResponseWriter, r *http.Request, p *jobcontract.Profile, req ExpressApplyRequest) (*Application, bool, bool) {
	ctx := r.Context()
	if id := strings.TrimSpace(req.ApplicationID); id != "" {
		if _, err := database.ParseUUID(id); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "invalid_id", "invalid applicationId")
			return nil, false, true
		}
		app, err := h.repo.GetApplication(ctx, id, p.ID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return nil, false, true
		}
		if app == nil {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "not_found", "application not found")
			return nil, false, true
		}
		return app, false, false
	}
	if jid := strings.TrimSpace(req.JobID); jid != "" {
		if _, err := database.ParseUUID(jid); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "invalid_id", "invalid jobId")
			return nil, false, true
		}
		visible, err := h.jobVisibleTo(ctx, jid, p.ID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return nil, false, true
		}
		if !visible {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "not_found", "job not found")
			return nil, false, true
		}
		job, err := h.repo.GetJob(ctx, jid)
		if err != nil || job == nil || (job.OwnerProfileID != "" && job.OwnerProfileID != p.ID) {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "not_found", "job not found")
			return nil, false, true
		}
		app, created, err := h.saveCatalogJob(ctx, p, job.ID, job.Title, job.CompanyName)
		if err != nil {
			if writeDailyJobLimit(w, err) {
				return nil, false, true
			}
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not save job")
			return nil, false, true
		}
		return app, created, false
	}

	title := clampLen(strings.TrimSpace(pgtext.Text(req.Title)), maxTitleLen)
	company := clampLen(strings.TrimSpace(pgtext.Text(req.Company)), maxTitleLen)
	if title == "" || company == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "validation_error",
			"Provide applicationId, jobId, or both title and company.")
		return nil, false, true
	}
	manualStore := h.storesView().manualApplicationStore
	if manualStore == nil {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "store_unavailable", "manual tracking unavailable")
		return nil, false, true
	}
	cleanURL := ""
	if raw := strings.TrimSpace(req.URL); raw != "" {
		norm, err := canonicalizeExtensionURL(raw)
		if err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "invalid_url", "invalid application url")
			return nil, false, true
		}
		cleanURL = norm
	}
	undoDaily, err := h.takeDailyJob(ctx, p, "express-apply:"+uuid.NewString())
	if writeDailyJobLimit(w, err) {
		return nil, false, true
	}
	in := ManualApplicationInput{
		Title:       title,
		Company:     company,
		Location:    clampLen(strings.TrimSpace(pgtext.Text(req.Location)), maxShortFieldLen),
		URL:         cleanURL,
		Status:      "saved",
		Notes:       clampLen(strings.TrimSpace(pgtext.Text(req.Notes)), maxCoverLetterLen),
		Description: clampLen(strings.TrimSpace(pgtext.Text(req.Description)), aiApplyDescriptionLimit),
		Priority:    firstNonEmpty(strings.TrimSpace(req.Priority), "medium"),
		Tags:        cleanStringList(req.Tags, 20),
	}
	app, err := manualStore.CreateManualApplication(ctx, p.ID, in)
	if err != nil || app == nil {
		undoDaily()
		if database.IsUniqueViolation(err) {
			httputil.WriteErrForRequest(w, r, http.StatusConflict, "already_tracked", "this posting is already tracked")
			return nil, false, true
		}
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not create application")
		return nil, false, true
	}
	h.attachApplicationFits(ctx, p.ID, []*Application{app})
	h.publishApplication(p.ID, app, ApplicationChangeSourceWeb)
	return app, true, false
}
