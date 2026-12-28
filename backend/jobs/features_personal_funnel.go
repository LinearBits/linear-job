package jobs

import (
	"context"
	"math"
	"net/http"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

type WeeklyFunnelPoint struct {
	WeekStart  string `json:"weekStart"`
	Applied    int    `json:"applied"`
	Interviews int    `json:"interviews"`
	Offers     int    `json:"offers"`
	Rejected   int    `json:"rejected"`
}

type SearchFunnelDTO struct {
	WindowDays     int                 `json:"windowDays"`
	TotalTracked   int                 `json:"totalTracked"`
	SavedCount     int                 `json:"savedCount"`
	AppliedCount   int                 `json:"appliedCount"`
	InterviewCount int                 `json:"interviewCount"`
	OfferCount     int                 `json:"offerCount"`
	RejectedCount  int                 `json:"rejectedCount"`
	WithdrawnCount int                 `json:"withdrawnCount"`
	ActiveOffers   int                 `json:"activeOffers"`
	InterviewRate  float64             `json:"interviewRate"`
	OfferRate      float64             `json:"offerRate"`
	WeeklyActivity []WeeklyFunnelPoint `json:"weeklyActivity"`
}

type searchFunnelStore interface {
	QuerySearchFunnel(ctx context.Context, profileID string, days int) (SearchFunnelDTO, error)
}

func (h *Handler) handleAnalyticsFunnel(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store := h.storesView().searchFunnelStore
	ok = store != nil
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	days := parseBoundedInt(r.URL.Query().Get("days"), 60, 7, 365)
	funnel, err := store.QuerySearchFunnel(r.Context(), p.ID, days)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"funnel": finalizeFunnelRates(funnel)})
}

func finalizeFunnelRates(f SearchFunnelDTO) SearchFunnelDTO {
	progressed := f.AppliedCount + f.InterviewCount + f.OfferCount + f.RejectedCount
	if progressed > 0 {
		reachedInterview := f.InterviewCount + f.OfferCount
		f.InterviewRate = math.Round((float64(reachedInterview)/float64(progressed))*1000) / 10
		f.OfferRate = math.Round((float64(f.OfferCount)/float64(progressed))*1000) / 10
	}
	if f.WeeklyActivity == nil {
		f.WeeklyActivity = []WeeklyFunnelPoint{}
	}
	return f
}
