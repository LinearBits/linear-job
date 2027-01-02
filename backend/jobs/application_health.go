package jobs

import (
	"context"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mcp"

	"github.com/LinearBits/linear-job/access"
)

// ApplicationHealthItem scores momentum and ghost risk for one active application.
type ApplicationHealthItem struct {
	ApplicationID      string   `json:"applicationId"`
	JobTitle           string   `json:"jobTitle"`
	JobCompany         string   `json:"jobCompany"`
	Status             string   `json:"status"`
	DaysInStage        int      `json:"daysInStage"`
	MomentumScore      int      `json:"momentumScore"` // 0..100
	GhostRisk          string   `json:"ghostRisk"`     // "low" | "moderate" | "high" | "likely_ghosted"
	HealthBand         string   `json:"healthBand"`    // "healthy" | "cooling" | "at_risk" | "ghost_likely"
	HasWarmContact     bool     `json:"hasWarmContact"`
	HasFollowUpPlanned bool     `json:"hasFollowUpPlanned"`
	RecommendedAction  string   `json:"recommendedAction"` // "nudge" | "follow_up" | "prep" | "apply_now" | "close_no_response" | "keep_going"
	ActionLabel        string   `json:"actionLabel"`
	Signals            []string `json:"signals"`
}

// ApplicationHealthSummary aggregates momentum across all active applications.
type ApplicationHealthSummary struct {
	GeneratedAt      time.Time               `json:"generatedAt"`
	ActiveCount      int                     `json:"activeCount"`
	HealthyCount     int                     `json:"healthyCount"`
	CoolingCount     int                     `json:"coolingCount"`
	AtRiskCount      int                     `json:"atRiskCount"`
	GhostLikelyCount int                     `json:"ghostLikelyCount"`
	AvgMomentumScore int                     `json:"avgMomentumScore"`
	Items            []ApplicationHealthItem `json:"items"`
}

func init() {
	RegisterFeatureModule(StaticFeatureModule{
		ID:          "application-health",
		Group:       "pipeline",
		Description: "Computes per-application Momentum and Ghost-Risk scores with revive/close recommendations.",
		Workspace:   "pipeline",
		Endpoints:   []string{"GET /api/jobs/applications/health"},
		Mount: func(h *Handler, mux access.Router) {
			mux.HandleFunc("GET /api/jobs/applications/health", h.handleApplicationHealth)
		},
		ToolsFn: func(_ context.Context, h *Handler, p *jobcontract.Profile) []mcp.Tool {
			return []mcp.Tool{
				{
					Scope:       scopeRead,
					Name:        "get_application_health",
					Title:       "Check application momentum and ghost risk",
					Description: "Evaluates active applications for ghosting risk, dwell time, warm contacts, and recommended next actions.",
					InputSchema: mcp.Input(mcp.Fields{
						"limit": mcp.Integer(1, 50),
					}),
					Annotations: mcp.ReadOnly(),
					Run: func(ctx context.Context, args map[string]any) (any, error) {
						summary, err := h.computeApplicationHealthSummary(ctx, p.ID, argInt(args, "limit", 25, 1, 50))
						if err != nil {
							return nil, err
						}
						return summary, nil
					},
				},
			}
		},
	})
}

func (h *Handler) handleApplicationHealth(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireMember(w, r)
	if !ok {
		return
	}
	limit := parseBoundedInt(r.URL.Query().Get("limit"), 50, 1, 200)
	summary, err := h.computeApplicationHealthSummary(r.Context(), p.ID, limit)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not compute application health")
		return
	}
	writeNoStoreJSON(w, http.StatusOK, summary)
}

func (h *Handler) computeApplicationHealthSummary(ctx context.Context, profileID string, limit int) (ApplicationHealthSummary, error) {
	now := time.Now().UTC()
	out := ApplicationHealthSummary{
		GeneratedAt: now,
		Items:       []ApplicationHealthItem{},
	}
	if h.repo == nil {
		return out, nil
	}
	apps, err := h.repo.ExportApplications(ctx, profileID, "", 300)
	if err != nil {
		return out, err
	}
	warmCompanies := map[string]bool{}
	if cs, ok := storeCapability[contactLister](h); ok {
		if contacts, err := cs.ListContacts(ctx, profileID, "", ""); err == nil {
			for _, c := range contacts {
				if key := normalizeEmployerKey(c.CompanyName); key != "" {
					warmCompanies[key] = true
				}
			}
		}
	}

	items := evaluateApplicationHealth(apps, warmCompanies, now)
	totalMomentum := 0
	for _, it := range items {
		totalMomentum += it.MomentumScore
		switch it.HealthBand {
		case "healthy":
			out.HealthyCount++
		case "cooling":
			out.CoolingCount++
		case "at_risk":
			out.AtRiskCount++
		case "ghost_likely":
			out.GhostLikelyCount++
		}
	}
	out.ActiveCount = len(items)
	if len(items) > 0 {
		out.AvgMomentumScore = totalMomentum / len(items)
	}
	if len(items) > limit {
		items = items[:limit]
	}
	out.Items = items
	return out, nil
}

