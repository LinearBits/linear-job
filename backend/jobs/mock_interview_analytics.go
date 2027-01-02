package jobs

import (
	"context"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"

	"github.com/LinearBits/linear-job/access"
)

// MockTrendPoint captures one completed mock interview score over time.
type MockTrendPoint struct {
	SessionID   string    `json:"sessionId"`
	Title       string    `json:"title"`
	Company     string    `json:"company"`
	Score       int       `json:"score"`
	Answered    int       `json:"answered"`
	Total       int       `json:"total"`
	CompletedAt time.Time `json:"completedAt"`
}

// MockInterviewAnalytics summarizes practice trajectory and focus areas.
type MockInterviewAnalytics struct {
	TotalSessions      int              `json:"totalSessions"`
	CompletedSessions  int              `json:"completedSessions"`
	TotalQuestionsDone int              `json:"totalQuestionsDone"`
	AverageScore       int              `json:"averageScore"`
	BestScore          int              `json:"bestScore"`
	ScoreDeltaRecent   int              `json:"scoreDeltaRecent"`
	TopStrengths       []string         `json:"topStrengths"`
	RecurringGaps      []string         `json:"recurringGaps"`
	RecommendedDrill   string           `json:"recommendedDrill"`
	Trend              []MockTrendPoint `json:"trend"`
}

func init() {
	RegisterFeatureModule(StaticFeatureModule{
		ID:          "mock-interview-analytics",
		Group:       "interviews",
		Description: "Tracks mock interview score progression, recurring strengths/gaps, and recommended next practice drill.",
		Workspace:   "pipeline",
		ModuleFlag:  jobcontract.FlagJobsInterviews,
		Endpoints:   []string{"GET /api/jobs/mock-interviews/analytics"},
		Mount: func(h *Handler, mux access.Router) {
			mux.HandleFunc("GET /api/jobs/mock-interviews/analytics", h.handleMockInterviewAnalytics)
		},
	})
}

func (h *Handler) handleMockInterviewAnalytics(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireMember(w, r)
	if !ok {
		return
	}
	analytics, err := h.computeMockInterviewAnalytics(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not compute mock interview analytics")
		return
	}
	writeNoStoreJSON(w, http.StatusOK, analytics)
}

func (h *Handler) computeMockInterviewAnalytics(ctx context.Context, profileID string) (MockInterviewAnalytics, error) {
	var sessions []MockInterview
	if ms, ok := storeCapability[mockInterviewLister](h); ok {
		loaded, err := ms.ListMockInterviews(ctx, profileID, maxMockInterviewsListed)
		if err != nil {
			return MockInterviewAnalytics{}, err
		}
		sessions = loaded
	}
	return summarizeMockInterviews(sessions), nil
}

func summarizeMockInterviews(sessions []MockInterview) MockInterviewAnalytics {
	out := MockInterviewAnalytics{
		TotalSessions: len(sessions),
		TopStrengths:  []string{},
		RecurringGaps: []string{},
		Trend:         []MockTrendPoint{},
	}

	strengthCounts := map[string]int{}
	gapCounts := map[string]int{}
	scoreSum := 0

	for _, s := range sessions {
		out.TotalQuestionsDone += s.Answered
		if s.Score != nil {
			sc := *s.Score
			out.CompletedSessions++
			scoreSum += sc
			if sc > out.BestScore {
				out.BestScore = sc
			}
			ts := s.UpdatedAt
			if s.CompletedAt != nil {
				ts = *s.CompletedAt
			}
			out.Trend = append(out.Trend, MockTrendPoint{
				SessionID:   s.ID,
				Title:       s.Title,
				Company:     s.Company,
				Score:       sc,
				Answered:    s.Answered,
				Total:       s.Total,
				CompletedAt: ts,
			})
		}
		for _, st := range s.Summary.Strengths {
			if clean := strings.TrimSpace(st); clean != "" {
				strengthCounts[clean]++
			}
		}
		for _, imp := range s.Summary.Improve {
			if clean := strings.TrimSpace(imp); clean != "" {
				gapCounts[clean]++
			}
		}
	}

	sort.SliceStable(out.Trend, func(i, j int) bool {
		return out.Trend[i].CompletedAt.Before(out.Trend[j].CompletedAt)
	})
	if out.CompletedSessions > 0 {
		out.AverageScore = scoreSum / out.CompletedSessions
	}
	if len(out.Trend) >= 2 {
		out.ScoreDeltaRecent = out.Trend[len(out.Trend)-1].Score - out.Trend[0].Score
	}

	out.TopStrengths = topFrequencyStrings(strengthCounts, 4)
	out.RecurringGaps = topFrequencyStrings(gapCounts, 4)

	switch {
	case out.CompletedSessions == 0:
		out.RecommendedDrill = "Start a 6-question Mixed mock interview linked to your highest-priority application."
	case out.AverageScore < 70:
		out.RecommendedDrill = "Run a Behavioral STAR drill focusing on quantified outcomes and concise 90-second answers."
	case out.AverageScore < 85:
		out.RecommendedDrill = "Practice a Senior System Design or Technical Deep-Dive session targeting your top gap skills."
	default:
		out.RecommendedDrill = "Strong readiness! Run a quick company-specific warm-up 24 hours before your next live round."
	}

	return out
}

func topFrequencyStrings(counts map[string]int, limit int) []string {
	type kv struct {
		k string
		v int
	}
	list := make([]kv, 0, len(counts))
	for k, v := range counts {
		list = append(list, kv{k: k, v: v})
	}
	sort.SliceStable(list, func(i, j int) bool {
		if list[i].v != list[j].v {
			return list[i].v > list[j].v
		}
		return list[i].k < list[j].k
	})
	out := make([]string, 0, min(limit, len(list)))
	for i := 0; i < len(list) && i < limit; i++ {
		out = append(out, list[i].k)
	}
	return out
}
