package jobs

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/LinearBits/linear-job/internal/roles"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

func (h *Handler) handleSalaryInsights(w http.ResponseWriter, r *http.Request) {
	if h.salaryComputer() == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "salary insights unavailable")
		return
	}
	q := r.URL.Query()
	currency := strings.ToUpper(strings.TrimSpace(q.Get("currency")))
	if currency == "" {
		currency = "USD"
	}
	if !validSalaryCurrency(currency) {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid currency")
		return
	}
	windowDays := defaultSalaryInsightsWindow
	if raw := strings.TrimSpace(q.Get("windowDays")); raw != "" {
		value, err := strconv.Atoi(raw)
		if err != nil || !validSalaryInsightsWindow(value) {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid windowDays")
			return
		}
		windowDays = value
	}
	country := strings.TrimSpace(q.Get("country"))
	if utf8.RuneCountInString(country) > maxSalaryCountryLength {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid country")
		return
	}
	country = normalizeGlobalCountry(country)
	titleQuery := strings.TrimSpace(q.Get("titleQuery"))
	if utf8.RuneCountInString(titleQuery) > maxSalaryTitleQueryLength {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid titleQuery")
		return
	}
	var role string
	if raw := strings.TrimSpace(q.Get("role")); raw != "" {
		category, ok := roles.Parse(raw)
		if !ok {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid role")
			return
		}
		role = string(category)
	}
	filter := SalaryInsightsFilter{
		Country:    country,
		Currency:   currency,
		WindowDays: windowDays,
		Role:       role,
	}

	snapshot, stale, err := h.salarySnapshot(r.Context(), filter, salaryInsightsWaitBudget, true)
	if err != nil {
		writeSalaryInsightsError(w, r, err)
		return
	}
	insights := snapshot.Insights
	if titleQuery != "" {
		insights.Titles, insights.TitleMatches = searchSalaryTitles(snapshot.TitleIndex, titleQuery)
		insights.TitleQuery = titleQuery
	}
	insights.Stale = stale
	writeSalaryInsights(w, insights)
}

func writeSalaryInsightsError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, context.Canceled) && r.Context().Err() != nil:
		slog.Info("salary insights canceled", "error", err)
	case errors.Is(err, errSalaryInsightsPreparing), errors.Is(err, context.DeadlineExceeded):
		// A first compute that outlasts the wait keeps running; the retry
		// finds its snapshot.
		w.Header().Set("Retry-After", "5")
		httputil.WriteErr(w, http.StatusServiceUnavailable,
			"Salary figures are still being prepared. Try again in a few seconds.")
	default:
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError,
			"Salary figures couldn't be loaded. Try again in a moment.")
	}
}

func writeSalaryInsights(w http.ResponseWriter, insights SalaryInsights) {
	insights = normalizeSalaryInsights(insights)
	if insights.Stale {
		// A newer snapshot is being computed; let the browser ask again soon.
		w.Header().Set("Cache-Control", salaryInsightsStaleCacheControl)
	} else {
		w.Header().Set("Cache-Control", salaryInsightsCacheControl)
	}
	httputil.WriteJSON(w, http.StatusOK, insights)
}

func normalizeSalaryInsights(insights SalaryInsights) SalaryInsights {
	if insights.Titles == nil {
		insights.Titles = []SalaryTitleInsight{}
	}
	if insights.Distribution == nil {
		insights.Distribution = []SalaryDistributionBucket{}
	}
	if insights.History == nil {
		insights.History = []SalaryHistoryPoint{}
	}
	if insights.WorkModes == nil {
		insights.WorkModes = []SalaryDimensionInsight{}
	}
	if insights.Seniority == nil {
		insights.Seniority = []SalaryDimensionInsight{}
	}
	if insights.Currencies == nil {
		insights.Currencies = []SalaryCurrencyCount{}
	}
	return insights
}

func validSalaryCurrency(currency string) bool {
	if len(currency) != 3 {
		return false
	}
	for _, ch := range currency {
		if ch < 'A' || ch > 'Z' {
			return false
		}
	}
	return true
}
