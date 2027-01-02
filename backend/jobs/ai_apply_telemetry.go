package jobs

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	entitlement "github.com/LinearBits/linear-bits/shared/jobcontract"
	"golang.org/x/text/cases"
	"golang.org/x/text/language"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// ATSProviderHealth summarizes AI Apply submission reliability per ATS provider.
type ATSProviderHealth struct {
	ATSProvider   string   `json:"atsProvider"`
	Label         string   `json:"label"`
	TotalRuns     int      `json:"totalRuns"`
	SubmittedRuns int      `json:"submittedRuns"`
	FailedRuns    int      `json:"failedRuns"`
	NeedsUserRuns int      `json:"needsUserRuns"`
	SuccessRate   float64  `json:"successRate"`
	AvgSeconds    *float64 `json:"avgSeconds,omitempty"`
	ActiveSites   int      `json:"activeCooldownSites"`
}

// SiteCooldownHealth highlights an employer portal currently resting due to CAPTCHA/rate-limit.
type SiteCooldownHealth struct {
	SiteKey       string     `json:"siteKey"`
	ATSProvider   string     `json:"atsProvider"`
	Strikes       int        `json:"strikes"`
	LastReason    string     `json:"lastReason,omitempty"`
	CooldownUntil *time.Time `json:"cooldownUntil,omitempty"`
}

type atsTelemetryStore interface {
	QueryATSProviderHealth(ctx context.Context) ([]ATSProviderHealth, error)
	QuerySiteCooldowns(ctx context.Context, profileID string, allSites bool) ([]SiteCooldownHealth, error)
}

// atsHealthTTL bounds how stale the shared board-reliability summary can be:
// it reads every member's recent runs, so it is computed once for everyone.
const atsHealthTTL = 10 * time.Minute

var atsTitleCaser = cases.Title(language.English)

func (h *Handler) handleAIApplyATSHealth(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store := h.storesView().atsTelemetryStore
	ok = store != nil
	if !ok {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{
			"providers": []ATSProviderHealth{},
			"cooldowns": []SiteCooldownHealth{},
		})
		return
	}
	providers, err := h.atsHealthCache.loadContext(ctx, "platform", func(loadCtx context.Context) ([]ATSProviderHealth, error) {
		return store.QueryATSProviderHealth(loadCtx)
	})
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "ats health query failed")
		return
	}
	cooldowns, err := store.QuerySiteCooldowns(ctx, p.ID, p.CanManageJobSources())
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "ats health query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"providers": providers,
		"cooldowns": cooldowns,
	})
}

type autofixAssignment struct {
	ApplicationID string `json:"applicationId"`
	ResumeID      string `json:"resumeId"`
	ResumeTitle   string `json:"resumeTitle"`
	Score         int    `json:"score"`
}

