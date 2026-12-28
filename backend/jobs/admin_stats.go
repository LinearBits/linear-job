package jobs

import (
	"context"
	"net/http"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

// autoApplyAdminStats summarizes the assisted auto-apply system for the
// admin console: how many profiles opted into autopilot, how many kits are
// ready to apply, how many assisted applications have gone out, and the
// aggregate credit ledger (granted vs. consumed).
type autoApplyAdminStats struct {
	AutopilotEnabledProfiles int `json:"autopilotEnabledProfiles"`
	KitsReady                int `json:"kitsReady"`
	AssistedApplications     int `json:"assistedApplications"`
	CreditsGranted           int `json:"creditsGranted"`
	CreditsConsumed          int `json:"creditsConsumed"`
	ProfilesWithCredits      int `json:"profilesWithCredits"`
}

type autoApplyAdminStatsStore interface {
	GetAutoApplyAdminStats(ctx context.Context) (autoApplyAdminStats, error)
}

// handleAutoApplyAdminStats is admin-only and only backed when the store
// implements autoApplyAdminStatsStore (Postgres-backed Repository).
func (h *Handler) handleAutoApplyAdminStats(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	store := h.storesView().autoApplyAdminStatsStore
	ok := store != nil
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	if isDBChecked(h.repo) && !storeHasDB(h.repo) {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}

	stats, err := store.GetAutoApplyAdminStats(r.Context())
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, stats)
}
