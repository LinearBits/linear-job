package jobs

import (
	"log/slog"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"

	"github.com/LinearBits/linear-job/access"
)

// OptimizedQueueItem scores one queued AI Apply run by multi-factor
// land-fast priority (ATS speed/reliability, posting freshness, fit score,
// warm CRM contacts, and user priority).
type OptimizedQueueItem struct {
	RunID           string   `json:"runId"`
	ApplicationID   string   `json:"applicationId"`
	JobTitle        string   `json:"jobTitle"`
	JobCompany      string   `json:"jobCompany"`
	ATSProvider     string   `json:"atsProvider"`
	CurrentPosition int      `json:"currentPosition"`
	OptimalPosition int      `json:"optimalPosition"`
	PriorityScore   int      `json:"priorityScore"` // 0..100
	Reasons         []string `json:"reasons"`
}

// OptimizeQueueResponse is returned by POST /api/jobs/ai-apply/optimize-queue.
type OptimizeQueueResponse struct {
	Applied     bool                 `json:"applied"`
	Reordered   int                  `json:"reordered"`
	TotalQueued int                  `json:"totalQueued"`
	RankedRuns  []OptimizedQueueItem `json:"rankedRuns"`
}

func init() {
	RegisterFeatureModule(StaticFeatureModule{
		ID:          "ai-apply-queue-optimizer",
		Group:       "apply",
		Description: "Ranks and optionally re-orders queued AI Apply runs by freshness, ATS reliability, fit, and warm paths.",
		Workspace:   "apply",
		ModuleFlag:  jobcontract.FlagJobsAiApply,
		Endpoints:   []string{"POST /api/jobs/ai-apply/optimize-queue"},
		Mount: func(h *Handler, mux access.Router) {
			mux.HandleFunc("POST /api/jobs/ai-apply/optimize-queue", h.handleOptimizeAIApplyQueue)
		},
	})
}

func (h *Handler) handleOptimizeAIApplyQueue(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireMember(w, r)
	if !ok {
		return
	}
	var body struct {
		Apply bool `json:"apply"`
	}
	if !decodeOptionalJSONBody(w, r, &body) {
		return
	}
	if body.Apply && h.refuseWhileImpersonating(w, r) {
		return
	}
	store, ok := h.aiApplyStore(w, r)
	if !ok {
		return
	}

	runs, err := store.ListAIApplyActiveRuns(ctx, p.ID, 50)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not load queued runs")
		return
	}

	queued := make([]AIApplyRun, 0, len(runs))
	appIDs := make([]string, 0, len(runs))
	for _, run := range runs {
		if run.Status == aiRunQueued {
			queued = append(queued, run)
			if run.ApplicationID != "" {
				appIDs = append(appIDs, run.ApplicationID)
			}
		}
	}
	if len(queued) == 0 {
		writeNoStoreJSON(w, http.StatusOK, OptimizeQueueResponse{
			Applied:     body.Apply,
			TotalQueued: 0,
			RankedRuns:  []OptimizedQueueItem{},
		})
		return
	}

	// Enrich with application fit/priority and warm CRM contact companies.
	appByID := map[string]Application{}
	if len(appIDs) > 0 {
		if apps, err := h.repo.ListApplicationsByIDs(ctx, p.ID, appIDs); err == nil {
			ptrs := appPointers(apps)
			h.attachApplicationFits(ctx, p.ID, ptrs)
			for _, a := range ptrs {
				if a != nil {
					appByID[a.ID] = *a
				}
			}
		}
	}
	warmCompanies := map[string]bool{}
	if contactsStore, ok := storeCapability[contactLister](h); ok {
		if contacts, err := contactsStore.ListContacts(ctx, p.ID, "", ""); err == nil {
			for _, c := range contacts {
				if key := normalizeEmployerKey(c.CompanyName); key != "" {
					warmCompanies[key] = true
				}
			}
		}
	}

	ranked := rankQueuedRuns(queued, appByID, warmCompanies, time.Now().UTC())
	reordered := 0
	if body.Apply {
		if priStore := h.storesView().aiApplyPriorityStore; priStore != nil {
			// Apply in reverse order so item 0 lands at the front of the queue.
			for i := len(ranked) - 1; i >= 0; i-- {
				if _, err := priStore.PrioritizeAIApplyRun(ctx, p.ID, ranked[i].RunID); err != nil {
					slog.WarnContext(ctx, "ai_apply: optimize queue prioritize failed", "runId", ranked[i].RunID, "error", err)
					continue
				}
				if ranked[i].CurrentPosition != ranked[i].OptimalPosition {
					reordered++
				}
				h.PublishApplicationChange(ctx, p.ID, ranked[i].ApplicationID, ApplicationChangeSourceAIApply)
			}
		}
	}

	writeNoStoreJSON(w, http.StatusOK, OptimizeQueueResponse{
		Applied:     body.Apply,
		Reordered:   reordered,
		TotalQueued: len(ranked),
		RankedRuns:  ranked,
	})
}

func rankQueuedRuns(
	queued []AIApplyRun,
	appByID map[string]Application,
	warmCompanies map[string]bool,
	now time.Time,
) []OptimizedQueueItem {
	items := make([]OptimizedQueueItem, 0, len(queued))
	for idx, run := range queued {
		score := 50
		reasons := []string{}
		ats := LookupATSAdapter(run.ApplyURL, run.ATSProvider)

		switch ats.AutomationTier {
		case "native":
			score += 20
			reasons = append(reasons, "First-party instant submit")
		case "full":
			score += 12
			reasons = append(reasons, "Fast "+ats.Label+" adapter")
		case "assisted":
			score -= 5
		}

		if run.Channel == "email" {
			score += 15
			reasons = append(reasons, "Direct email apply")
		}

		if app, ok := appByID[run.ApplicationID]; ok {
			if strings.EqualFold(app.Priority, "high") || app.Priority == "1" {
				score += 15
				reasons = append(reasons, "High priority role")
			}
			if app.Fit != nil {
				if app.Fit.Score >= 80 {
					score += 15
					reasons = append(reasons, "Strong résumé fit")
				} else if app.Fit.Score >= 65 {
					score += 8
					reasons = append(reasons, "Good résumé fit")
				}
			}
			ageHours := now.Sub(app.CreatedAt).Hours()
			if ageHours <= 48 {
				score += 10
				reasons = append(reasons, "Fresh posting (<48h)")
			}
		}

		if warmCompanies[normalizeEmployerKey(run.JobCompany)] {
			score += 12
			reasons = append(reasons, "Warm contact at employer")
		}

		if run.HoldUntil != nil && run.HoldUntil.After(now) {
			score -= 25
			reasons = append(reasons, "Currently paced/cooling down")
		}

		if len(reasons) == 0 {
			reasons = append(reasons, "Standard queued priority")
		}
		items = append(items, OptimizedQueueItem{
			RunID:           run.ID,
			ApplicationID:   run.ApplicationID,
			JobTitle:        run.JobTitle,
			JobCompany:      run.JobCompany,
			ATSProvider:     ats.ID,
			CurrentPosition: idx + 1,
			PriorityScore:   min(max(score, 0), 100),
			Reasons:         reasons,
		})
	}

	sort.SliceStable(items, func(i, j int) bool {
		if items[i].PriorityScore != items[j].PriorityScore {
			return items[i].PriorityScore > items[j].PriorityScore
		}
		return items[i].CurrentPosition < items[j].CurrentPosition
	})
	for i := range items {
		items[i].OptimalPosition = i + 1
	}
	return items
}