func (h *Handler) handleAIApplyPreflightAutofix(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	if code, msg := h.requireEntitlement(ctx, p, entitlement.FlagAutoApply); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	var body struct {
		ApplicationIDs []string `json:"applicationIds"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}

	appIDs := uniqueAIApplyIDs(body.ApplicationIDs)
	if tooManyReapplyIDs(w, r, appIDs) {
		return
	}
	assigned := []autofixAssignment{}
	cooldownBlocked := []ReapplyConflict{}
	stillMissing := []string{}

	cooldownDays := defaultReapplyCooldownDays
	if aiStore := h.storesView().aiApplyStore; aiStore != nil {
		if settings, err := aiStore.GetAIApplySettings(ctx, p.ID); err == nil {
			cooldownDays = settings.ReapplyCooldownDays
		}
	}

	// The recent submissions every application is checked against, read once.
	now := time.Now().UTC()
	var priors []priorSubmittedRow
	if histStore := h.storesView().reapplyHistoryStore; histStore != nil && cooldownDays > 0 {
		var err error
		priors, err = histStore.ListRecentSubmittedApplications(ctx, p.ID, now.Add(-time.Duration(cooldownDays)*24*time.Hour))
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusServiceUnavailable, "cooldown check unavailable")
			return
		}
	}

	validAppIDs := make([]string, 0, len(appIDs))
	for _, appID := range appIDs {
		if _, err := database.ParseUUID(appID); err == nil {
			validAppIDs = append(validAppIDs, appID)
		}
	}

	var apps []Application
	if len(validAppIDs) > 0 {
		var err error
		apps, err = h.repo.ListApplicationsByIDs(ctx, p.ID, validAppIDs)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "application lookup failed")
			return
		}
	}
	appByID := make(map[string]*Application, len(apps))
	for i := range apps {
		appByID[apps[i].ID] = &apps[i]
	}

	var missingJobIDs []string
	seenJobIDs := make(map[string]struct{})
	needsResume := false
	for _, appID := range validAppIDs {
		app := appByID[appID]
		if app == nil {
			continue
		}
		if app.ResumeID != nil && strings.TrimSpace(*app.ResumeID) != "" {
			continue
		}
		needsResume = true
		if app.CapturedDescription == "" && app.JobID != "" {
			if _, err := database.ParseUUID(app.JobID); err == nil {
				if _, dup := seenJobIDs[app.JobID]; !dup {
					seenJobIDs[app.JobID] = struct{}{}
					missingJobIDs = append(missingJobIDs, app.JobID)
				}
			}
		}
	}

	matchJobByID := make(map[string]JobMatchData, len(missingJobIDs))
	batchJobsLoaded := false
	if len(missingJobIDs) > 0 {
		if rows, err := h.listJobsForMatch(ctx, missingJobIDs, p.ID); err == nil {
			batchJobsLoaded = true
			for _, row := range rows {
				matchJobByID[row.ID] = row
			}
		}
	}
	isBatchOwnerJobStore := h.storesView().jobsForMatchByOwnerStore != nil

	var resumeSnap resumeRecommendSnapshot
	if needsResume {
		resumeSnap = h.loadResumeRecommendSnapshot(ctx, p.ID)
	}

	history := reapplyHistory{priors: priors, days: cooldownDays, now: now}.indexed()
	for _, appID := range validAppIDs {
		app := appByID[appID]
		if app == nil {
			continue
		}
		if c := history.match(applicationReapplyTarget(app)); c != nil {
			cooldownBlocked = append(cooldownBlocked, *c)
		}
		if app.ResumeID != nil && strings.TrimSpace(*app.ResumeID) != "" {
			continue
		}
		jobTitle := app.JobTitle
		company := app.JobCompany
		desc := app.CapturedDescription
		dept := ""
		if app.Job != nil {
			jobTitle = firstNonBlank(jobTitle, app.Job.Title)
			company = firstNonBlank(company, app.Job.CompanyName)
			dept = app.Job.Department
		}
		if desc == "" && app.JobID != "" {
			if loaded, ok := matchJobByID[app.JobID]; ok {
				desc = loaded.Description
				dept = firstNonBlank(dept, loaded.Department)
				jobTitle = firstNonBlank(jobTitle, loaded.Title)
				company = firstNonBlank(company, loaded.CompanyName)
			} else if !batchJobsLoaded || !isBatchOwnerJobStore {
				if detail, derr := h.repo.GetJob(ctx, app.JobID); derr == nil && detail != nil && (detail.OwnerProfileID == "" || detail.OwnerProfileID == p.ID) {
					desc = detail.Description
					dept = firstNonBlank(dept, detail.Department)
				}
			}
		}
		rec := resumeSnap.recommend(JobMatchData{
			ID: app.JobID, Title: jobTitle, Department: dept, CompanyName: company, Description: desc,
		})
		if rec.RecommendedResumeID == "" {
			stillMissing = append(stillMissing, appID)
			continue
		}
		updated, err := h.repo.UpdateApplication(ctx, appID, p.ID, ApplicationUpdate{
			SetResume: true,
			ResumeID:  &rec.RecommendedResumeID,
		})
		if err != nil || updated == nil {
			stillMissing = append(stillMissing, appID)
			continue
		}
		title := "Recommended résumé"
		score := 0
		if len(rec.Recommendations) > 0 {
			title = firstNonBlank(rec.Recommendations[0].Title, title)
			score = rec.Recommendations[0].Score
		}
		assigned = append(assigned, autofixAssignment{
			ApplicationID: appID,
			ResumeID:      rec.RecommendedResumeID,
			ResumeTitle:   title,
			Score:         score,
		})
	}

	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"assignedCount":   len(assigned),
		"assigned":        assigned,
		"cooldownBlocked": cooldownBlocked,
		"stillMissing":    stillMissing,
	})
}
