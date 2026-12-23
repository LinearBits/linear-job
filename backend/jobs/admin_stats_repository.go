package jobs

import (
	"context"
	"errors"
)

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
