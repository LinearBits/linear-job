package jobs

import (
	"context"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"

	"github.com/LinearBits/linear-job/access"
)

// CompanyRadarInsight summarizes hiring surge, remote friendliness, warm
// network coverage, and prior application history for one employer.
type CompanyRadarInsight struct {
	Slug              string     `json:"slug"`
	CompanyName       string     `json:"companyName"`
	OpenRoles         int        `json:"openRoles"`
	NewRoles          int        `json:"newRoles"`
	RemoteRoles       int        `json:"remoteRoles"`
	RemoteRatioPct    int        `json:"remoteRatioPct"`
	SurgeScore        int        `json:"surgeScore"` // 0..100
	IsHiringSurge     bool       `json:"isHiringSurge"`
	WarmContactCount  int        `json:"warmContactCount"`
	TrackedAppCount   int        `json:"trackedAppCount"`
	ActiveAppCount    int        `json:"activeAppCount"`
	CooldownWarning   bool       `json:"cooldownWarning"`
	CheckedAt         *time.Time `json:"checkedAt,omitempty"`
	Highlights        []string   `json:"highlights"`
}

// CompanyRadarInsightsResponse is returned by GET /api/jobs/companies/radar-insights.
type CompanyRadarInsightsResponse struct {
	GeneratedAt       time.Time             `json:"generatedAt"`
	TotalTrackedStats int                   `json:"totalTrackedStats"`
	SurgeCount        int                   `json:"surgeCount"`
	WarmOverlapCount  int                   `json:"warmOverlapCount"`
	Insights          []CompanyRadarInsight `json:"insights"`
}

func init() {
	RegisterFeatureModule(StaticFeatureModule{
		ID:          "company-radar-insights",
		Group:       "discover",
		Description: "Detects employer hiring surges, remote ratios, warm CRM contact overlap, and cooldown warnings.",
		Workspace:   "discover",
		Endpoints:   []string{"GET /api/jobs/companies/radar-insights"},
		Mount: func(h *Handler, mux access.Router) {
			mux.HandleFunc("GET /api/jobs/companies/radar-insights", h.handleCompanyRadarInsights)
		},
	})
}

func (h *Handler) handleCompanyRadarInsights(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireMember(w, r)
	if !ok {
		return
	}
	var slugs []string
	if raw := strings.TrimSpace(r.URL.Query().Get("slugs")); raw != "" {
		for _, part := range strings.Split(raw, ",") {
			if s := strings.ToLower(strings.TrimSpace(part)); s != "" {
				slugs = append(slugs, s)
			}
			if len(slugs) >= maxWatchedCompanies {
				break
			}
		}
	}
	limit := parseBoundedInt(r.URL.Query().Get("limit"), 25, 1, 100)
	resp, err := h.buildCompanyRadarInsights(ctx, p.ID, slugs, limit)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not compute company radar insights")
		return
	}
	writeNoStoreJSON(w, http.StatusOK, resp)
}