func evaluateApplicationHealth(apps []Application, warmCompanies map[string]bool, now time.Time) []ApplicationHealthItem {
	items := make([]ApplicationHealthItem, 0, len(apps))
	for _, app := range apps {
		switch app.Status {
		case "accepted", "rejected", "withdrawn", "no_response":
			continue
		}
		ref := app.UpdatedAt
		if app.Status == "applied" && app.AppliedAt != nil && !app.AppliedAt.IsZero() {
			ref = *app.AppliedAt
		}
		if ref.IsZero() {
			ref = app.CreatedAt
		}
		days := max(0, int(now.Sub(ref).Hours()/24.0))
		warm := warmCompanies[normalizeEmployerKey(app.JobCompany)]
		hasFollowUp := app.NextFollowUpAt != nil && app.NextFollowUpAt.After(now.Add(-24*time.Hour))

		momentum := 85
		signals := []string{}
		ghostRisk := "low"
		action := "keep_going"
		actionLabel := "On track"

		switch app.Status {
		case "saved", "in_progress":
			switch {
			case days >= 10:
				momentum = 30
				ghostRisk = "high"
				action = "apply_now"
				actionLabel = "Apply or archive"
				signals = append(signals, fmt.Sprintf("Saved %d days ago — posting may close soon", days))
			case days >= 4:
				momentum = 58
				ghostRisk = "moderate"
				action = "apply_now"
				actionLabel = "Submit application"
				signals = append(signals, fmt.Sprintf("Waiting %d days to submit", days))
			default:
				signals = append(signals, "Fresh saved role ready to apply")
			}
		case "applied":
			switch {
			case days >= 28:
				momentum = 15
				ghostRisk = "likely_ghosted"
				action = "close_no_response"
				actionLabel = "Mark No Response or send final check-in"
				signals = append(signals, fmt.Sprintf("No reply after %d days since applying", days))
			case days >= 14:
				momentum = 38
				ghostRisk = "high"
				action = "nudge"
				actionLabel = "Send direct hiring-manager nudge"
				signals = append(signals, fmt.Sprintf("%d days in Applied with no employer update", days))
			case days >= 7:
				momentum = 62
				ghostRisk = "moderate"
				action = "follow_up"
				actionLabel = "Send polite follow-up"
				signals = append(signals, fmt.Sprintf("%d days since applying — ideal window for first check-in", days))
			default:
				signals = append(signals, fmt.Sprintf("Recently applied (%d days ago)", days))
			}
		case "interviewing":
			switch {
			case days >= 14:
				momentum = 45
				ghostRisk = "high"
				action = "follow_up"
				actionLabel = "Check in on interview feedback"
				signals = append(signals, fmt.Sprintf("%d days since last interview update", days))
			case days >= 7:
				momentum = 70
				ghostRisk = "moderate"
				action = "follow_up"
				actionLabel = "Send thank-you / status check"
				signals = append(signals, "Week since last interview touchpoint")
			default:
				momentum = 92
				action = "prep"
				actionLabel = "Open Interview Dossier"
				signals = append(signals, "Active interview loop")
			}
		case "offer":
			momentum = 95
			action = "prep"
			actionLabel = "Model offer & negotiate"
			signals = append(signals, "Active offer on the table")
		}

		if warm {
			momentum += 8
			signals = append(signals, "Warm CRM contact at "+app.JobCompany)
		}
		if hasFollowUp {
			momentum += 5
		} else if app.Status == "applied" && days >= 5 {
			momentum -= 6
			signals = append(signals, "No follow-up date scheduled")
		}
		if strings.EqualFold(app.Priority, "high") || app.Priority == "1" {
			signals = append(signals, "High-priority target")
		}

		momentum = min(max(momentum, 0), 100)
		band := "healthy"
		switch {
		case ghostRisk == "likely_ghosted" || momentum < 25:
			band = "ghost_likely"
		case momentum < 50:
			band = "at_risk"
		case momentum < 75:
			band = "cooling"
		}

		items = append(items, ApplicationHealthItem{
			ApplicationID:      app.ID,
			JobTitle:           app.JobTitle,
			JobCompany:         app.JobCompany,
			Status:             app.Status,
			DaysInStage:        days,
			MomentumScore:      momentum,
			GhostRisk:          ghostRisk,
			HealthBand:         band,
			HasWarmContact:     warm,
			HasFollowUpPlanned: hasFollowUp,
			RecommendedAction:  action,
			ActionLabel:        actionLabel,
			Signals:            signals,
		})
	}

	// Sort most urgent (lowest momentum, highest risk) first.
	sort.SliceStable(items, func(i, j int) bool {
		if items[i].MomentumScore != items[j].MomentumScore {
			return items[i].MomentumScore < items[j].MomentumScore
		}
		return items[i].DaysInStage > items[j].DaysInStage
	})
	return items
}
