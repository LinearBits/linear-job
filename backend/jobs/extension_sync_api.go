package jobs

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

type extensionUpsertRequest struct {
	RefreshOnly     bool            `json:"refreshOnly"`
	ClientEventID   string          `json:"clientEventId"`
	URL             string          `json:"url"`
	CanonicalURL    string          `json:"canonicalUrl"`
	ATS             string          `json:"ats"`
	ExternalJobID   string          `json:"externalJobId"`
	Title           string          `json:"title"`
	Company         string          `json:"company"`
	Location        string          `json:"location"`
	Description     string          `json:"description"`
	Snapshot        string          `json:"snapshot"`
	Notes           *string         `json:"notes"`
	Status          string          `json:"status"`
	AppliedAt       *time.Time      `json:"appliedAt"`
	Detection       json.RawMessage `json:"detection"`
	CatalogJobID    string          `json:"catalogJobId"`
	ApplyURL        string          `json:"applyUrl"`
	Post            json.RawMessage `json:"post"`
	ResumeID        string          `json:"resumeId"`
	ResumeVariantID string          `json:"resumeVariantId"`
	applicationLeadPatchPayload
}

type extensionPatchApplicationBody struct {
	Status          *string         `json:"status"`
	Notes           *string         `json:"notes"`
	ResumeID        json.RawMessage `json:"resumeId"`
	ResumeVariantID json.RawMessage `json:"resumeVariantId"`
	applicationLeadPatchPayload
}

func (h *Handler) enrichExtensionBootstrap(ctx context.Context, profileID, tz string, resp map[string]any) {
	if h.repo == nil {
		return
	}
	if prefs, ok := resp["preferences"].(ApplyPreferences); ok {
		goal := prefs.WeeklyGoal
		if goal <= 0 {
			goal = 10
		}
		resp["weeklyGoal"] = goal
	} else {
		resp["weeklyGoal"] = 10
	}
	if store, ok := h.roles(); ok {
		if roles, rerr := h.listRolesWithDefault(ctx, store, profileID); rerr == nil && len(roles) > 0 {
			resp["searchRoles"] = roles
		}
	}
	if plan, perr := h.buildDailyPlanForProfile(ctx, profileID, "", tz); perr == nil {
		resp["followUpsDueCount"] = plan.FollowUpsDueCount
		resp["dailyPlanSummary"] = map[string]any{
			"weeklyGoal":        plan.WeeklyGoal,
			"appliedThisWeek":   plan.AppliedThisWeek,
			"appliedToday":      plan.AppliedToday,
			"followUpsDueCount": plan.FollowUpsDueCount,
			"needsContactCount": plan.NeedsContactCount,
			"staleSavedCount":   plan.StaleSavedCount,
			"topTask":           firstSprintTask(plan.SprintTasks),
		}
	}
}

func firstSprintTask(tasks []SprintTask) *SprintTask {
	if len(tasks) == 0 {
		return nil
	}
	t := tasks[0]
	return &t
}

func (h *Handler) applyExtensionUpsertLeadFields(ctx context.Context, profileID, appID string, body extensionUpsertRequest) {
	if body.RefreshOnly {
		return
	}
	// Fields the user set in the popup win; a bad one is dropped, not the rest.
	var upd ApplicationUpdate
	if body.Notes != nil {
		trimmed := clampLen(strings.TrimSpace(*body.Notes), maxCoverLetterLen)
		upd.Notes = &trimmed
	}
	if msg := applyLeadPatchPayload(&upd, body.applicationLeadPatchPayload); msg != "" {
		slog.Info("jobs: extension upsert dropped lead field", "reason", msg)
	}
	if upd.Notes != nil || upd.hasLeadFieldUpdates() {
		if _, err := h.repo.UpdateApplication(ctx, appID, profileID, upd); err != nil {
			slog.Warn("jobs: extension upsert lead fields failed", "error", err)
		}
	}
	repo, ok := h.repo.(*Repository)
	if !ok {
		return
	}
	// Values read off the page only fill what is still empty, so a later
	// capture never overwrites what the user chose on the web.
	d := applicationLeadDefaults{LeadSource: "extension"}
	d.EmploymentType, d.ContractType, d.WorkMode, d.CompMin, d.CompMax, d.CompCurrency, d.CompUnit =
		extractExtensionLeadMetadata(body.Title, body.Description, body.Detection)
	if post := strings.TrimSpace(string(body.Post)); len(post) > 2 && post != "null" && post != "{}" {
		d.LeadSource = "hiring_post"
	}
	if err := repo.fillApplicationLeadDefaults(ctx, appID, profileID, d); err != nil {
		slog.Warn("jobs: extension upsert lead defaults failed", "error", err)
	}
}

func (h *Handler) handleExtensionPutWeeklyGoal(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	h.executePutWeeklyGoal(w, r, profileID)
}

func (h *Handler) handlePutWeeklyGoal(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	h.executePutWeeklyGoal(w, r, p.ID)
}

func (h *Handler) executePutWeeklyGoal(w http.ResponseWriter, r *http.Request, profileID string) {
	var body struct {
		WeeklyGoal int `json:"weeklyGoal"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if body.WeeklyGoal < 1 || body.WeeklyGoal > 200 {
		httputil.WriteErr(w, http.StatusBadRequest, "weeklyGoal must be between 1 and 200")
		return
	}
	prefs, err := h.repo.GetApplyPreferences(r.Context(), profileID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "failed to load preferences")
		return
	}
	prefs.WeeklyGoal = body.WeeklyGoal
	saved, err := h.repo.UpsertApplyPreferences(r.Context(), profileID, prefs)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "failed to save weekly goal")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"ok":         true,
		"weeklyGoal": saved.WeeklyGoal,
	})
}
