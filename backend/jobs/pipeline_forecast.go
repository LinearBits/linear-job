package jobs

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mcp"

	"github.com/LinearBits/linear-job/access"
)

// PipelineForecast models expected interviews, projected offers, and estimated
// weeks to an offer from the candidate's real conversion rates and weekly pace.
type PipelineForecast struct {
	WindowDays              int      `json:"windowDays"`
	WeeklyPace              float64  `json:"weeklyPace"`
	WeeklyGoal              int      `json:"weeklyGoal"`
	ActiveApplied           int      `json:"activeApplied"`
	ActiveInterviewing      int      `json:"activeInterviewing"`
	ActiveOffers            int      `json:"activeOffers"`
	ReplyRate               float64  `json:"replyRate"`
	InterviewRate           float64  `json:"interviewRate"`
	OfferConversionRate     float64  `json:"offerConversionRate"`
	ExpectedInterviews30d   float64  `json:"expectedInterviews30d"`
	ProjectedOffersFromPipe float64  `json:"projectedOffersFromPipeline"`
	EstimatedWeeksToOffer   *int     `json:"estimatedWeeksToOffer,omitempty"`
	RecommendedWeeklyPace   int      `json:"recommendedWeeklyPace"`
	Confidence              string   `json:"confidence"` // "high" | "medium" | "benchmark_seeded"
	Insights                []string `json:"insights"`
}

func init() {
	RegisterFeatureModule(StaticFeatureModule{
		ID:          "pipeline-forecast",
		Group:       "analytics",
		Description: "Forecasts expected interviews, projected offers, and estimated weeks to next offer.",
		Workspace:   "pipeline",
		Endpoints:   []string{"GET /api/jobs/analytics/forecast"},
		Mount: func(h *Handler, mux access.Router) {
			mux.HandleFunc("GET /api/jobs/analytics/forecast", h.handlePipelineForecast)
		},
		ToolsFn: func(_ context.Context, h *Handler, p *jobcontract.Profile) []mcp.Tool {
			return []mcp.Tool{
				{
					Scope:       scopeRead,
					Name:        "get_pipeline_forecast",
					Title:       "Forecast interviews and time to offer",
					Description: "Projects 30-day interview volume, expected offers from the current pipeline, and estimated weeks to next offer.",
					InputSchema: mcp.Input(mcp.Fields{
						"windowDays": mcp.Integer(14, 180),
					}),
					Annotations: mcp.ReadOnly(),
					Run: func(ctx context.Context, args map[string]any) (any, error) {
						return h.computePipelineForecast(ctx, p.ID, argInt(args, "windowDays", 60, 14, 180))
					},
				},
			}
		},
	})
}

func (h *Handler) handlePipelineForecast(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireMember(w, r)
	if !ok {
		return
	}
	days := parseBoundedInt(r.URL.Query().Get("windowDays"), 60, 14, 180)
	forecast, err := h.computePipelineForecast(r.Context(), p.ID, days)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not compute pipeline forecast")
		return
	}
	writeNoStoreJSON(w, http.StatusOK, forecast)
}

func (h *Handler) computePipelineForecast(ctx context.Context, profileID string, windowDays int) (PipelineForecast, error) {
	now := time.Now().UTC()
	var apps []Application
	weeklyGoal := 10
	if h.repo != nil {
		loaded, err := h.repo.ExportApplications(ctx, profileID, "", 500)
		if err != nil {
			return PipelineForecast{}, err
		}
		apps = loaded
		if prefs, err := h.repo.GetApplyPreferences(ctx, profileID); err == nil && prefs.WeeklyGoal > 0 {
			weeklyGoal = prefs.WeeklyGoal
		}
	}
	return calculatePipelineForecast(apps, weeklyGoal, windowDays, now), nil
}

