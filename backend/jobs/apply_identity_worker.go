package jobs

import (
	"context"
	"log/slog"
	"time"

	"github.com/LinearBits/linear-job/access"
)

// Every member gets an AI Apply sign-up identity — the apply-inbox email and a
// site username — without first having to open Jobs. This worker backfills
// existing members and picks up new sign-ups on its next pass. Guests (no
// email) are skipped; they get one when they open Jobs as before.

const (
	applyIdentityPollInterval = 10 * time.Minute
	applyIdentityFirstDelay   = 30 * time.Second
	applyIdentityBatchLimit   = 500
)

type applyIdentityCandidate struct {
	ProfileID   string
	DisplayName string
}

// applyIdentityStore lists members who still lack part of their identity.
type applyIdentityStore interface {
	ListProfilesMissingApplyIdentity(ctx context.Context, limit int) ([]applyIdentityCandidate, error)
}

// ListProfilesMissingApplyIdentity reserves the least recently tried members
// who still need an apply inbox or site username.
func (r *Repository) ListProfilesMissingApplyIdentity(ctx context.Context, limit int) ([]applyIdentityCandidate, error) {
	rows, err := r.db.Pool().Query(ctx, `
with candidates as (
select p.id, coalesce(p.display_name, '') as display_name
from public.profiles p
left join linear_job.jobtrace_applicant_profile a on a.profile_id = p.id
left join linear_job.jobtrace_ai_apply_settings s on s.profile_id = p.id
left join linear_job.jobtrace_apply_identity_attempts r on r.profile_id = p.id
where coalesce(p.email, '') <> ''
  and (coalesce(a.apply_inbox_address, '') = '' or a.apply_inbox_enabled is not true or s.site_username is null or a.apply_inbox_local_part ~ '^u_[0-9a-f]{32}$' or lower(a.apply_inbox_address) like '%@apply.%')
order by r.attempted_at asc nulls first, p.created_at, p.id
limit $1
for update of p skip locked
), attempts as (
  insert into linear_job.jobtrace_apply_identity_attempts (profile_id, attempted_at)
  select id, now() from candidates
  on conflict (profile_id) do update set attempted_at = excluded.attempted_at
  returning profile_id
)
select c.id::text, c.display_name from candidates c join attempts r on r.profile_id = c.id`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []applyIdentityCandidate
	for rows.Next() {
		var c applyIdentityCandidate
		if err := rows.Scan(&c.ProfileID, &c.DisplayName); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// RunApplyIdentityWorker provisions missing identities every few minutes while
// Jobs is on. Each step is idempotent, so replicas may overlap safely.
func (h *Handler) RunApplyIdentityWorker(ctx context.Context, enabled access.Switch) {
	if h == nil || h.repo == nil || h.mail == nil || h.mail.ApplyMailDomain() == "" {
		return
	}
	timer := time.NewTimer(applyIdentityFirstDelay)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
			if enabled.On(ctx) {
				h.provisionApplyIdentities(ctx)
			}
			timer.Reset(applyIdentityPollInterval)
		}
	}
}

// provisionApplyIdentities gives up to one batch of members their apply inbox
// and site username, and reports how many it completed.
func (h *Handler) provisionApplyIdentities(ctx context.Context) int {
	lister, ok := h.repo.(applyIdentityStore)
	if !ok {
		return 0
	}
	store, ok := h.repo.(aiApplyStore)
	if !ok {
		return 0
	}
	candidates, err := lister.ListProfilesMissingApplyIdentity(ctx, applyIdentityBatchLimit)
	if err != nil {
		slog.Warn("jobs: apply identity scan failed", "error", err)
		return 0
	}
	done := 0
	for _, c := range candidates {
		if ctx.Err() != nil {
			break
		}
		vault, err := h.ensureApplyInbox(ctx, c.ProfileID)
		if err != nil {
			slog.Warn("jobs: apply identity inbox failed", "profile", c.ProfileID, "error", err)
			continue
		}
		if _, err := h.aiApplySiteUsername(ctx, store, c.ProfileID, firstNonBlank(vault.FullName, c.DisplayName)); err != nil {
			slog.Warn("jobs: apply identity username failed", "profile", c.ProfileID, "error", err)
			continue
		}
		done++
	}
	if done > 0 {
		slog.Info("jobs: apply identities provisioned", "count", done, "scanned", len(candidates))
	}
	return done
}
