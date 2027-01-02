package jobs

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"

	"github.com/LinearBits/linear-job/access"
)

// WorkSearchWeekAudit audits one Sunday–Saturday claim week against state rules.
type WorkSearchWeekAudit struct {
	WeekStart          string   `json:"weekStart"`
	WeekEnd            string   `json:"weekEnd"`
	ApplicationCount   int      `json:"applicationCount"`
	ManualLogCount     int      `json:"manualLogCount"`
	TotalActivities    int      `json:"totalActivities"`
	RequiredActivities int      `json:"requiredActivities"`
	Status             string   `json:"status"` // "compliant" | "at_risk" | "short"
	MissingFieldCount  int      `json:"missingFieldCount"`
	Issues             []string `json:"issues"`
}

// WorkSearchComplianceReport is returned by GET /api/jobs/work-search/compliance.
type WorkSearchComplianceReport struct {
	StateCode          string                `json:"stateCode"`
	RequiredPerWeek    int                   `json:"requiredPerWeek"`
	WeeksAudited       int                   `json:"weeksAudited"`
	CompliantWeeks     int                   `json:"compliantWeeks"`
	CompliancePct      int                   `json:"compliancePct"`
	CurrentWeekStatus  string                `json:"currentWeekStatus"`
	CurrentWeekShortBy int                   `json:"currentWeekShortBy"`
	Weeks              []WorkSearchWeekAudit `json:"weeks"`
}

// Common US state weekly work-search activity minimums (default 3).
var stateWeeklyRequirements = map[string]int{
	"CA": 3, "NY": 3, "TX": 3, "FL": 5, "IL": 3, "WA": 3, "MA": 3,
	"PA": 2, "OH": 2, "GA": 3, "NC": 3, "NJ": 3, "VA": 2, "CO": 5,
	"MI": 2, "AZ": 4, "MN": 3, "OR": 5, "MD": 3, "WI": 4, "DEFAULT": 3,
}

func init() {
	RegisterFeatureModule(StaticFeatureModule{
		ID:          "work-search-compliance",
		Group:       "compliance",
		Description: "Audits the past 8 unemployment claim weeks across tracked applications and manual work-search logs.",
		Workspace:   "pipeline",
		Endpoints:   []string{"GET /api/jobs/work-search/compliance"},
		Mount: func(h *Handler, mux access.Router) {
			mux.HandleFunc("GET /api/jobs/work-search/compliance", h.handleWorkSearchCompliance)
		},
	})
}

func (h *Handler) handleWorkSearchCompliance(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireMember(w, r)
	if !ok {
		return
	}
	state := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("state")))
	if state == "" {
		state = "DEFAULT"
	}
	weeks := parseBoundedInt(r.URL.Query().Get("weeks"), 8, 1, 16)
	required := parseBoundedInt(r.URL.Query().Get("required"), 0, 0, 10)
	if required == 0 {
		if n, ok := stateWeeklyRequirements[state]; ok {
			required = n
		} else {
			required = stateWeeklyRequirements["DEFAULT"]
		}
	}
	report, err := h.computeWorkSearchCompliance(r.Context(), p.ID, state, required, weeks)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not audit work-search compliance")
		return
	}
	writeNoStoreJSON(w, http.StatusOK, report)
}

func (h *Handler) computeWorkSearchCompliance(ctx context.Context, profileID, state string, required, weeks int) (WorkSearchComplianceReport, error) {
	var apps []Application
	var logs []WorkSearchActivity
	if h.repo != nil {
		loadedApps, err := h.repo.ExportApplications(ctx, profileID, "", 500)
		if err != nil {
			return WorkSearchComplianceReport{}, err
		}
		apps = loadedApps
	}
	if ws, ok := storeCapability[workSearchLister](h); ok {
		if loadedLogs, err := ws.ListWorkSearchActivities(ctx, profileID, maxWorkSearchActivities); err == nil {
			logs = loadedLogs
		}
	}
	return auditWorkSearchWeeks(apps, logs, state, required, weeks, time.Now().UTC()), nil
}

func auditWorkSearchWeeks(
	apps []Application,
	logs []WorkSearchActivity,
	state string,
	required int,
	weeks int,
	now time.Time,
) WorkSearchComplianceReport {
	if required <= 0 {
		required = 3
	}
	if weeks <= 0 {
		weeks = 8
	}
	// Align current week start to Sunday 00:00 UTC (standard US UI claim week).
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	currSunday := today.AddDate(0, 0, -int(today.Weekday()))

	audits := make([]WorkSearchWeekAudit, 0, weeks)
	compliant := 0

	for i := 0; i < weeks; i++ {
		wStart := currSunday.AddDate(0, 0, -7*i)
		wEnd := wStart.AddDate(0, 0, 6)
		appCount, logCount, missingFields := 0, 0, 0

		for _, a := range apps {
			if a.Status == "saved" || a.Status == "tentative" || a.Status == "in_progress" {
				continue
			}
			ts := a.CreatedAt
			if a.AppliedAt != nil && !a.AppliedAt.IsZero() {
				ts = *a.AppliedAt
			}
			day := time.Date(ts.Year(), ts.Month(), ts.Day(), 0, 0, 0, 0, time.UTC)
			if !day.Before(wStart) && !day.After(wEnd) {
				appCount++
				if strings.TrimSpace(a.JobCompany) == "" || strings.TrimSpace(a.JobTitle) == "" {
					missingFields++
				}
			}
		}
		for _, l := range logs {
			d, err := time.Parse(time.DateOnly, l.Date)
			if err != nil {
				continue
			}
			if !d.Before(wStart) && !d.After(wEnd) {
				logCount++
				if strings.TrimSpace(l.Organization) == "" || strings.TrimSpace(l.Result) == "" {
					missingFields++
				}
			}
		}

		total := appCount + logCount
		issues := []string{}
		status := "compliant"
		if total < required {
			if i == 0 {
				status = "at_risk"
				issues = append(issues, fmt.Sprintf("Need %d more %s before Saturday to meet %s requirement.", required-total, activityNoun(required-total), state))
			} else {
				status = "short"
				issues = append(issues, fmt.Sprintf("Recorded %d of %d required activities.", total, required))
			}
		} else {
			compliant++
		}
		if missingFields > 0 {
			issues = append(issues, fmt.Sprintf("%d entry missing employer, title, or outcome details.", missingFields))
		}

		audits = append(audits, WorkSearchWeekAudit{
			WeekStart:          wStart.Format(time.DateOnly),
			WeekEnd:            wEnd.Format(time.DateOnly),
			ApplicationCount:   appCount,
			ManualLogCount:     logCount,
			TotalActivities:    total,
			RequiredActivities: required,
			Status:             status,
			MissingFieldCount:  missingFields,
			Issues:             issues,
		})
	}

	currStatus := "compliant"
	shortBy := 0
	if len(audits) > 0 {
		currStatus = audits[0].Status
		shortBy = max(0, required-audits[0].TotalActivities)
	}
	pct := 0
	if weeks > 0 {
		pct = (compliant * 100) / weeks
	}
	return WorkSearchComplianceReport{
		StateCode:          state,
		RequiredPerWeek:    required,
		WeeksAudited:       weeks,
		CompliantWeeks:     compliant,
		CompliancePct:      pct,
		CurrentWeekStatus:  currStatus,
		CurrentWeekShortBy: shortBy,
		Weeks:              audits,
	}
}

func activityNoun(n int) string {
	if n == 1 {
		return "activity"
	}
	return "activities"
}
