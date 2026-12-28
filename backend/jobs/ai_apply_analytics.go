package jobs

import (
	"context"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

// AIApplyFunnel counts the candidate's runs and downstream pipeline outcomes
// across a chosen window.
type AIApplyFunnel struct {
	TotalRuns  int `json:"totalRuns"`
	Queued     int `json:"queued"`
	Running    int `json:"running"`
	NeedsUser  int `json:"needsUser"`
	Submitted  int `json:"submitted"`
	Failed     int `json:"failed"`
	Canceled   int `json:"canceled"`
	Replies    int `json:"replies"`
	Interviews int `json:"interviews"`
	Offers     int `json:"offers"`
}

// AIApplyRates reports percentage conversion rates (0-100) for the funnel.
type AIApplyRates struct {
	SubmitRate    float64 `json:"submitRate"`
	ReplyRate     float64 `json:"replyRate"`
	InterviewRate float64 `json:"interviewRate"`
	OfferRate     float64 `json:"offerRate"`
}

// AIApplyDailyPoint aggregates one UTC day's run outcomes for velocity charts.
type AIApplyDailyPoint struct {
	Date      string `json:"date"`
	Submitted int    `json:"submitted"`
	Failed    int    `json:"failed"`
	NeedsUser int    `json:"needsUser"`
	Queued    int    `json:"queued"`
}

// AIApplyATSBreakdown summarizes one member's outcomes by ATS provider.
type AIApplyATSBreakdown struct {
	ATSProvider string   `json:"atsProvider"`
	Label       string   `json:"label"`
	Total       int      `json:"total"`
	Submitted   int      `json:"submitted"`
	Failed      int      `json:"failed"`
	NeedsUser   int      `json:"needsUser"`
	SuccessRate float64  `json:"successRate"`
	AvgSeconds  *float64 `json:"avgSeconds,omitempty"`
}

// AIApplyBlockerCount tallies why runs stopped or needed attention.
type AIApplyBlockerCount struct {
	Reason string `json:"reason"`
	Label  string `json:"label"`
	Count  int    `json:"count"`
}

// AIApplyAnalytics is returned by GET /api/jobs/ai-apply/analytics.
type AIApplyAnalytics struct {
	Window                string                `json:"window"`
	Funnel                AIApplyFunnel         `json:"funnel"`
	Rates                 AIApplyRates          `json:"rates"`
	AvgSubmitSeconds      *float64              `json:"avgSubmitSeconds,omitempty"`
	EstimatedMinutesSaved int                   `json:"estimatedMinutesSaved"`
	DailyVelocity         []AIApplyDailyPoint   `json:"dailyVelocity"`
	ByATS                 []AIApplyATSBreakdown `json:"byAts"`
	TopBlockers           []AIApplyBlockerCount `json:"topBlockers"`
}

type aiApplyAnalyticsStore interface {
	QueryAIApplyAnalytics(ctx context.Context, profileID string, windowDays int) (*AIApplyAnalytics, error)
}

func emptyAIApplyAnalytics(window string) *AIApplyAnalytics {
	return &AIApplyAnalytics{
		Window:        window,
		DailyVelocity: []AIApplyDailyPoint{},
		ByATS:         []AIApplyATSBreakdown{},
		TopBlockers:   []AIApplyBlockerCount{},
	}
}

func parseAIApplyAnalyticsWindow(raw string) (string, int, bool) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "30d":
		return "30d", 30, true
	case "7d":
		return "7d", 7, true
	case "all":
		return "all", 0, true
	default:
		return "", 0, false
	}
}

// handleAIApplyAnalytics returns conversion funnel, daily velocity, ATS pass
// rates, and top blockers for the signed-in member's own AI Apply runs.
func (h *Handler) handleAIApplyAnalytics(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	window, days, valid := parseAIApplyAnalyticsWindow(r.URL.Query().Get("window"))
	if !valid {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "window must be 7d, 30d, or all")
		return
	}
	store := h.storesView().aiApplyAnalyticsStore
	ok = store != nil
	if !ok {
		w.Header().Set("Cache-Control", "no-store")
		httputil.WriteJSON(w, http.StatusOK, emptyAIApplyAnalytics(window))
		return
	}
	stats, err := store.QueryAIApplyAnalytics(r.Context(), p.ID, days)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "analytics query failed")
		return
	}
	if stats == nil {
		stats = emptyAIApplyAnalytics(window)
	}
	stats.Window = window
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, stats)
}
