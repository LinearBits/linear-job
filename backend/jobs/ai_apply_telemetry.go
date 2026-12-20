package jobs

import (
	"context"
	"net/http"
	"sort"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
	entitlement "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5/pgtype"
	"golang.org/x/text/cases"
	"golang.org/x/text/language"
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

// QueryATSProviderHealth is the platform's board reliability over the last 30
// days: aggregate counts per ATS provider, never any member's own rows.
func (r *Repository) QueryATSProviderHealth(ctx context.Context) ([]ATSProviderHealth, error) {
	rows, err := r.db.Pool().Query(ctx, `
select
  coalesce(nullif(trim(ats_provider), ''), 'other') as provider,
  count(*)::int as total_runs,
  count(*) filter (where status = 'submitted')::int as submitted_runs,
  count(*) filter (where status = 'failed')::int as failed_runs,
  count(*) filter (where status = 'needs_user')::int as needs_user_runs,
  avg(extract(epoch from (finished_at - started_at))) filter (where status = 'submitted' and started_at is not null and finished_at is not null and finished_at >= started_at)
from linear_job.jobtrace_ai_apply_runs
where queued_at >= now() - interval '30 days'
  and status in ('submitted', 'failed', 'needs_user')
group by 1
order by total_runs desc, case when coalesce(nullif(trim(ats_provider), ''), 'other') in ('generic', 'other') then 1 else 0 end asc, 1 asc
limit 25`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	providers := make([]ATSProviderHealth, 0, 12)
	for rows.Next() {
		var item ATSProviderHealth
		var avgSec pgtype.Float8
		if err := rows.Scan(&item.ATSProvider, &item.TotalRuns, &item.SubmittedRuns, &item.FailedRuns, &item.NeedsUserRuns, &avgSec); err != nil {
			return nil, err
		}
		item.Label = firstNonBlank(atsLabels[item.ATSProvider], atsTitleCaser.String(item.ATSProvider))
		item.SuccessRate = safeRate(item.SubmittedRuns, item.TotalRuns)
		if avgSec.Valid && avgSec.Float64 > 0 {
			v := float64(int(avgSec.Float64*10)) / 10
			item.AvgSeconds = &v
		}
		providers = append(providers, item)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	cooling := map[string]int{}
	cRows, err := r.db.Pool().Query(ctx, `
select split_part(site_key, ':', 1), count(*)::int
from linear_job.jobtrace_ai_apply_site_pacing
where cooldown_until > now()
group by 1`)
	if err != nil {
		return nil, err
	}
	defer cRows.Close()
	for cRows.Next() {
		var provider string
		var n int
		if err := cRows.Scan(&provider, &n); err != nil {
			return nil, err
		}
		cooling[provider] = n
	}
	if err := cRows.Err(); err != nil {
		return nil, err
	}
	for i := range providers {
		providers[i].ActiveSites = cooling[providers[i].ATSProvider]
	}
	sort.SliceStable(providers, func(i, j int) bool {
		if providers[i].TotalRuns != providers[j].TotalRuns {
			return providers[i].TotalRuns > providers[j].TotalRuns
		}
		iFallback := providers[i].ATSProvider == "generic" || providers[i].ATSProvider == "other"
		jFallback := providers[j].ATSProvider == "generic" || providers[j].ATSProvider == "other"
		if iFallback != jFallback {
			return !iFallback
		}
		return providers[i].ATSProvider < providers[j].ATSProvider
	})
	return providers, nil
}

// QuerySiteCooldowns lists employer portals resting after a CAPTCHA or rate
// limit. Site keys are "provider:tenant" (aiApplySiteKey), so the provider is
// the key's first part. A member sees only portals their own runs used; allSites (operators)
// lists every resting portal.
func (r *Repository) QuerySiteCooldowns(ctx context.Context, profileID string, allSites bool) ([]SiteCooldownHealth, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select p.site_key, split_part(p.site_key, ':', 1), p.strikes, p.cooldown_reason, p.cooldown_until
from linear_job.jobtrace_ai_apply_site_pacing p
where p.cooldown_until > now()
  and ($2 or exists (
    select 1 from linear_job.jobtrace_ai_apply_runs runs
    where runs.profile_id = $1 and runs.site_key = p.site_key
  ))
order by p.cooldown_until desc
limit 25`, pid, allSites)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cooldowns := make([]SiteCooldownHealth, 0, 8)
	for rows.Next() {
		var c SiteCooldownHealth
		var until pgtype.Timestamptz
		if err := rows.Scan(&c.SiteKey, &c.ATSProvider, &c.Strikes, &c.LastReason, &until); err != nil {
			return nil, err
		}
		c.CooldownUntil = pgTimestamptzPtr(until)
		cooldowns = append(cooldowns, c)
	}
	return cooldowns, rows.Err()
}

func (h *Handler) handleAIApplyATSHealth(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.repo.(atsTelemetryStore)
	if !ok {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{
			"providers": []ATSProviderHealth{},
			"cooldowns": []SiteCooldownHealth{},
		})
		return
	}
	providers, err := h.atsHealthCache.load("platform", func() ([]ATSProviderHealth, error) {
		return store.QueryATSProviderHealth(ctx)
	})
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "ats health query failed")
		return
	}
	cooldowns, err := store.QuerySiteCooldowns(ctx, p.ID, p.CanManageJobSources())
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "ats health query failed")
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
		httputil.WriteErr(w, code, msg)
		return
	}
	var body struct {
		ApplicationIDs []string `json:"applicationIds"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}

	appIDs := uniqueAIApplyIDs(body.ApplicationIDs)
	if tooManyReapplyIDs(w, appIDs) {
		return
	}
	assigned := []autofixAssignment{}
	cooldownBlocked := []ReapplyConflict{}
	stillMissing := []string{}

	cooldownDays := defaultReapplyCooldownDays
	if aiStore, ok := h.repo.(aiApplyStore); ok {
		if settings, err := aiStore.GetAIApplySettings(ctx, p.ID); err == nil {
			cooldownDays = settings.ReapplyCooldownDays
		}
	}

	// The recent submissions every application is checked against, read once.
	now := time.Now().UTC()
	var priors []priorSubmittedRow
	if histStore, ok := h.repo.(reapplyHistoryStore); ok && cooldownDays > 0 {
		var err error
		priors, err = histStore.ListRecentSubmittedApplications(ctx, p.ID, now.Add(-time.Duration(cooldownDays)*24*time.Hour))
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusServiceUnavailable, "cooldown check unavailable")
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
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "application lookup failed")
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
	_, isBatchOwnerJobStore := h.repo.(jobsForMatchByOwnerStore)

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
