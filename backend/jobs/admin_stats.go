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

// handleAutoApplyAdminStats is admin-only and only backed when the store is
// the real Postgres-backed Repository (mirrors handleAdminPoll's guard).
func (h *Handler) handleAutoApplyAdminStats(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}

	stats, err := loadAutoApplyAdminStats(r.Context(), repo)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, stats)
}

func loadAutoApplyAdminStats(ctx context.Context, repo *Repository) (autoApplyAdminStats, error) {
	var s autoApplyAdminStats
	pool := repo.db.Pool()

	if err := pool.QueryRow(ctx,
		`select count(*) from linear_job.jobtrace_apply_preferences where autopilot_enabled = true`,
	).Scan(&s.AutopilotEnabledProfiles); err != nil {
		return s, err
	}
	if err := pool.QueryRow(ctx,
		`select count(*) from linear_job.jobtrace_applications where kit_ready = true`,
	).Scan(&s.KitsReady); err != nil {
		return s, err
	}
	if err := pool.QueryRow(ctx,
		`select count(*) from linear_job.jobtrace_applications where apply_method = 'assisted'`,
	).Scan(&s.AssistedApplications); err != nil {
		return s, err
	}
	if err := pool.QueryRow(ctx,
		`select coalesce(sum(delta), 0) from linear_job.jobtrace_credit_ledger where delta > 0`,
	).Scan(&s.CreditsGranted); err != nil {
		return s, err
	}
	if err := pool.QueryRow(ctx,
		`select coalesce(sum(-delta), 0) from linear_job.jobtrace_credit_ledger where delta < 0`,
	).Scan(&s.CreditsConsumed); err != nil {
		return s, err
	}
	if err := pool.QueryRow(ctx,
		`select count(*) from linear_job.jobtrace_apply_credits`,
	).Scan(&s.ProfilesWithCredits); err != nil {
		return s, err
	}
	return s, nil
}
