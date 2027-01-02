package jobs

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/LinearBits/linear-job/access"
	"github.com/LinearBits/linear-job/internal/careersite"
)

// Weekly throttled company stats sync.
//
// Spreads lightweight open-role count refreshes across days so the directory
// stays informative without jamming the database or hiring platforms:
//   - Only stores compact summary counts (open_roles, new_roles_7d, remote_roles,
//     role_mix) in jobs.company_opening_stats — never writes individual job rows
//     into jobs.company_openings.
//   - Refreshes at most companyStatsBatchSize (3) companies every 10 minutes
//     (sequentially, respecting careersite's per-platform rate limits), spreading
//     ~2,240 readable companies gently across ~5-7 days on a 7-day freshness cycle.

const (
	companyStatsWeeklyMaxAge = 7 * 24 * time.Hour
	companyStatsPollInterval = 10 * time.Minute
	companyStatsFirstDelay   = 2 * time.Minute
	companyStatsBatchSize    = 3
	companyStatsReadTimeout  = 20 * time.Second
	companyStatsSaveTimeout  = 5 * time.Second
)

// RunCompanyStatsWorker gently refreshes stale company opening statistics on a
// weekly cadence, paced in tiny batches over several days.
func (h *Handler) RunCompanyStatsWorker(ctx context.Context, enabled access.Switch) {
	if h == nil || h.boards == nil {
		return
	}
	timer := time.NewTimer(companyStatsFirstDelay)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
			if enabled.On(ctx) {
				h.syncWeeklyCompanyStatsBatch(ctx, companyStatsBatchSize)
			}
			timer.Reset(companyStatsPollInterval)
		}
	}
}

// syncWeeklyCompanyStatsBatch claims up to limit companies whose stats are
// missing or older than a week and updates their summary counts sequentially.
// Returns the number of companies successfully updated.
func (h *Handler) syncWeeklyCompanyStatsBatch(ctx context.Context, limit int) int {
	if h == nil || h.boards == nil || limit <= 0 {
		return 0
	}
	store := h.storesView().companyOpeningsStore
	if store == nil {
		return 0
	}
	readable := careersite.ReadableSlugs()
	if len(readable) == 0 {
		return 0
	}
	claimed, err := store.ClaimStaleCompanyStats(ctx, readable, companyStatsWeeklyMaxAge, limit)
	if err != nil {
		slog.WarnContext(ctx, "jobs: claim weekly company stats failed", "error", err)
		return 0
	}
	updated := 0
	for _, slug := range claimed {
		if ctx.Err() != nil {
			releaseCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), companyStatsSaveTimeout)
			_ = store.ReleaseCompanyBoard(releaseCtx, slug)
			cancel()
			continue
		}
		if h.readCompanyStatsOnly(ctx, store, slug) {
			updated++
		}
	}
	if updated > 0 {
		slog.InfoContext(ctx, "jobs: weekly company stats batch synced", "updated", updated, "claimed", len(claimed))
	}
	return updated
}

func (h *Handler) readCompanyStatsOnly(ctx context.Context, store companyOpeningsStore, slug string) bool {
	company, ok := careersite.Find(slug)
	if !ok || !company.Readable() {
		releaseCtx, cancelRelease := context.WithTimeout(context.WithoutCancel(ctx), companyStatsSaveTimeout)
		defer cancelRelease()
		if relErr := store.ReleaseCompanyBoard(releaseCtx, slug); relErr != nil {
			slog.ErrorContext(ctx, "release unreadable company stats claim", "company", slug, "error", relErr)
		}
		return false
	}
	readCtx, cancelRead := context.WithTimeout(ctx, companyStatsReadTimeout)
	defer cancelRead()
	board, err := h.boards.Read(readCtx, company)

	saveCtx, cancelSave := context.WithTimeout(context.WithoutCancel(ctx), companyStatsSaveTimeout)
	defer cancelSave()
	if errors.Is(err, careersite.ErrBusy) {
		if relErr := store.ReleaseCompanyBoard(saveCtx, slug); relErr != nil {
			slog.ErrorContext(ctx, "release busy company stats claim", "company", slug, "error", relErr)
		}
		return false
	}
	if err != nil {
		slog.WarnContext(ctx, "weekly company stats read failed", "company", slug, "provider", company.Provider, "error", err)
		if failErr := store.FailCompanyBoard(saveCtx, slug); failErr != nil {
			slog.ErrorContext(ctx, "record company stats failure", "company", slug, "error", failErr)
		}
		return false
	}
	if saveErr := store.SaveCompanyOpeningStatsOnly(saveCtx, slug, board); saveErr != nil {
		slog.ErrorContext(ctx, "save weekly company stats", "company", slug, "error", saveErr)
		return false
	}
	return true
}
