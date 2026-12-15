package jobs

import (
	"context"
	"math"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

// FxRate is one row of linear_job.fx_rates: what one unit of Currency is
// worth in US dollars. linear_job.to_usd() reads it for salary filters and
// the salary sort.
type FxRate struct {
	Currency   string    `json:"currency"`
	USDPerUnit float64   `json:"usdPerUnit"`
	Source     string    `json:"source"`
	UpdatedAt  time.Time `json:"updatedAt"`
}

const maxFxRateUpdates = 200

var fxCurrencyPattern = regexp.MustCompile(`^[A-Z]{3}$`)

type fxRateStore interface {
	ListFxRates(ctx context.Context) ([]FxRate, error)
	UpsertFxRate(ctx context.Context, currency string, usdPerUnit float64, source string) error
}

func (r *Repository) ListFxRates(ctx context.Context) ([]FxRate, error) {
	rows, err := r.db.Q.ListFxRates(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]FxRate, 0, len(rows))
	for _, row := range rows {
		rate, err := strconv.ParseFloat(row.UsdPerUnit, 64)
		if err != nil {
			return nil, err
		}
		out = append(out, FxRate{Currency: row.Currency, USDPerUnit: rate, Source: row.Source, UpdatedAt: row.UpdatedAt.Time})
	}
	return out, nil
}

func (r *Repository) UpsertFxRate(ctx context.Context, currency string, usdPerUnit float64, source string) error {
	return r.db.Q.UpsertFxRate(ctx, postgres.UpsertFxRateParams{
		Currency:   currency,
		UsdPerUnit: strconv.FormatFloat(usdPerUnit, 'f', -1, 64),
		Source:     source,
	})
}

var _ fxRateStore = (*Repository)(nil)

// normalizeFxRateUpdate validates one admin rate; ok is false for a bad
// currency code, a rate outside (0, 1e6) or a source over 40 characters.
func normalizeFxRateUpdate(in FxRate) (FxRate, bool) {
	in.Currency = strings.ToUpper(strings.TrimSpace(in.Currency))
	in.Source = strings.TrimSpace(in.Source)
	if in.Source == "" {
		in.Source = "admin"
	}
	if !fxCurrencyPattern.MatchString(in.Currency) || len(in.Source) > 40 ||
		math.IsNaN(in.USDPerUnit) || in.USDPerUnit <= 0 || in.USDPerUnit >= 1e6 {
		return FxRate{}, false
	}
	if in.Currency == "USD" && in.USDPerUnit != 1 {
		return FxRate{}, false
	}
	return in, true
}

func (h *Handler) handleListFxRates(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	store, ok := h.repo.(fxRateStore)
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	rates, err := store.ListFxRates(r.Context())
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"rates": rates})
}

// handlePutFxRates refreshes rates an admin supplies; the server never fetches
// rates itself.
func (h *Handler) handlePutFxRates(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	store, ok := h.repo.(fxRateStore)
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	var body struct {
		Rates []FxRate `json:"rates"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if len(body.Rates) == 0 || len(body.Rates) > maxFxRateUpdates {
		httputil.WriteErr(w, http.StatusBadRequest, "rates must hold 1 to 200 entries")
		return
	}
	clean := make([]FxRate, len(body.Rates))
	for i, in := range body.Rates {
		rate, ok := normalizeFxRateUpdate(in)
		if !ok {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid rate for "+strconv.Quote(in.Currency))
			return
		}
		clean[i] = rate
	}
	for _, rate := range clean {
		if err := store.UpsertFxRate(r.Context(), rate.Currency, rate.USDPerUnit, rate.Source); err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
			return
		}
	}
	if h.boardCache != nil {
		h.boardCache.invalidate()
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"updated": len(clean)})
}
