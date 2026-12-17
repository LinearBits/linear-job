package jobs

import (
	"context"
	"errors"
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
	store, ok := h.repo.(autoApplyAdminStatsStore)
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	if repo, isRepo := h.repo.(*Repository); isRepo && repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}

	stats, err := store.GetAutoApplyAdminStats(r.Context())
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, stats)
}

func (r *Repository) GetAutoApplyAdminStats(ctx context.Context) (autoApplyAdminStats, error) {
	var s autoApplyAdminStats
	if r == nil || r.db == nil {
		return s, errors.New("database not available")
	}
	err := r.db.Pool().QueryRow(ctx, `
		select
			(select count(*) from linear_job.jobtrace_apply_preferences where autopilot_enabled = true),
			(select count(*) from linear_job.jobtrace_applications where kit_ready = true),
			(select count(*) from linear_job.jobtrace_applications where apply_method = 'assisted'),
			(select coalesce(sum(delta), 0) from linear_job.jobtrace_credit_ledger where delta > 0),
			(select coalesce(sum(-delta), 0) from linear_job.jobtrace_credit_ledger where delta < 0),
			(select count(*) from linear_job.jobtrace_apply_credits)
	`).Scan(
		&s.AutopilotEnabledProfiles,
		&s.KitsReady,
		&s.AssistedApplications,
		&s.CreditsGranted,
		&s.CreditsConsumed,
		&s.ProfilesWithCredits,
	)
	return s, err
}