func (h *Handler) buildCompanyRadarInsights(ctx context.Context, profileID string, slugs []string, limit int) (CompanyRadarInsightsResponse, error) {
	now := time.Now().UTC()
	out := CompanyRadarInsightsResponse{
		GeneratedAt: now,
		Insights:    []CompanyRadarInsight{},
	}

	var stats []CompanyOpeningStats
	if store := h.storesView().companyOpeningsStore; store != nil {
		loaded, err := store.ListCompanyOpeningStats(ctx, slugs)
		if err != nil {
			return out, err
		}
		stats = loaded
	}

	contactsByKey := map[string]int{}
	if cs, ok := storeCapability[contactLister](h); ok {
		if contacts, err := cs.ListContacts(ctx, profileID, "", ""); err == nil {
			for _, c := range contacts {
				if key := normalizeEmployerKey(c.CompanyName); key != "" {
					contactsByKey[key]++
				}
			}
		}
	}

	type appSummary struct {
		total, active int
		recentReject  bool
	}
	appsByKey := map[string]*appSummary{}
	if h.repo != nil {
		if apps, err := h.repo.ExportApplications(ctx, profileID, "", 300); err == nil {
			cutoff := now.AddDate(0, 0, -30)
			for _, a := range apps {
				key := normalizeEmployerKey(a.JobCompany)
				if key == "" {
					continue
				}
				entry := appsByKey[key]
				if entry == nil {
					entry = &appSummary{}
					appsByKey[key] = entry
				}
				entry.total++
				switch a.Status {
				case "saved", "in_progress", "applied", "interviewing", "offer":
					entry.active++
				case "rejected":
					if a.UpdatedAt.After(cutoff) {
						entry.recentReject = true
					}
				}
			}
		}
	}

	insights := computeRadarInsightsInternal(stats, contactsByKey, func(key string) (int, int, bool) {
		if entry := appsByKey[key]; entry != nil {
			return entry.total, entry.active, entry.recentReject
		}
		return 0, 0, false
	})
	out.TotalTrackedStats = len(stats)
	for _, it := range insights {
		if it.IsHiringSurge {
			out.SurgeCount++
		}
		if it.WarmContactCount > 0 {
			out.WarmOverlapCount++
		}
	}
	if len(insights) > limit {
		insights = insights[:limit]
	}
	out.Insights = insights
	return out, nil
}

func computeRadarInsightsInternal(
	stats []CompanyOpeningStats,
	contactsByKey map[string]int,
	appLookup func(key string) (total, active int, recentReject bool),
) []CompanyRadarInsight {
	out := make([]CompanyRadarInsight, 0, len(stats))
	for _, st := range stats {
		openRoles := derefIntOr(st.OpenRoles, 0)
		newRoles := derefIntOr(st.NewRoles, 0)
		remoteRoles := derefIntOr(st.RemoteRoles, 0)
		if openRoles == 0 && newRoles == 0 {
			continue
		}
		key := normalizeEmployerKey(strings.ReplaceAll(st.Slug, "-", " "))
		warm := contactsByKey[key]
		if warm == 0 {
			warm = contactsByKey[normalizeEmployerKey(st.Slug)]
		}
		totalApps, activeApps, recentReject := appLookup(key)

		remotePct := 0
		if openRoles > 0 {
			remotePct = min(100, (remoteRoles*100)/openRoles)
		}

		score := 20
		highlights := []string{}
		if newRoles >= 5 {
			score += 35
			highlights = append(highlights, "Hiring surge with fresh openings")
		} else if newRoles >= 2 {
			score += 20
			highlights = append(highlights, "Actively adding new roles")
		}
		if openRoles >= 20 {
			score += 15
		} else if openRoles >= 5 {
			score += 8
		}
		if remotePct >= 40 {
			score += 10
			highlights = append(highlights, "High remote share")
		}
		if warm > 0 {
			score += 20
			highlights = append(highlights, "Warm contact in your Network CRM")
		}
		if recentReject {
			score -= 15
			highlights = append(highlights, "Recent rejection within 30 days")
		}
		score = min(max(score, 0), 100)
		surge := newRoles >= 5 || (openRoles >= 10 && newRoles*100/max(1, openRoles) >= 25)

		out = append(out, CompanyRadarInsight{
			Slug:             st.Slug,
			CompanyName:      strings.ReplaceAll(st.Slug, "-", " "),
			OpenRoles:        openRoles,
			NewRoles:         newRoles,
			RemoteRoles:      remoteRoles,
			RemoteRatioPct:   remotePct,
			SurgeScore:       score,
			IsHiringSurge:    surge,
			WarmContactCount: warm,
			TrackedAppCount:  totalApps,
			ActiveAppCount:   activeApps,
			CooldownWarning:  recentReject,
			CheckedAt:        st.CheckedAt,
			Highlights:       highlights,
		})
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].SurgeScore != out[j].SurgeScore {
			return out[i].SurgeScore > out[j].SurgeScore
		}
		return out[i].NewRoles > out[j].NewRoles
	})
	return out
}

func derefIntOr(v *int, fallback int) int {
	if v == nil {
		return fallback
	}
	return *v
}
