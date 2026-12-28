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
	lister := h.storesView().applyIdentityStore
	ok := lister != nil
	if !ok {
		return 0
	}
	store := h.storesView().aiApplyStore
	ok = store != nil
	if !ok {
		return 0
	}
	candidates, err := lister.ListProfilesMissingApplyIdentity(ctx, applyIdentityBatchLimit)
	if err != nil {
		slog.WarnContext(ctx, "jobs: apply identity scan failed", "error", err)
		return 0
	}
	done := 0
	for _, c := range candidates {
		if ctx.Err() != nil {
			break
		}
		vault, err := h.ensureApplyInbox(ctx, c.ProfileID)
		if err != nil {
			slog.WarnContext(ctx, "jobs: apply identity inbox failed", "profile", c.ProfileID, "error", err)
			continue
		}
		if _, err := h.aiApplySiteUsername(ctx, store, c.ProfileID, firstNonBlank(vault.FullName, c.DisplayName)); err != nil {
			slog.WarnContext(ctx, "jobs: apply identity username failed", "profile", c.ProfileID, "error", err)
			continue
		}
		done++
	}
	if done > 0 {
		slog.InfoContext(ctx, "jobs: apply identities provisioned", "count", done, "scanned", len(candidates))
	}
	return done
}