func calculatePipelineForecast(apps []Application, weeklyGoal, windowDays int, now time.Time) PipelineForecast {
	if weeklyGoal <= 0 {
		weeklyGoal = 10
	}
	since := now.AddDate(0, 0, -windowDays)
	weeks := math.Max(1.0, float64(windowDays)/7.0)

	var submitted, replied, interviewed, offered int
	var recentSubmitted int
	var activeApplied, activeInterviewing, activeOffers int

	for _, a := range apps {
		switch a.Status {
		case "applied":
			activeApplied++
		case "interviewing":
			activeInterviewing++
		case "offer":
			activeOffers++
		}
		isSub := a.AppliedAt != nil || (a.Status != "saved" && a.Status != "tentative" && a.Status != "in_progress")
		if !isSub {
			continue
		}
		submitted++
		ts := a.CreatedAt
		if a.AppliedAt != nil && !a.AppliedAt.IsZero() {
			ts = *a.AppliedAt
		}
		if !ts.Before(since) {
			recentSubmitted++
		}
		switch a.Status {
		case "interviewing":
			replied++
			interviewed++
		case "offer", "accepted":
			replied++
			interviewed++
			offered++
		case "rejected":
			replied++
		}
	}

	// Blend observed conversion with conservative industry priors when sample size is small.
	confidence := "benchmark_seeded"
	if submitted >= 25 {
		confidence = "high"
	} else if submitted >= 8 {
		confidence = "medium"
	}

	priorWeight := 6.0
	replyRate := (float64(replied) + 0.22*priorWeight) / (float64(submitted) + priorWeight)
	interviewRate := (float64(interviewed) + 0.12*priorWeight) / (float64(submitted) + priorWeight)
	offerGivenInterview := (float64(offered) + 0.25*4.0) / (float64(interviewed) + 4.0)

	weeklyPace := math.Round((float64(recentSubmitted)/weeks)*10) / 10
	effectivePace := weeklyPace
	if effectivePace < 1 {
		effectivePace = float64(weeklyGoal) * 0.5
	}

	projectedFromPipe := float64(activeOffers)*0.85 +
		float64(activeInterviewing)*offerGivenInterview +
		float64(activeApplied)*interviewRate*offerGivenInterview

	expectedInterviews30d := float64(activeApplied)*interviewRate + effectivePace*4.28*interviewRate
	expectedOffersPerWeek := math.Max(0.01, effectivePace*interviewRate*offerGivenInterview)

	var estWeeks *int
	if activeOffers > 0 {
		z := 1
		estWeeks = &z
	} else {
		remainingOfferProb := math.Max(0.15, 1.0-projectedFromPipe)
		w := int(math.Ceil(remainingOfferProb/expectedOffersPerWeek)) + 2
		if w > 52 {
			w = 52
		}
		estWeeks = &w
	}

	// Pace needed to expect 1 offer within ~8 weeks.
	targetOffersPerWeek := 1.0 / 6.0
	recPace := int(math.Ceil(targetOffersPerWeek / math.Max(0.005, interviewRate*offerGivenInterview)))
	recPace = min(max(recPace, 5), 40)

	insights := []string{}
	if activeOffers > 0 {
		insights = append(insights, fmt.Sprintf("You have %d active offer%s — use Offer Lab to model equity and negotiate.", activeOffers, pluralSuffix(activeOffers)))
	}
	if activeInterviewing > 0 {
		insights = append(insights, fmt.Sprintf("%d active interview loop%s contribute %.2f projected offers.", activeInterviewing, pluralSuffix(activeInterviewing), float64(activeInterviewing)*offerGivenInterview))
	}
	if weeklyPace < float64(weeklyGoal) {
		insights = append(insights, fmt.Sprintf("Current pace (%.1f/wk) is below your weekly goal (%d/wk). Reaching %d/wk accelerates time-to-offer.", weeklyPace, weeklyGoal, recPace))
	} else {
		insights = append(insights, fmt.Sprintf("Strong execution: %.1f applications/week meets or beats your %d/wk target.", weeklyPace, weeklyGoal))
	}
	if interviewRate < 0.08 && submitted >= 10 {
		insights = append(insights, "Interview rate is under 8% — run Résumé Impact Audit and Multi-Résumé Fit Matrix before queuing more roles.")
	}

	return PipelineForecast{
		WindowDays:              windowDays,
		WeeklyPace:              weeklyPace,
		WeeklyGoal:              weeklyGoal,
		ActiveApplied:           activeApplied,
		ActiveInterviewing:      activeInterviewing,
		ActiveOffers:            activeOffers,
		ReplyRate:               math.Round(replyRate*1000) / 10,
		InterviewRate:           math.Round(interviewRate*1000) / 10,
		OfferConversionRate:     math.Round(offerGivenInterview*1000) / 10,
		ExpectedInterviews30d:   math.Round(expectedInterviews30d*10) / 10,
		ProjectedOffersFromPipe: math.Round(projectedFromPipe*100) / 100,
		EstimatedWeeksToOffer:   estWeeks,
		RecommendedWeeklyPace:   recPace,
		Confidence:              confidence,
		Insights:                insights,
	}
}
