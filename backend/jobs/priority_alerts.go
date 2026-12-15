package jobs

import (
	"context"
	"log/slog"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5/pgtype"
)

const (
	priorityAlertsTick      = time.Minute
	priorityAlertsLookback  = 20 * time.Minute
	priorityAlertsTimeout   = 45 * time.Second
	priorityAlertsSearchCap = 50
	priorityAlertsJobCap    = 30
)

// NormalizePriorityAlertSources accepts only direct sources supported by the pilot.
func NormalizePriorityAlertSources(sources []string) []string {
	out := make([]string, 0, 3)
	seen := make(map[string]bool, 3)
	for _, source := range sources {
		source = strings.ToLower(strings.TrimSpace(source))
		switch source {
		case "ashby", "greenhouse", "lever":
			if !seen[source] {
				out = append(out, source)
				seen[source] = true
			}
		}
	}
	return out
}

func StartPriorityAlertsWorker(ctx context.Context, h *Handler, enabled func(context.Context) bool) {
	if h == nil || len(h.priorityAlertSources) == 0 {
		return
	}
	ticker := time.NewTicker(priorityAlertsTick)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			if enabled(ctx) {
				if err := h.dispatchPrioritySavedSearchAlerts(ctx, now.UTC()); err != nil {
					slog.WarnContext(ctx, "jobs: priority alerts dispatch failed", "error", err)
				}
			}
		}
	}
}

func (h *Handler) DispatchPrioritySavedSearchAlerts(ctx context.Context) error {
	return h.dispatchPrioritySavedSearchAlerts(ctx, time.Now().UTC())
}

func (h *Handler) dispatchPrioritySavedSearchAlerts(ctx context.Context, now time.Time) error {
	repo, ok := h.repo.(*Repository)
	profiles, hasProfiles := h.profiles.(interviewProfileLookup)
	if !ok || !hasProfiles || len(h.priorityAlertSources) == 0 {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, priorityAlertsTimeout)
	defer cancel()
	dueBefore := pgtype.Timestamptz{Time: now.Add(-priorityAlertsTick), Valid: true}
	searches, err := repo.db.Q.ListPrioritySavedSearchChecks(ctx, postgres.ListPrioritySavedSearchChecksParams{
		DueBefore: dueBefore,
		Lim:       priorityAlertsSearchCap,
	})
	if err != nil {
		return err
	}
	for _, search := range searches {
		if err := ctx.Err(); err != nil {
			return err
		}
		seed := SavedSearch{ID: search.ID, ProfileID: search.ProfileID}
		err := repo.WithSavedSearchDispatch(ctx, seed, func(store Store, searches savedSearchStore, current SavedSearch) error {
			tx := searches.(*savedSearchTxStore)
			claimed, err := tx.claimPrioritySavedSearchCheck(ctx, current.ID, now, dueBefore)
			if err != nil || !claimed || inQuietHours(current, now) {
				return err
			}
			owner, err := profiles.ProfileByID(ctx, current.ProfileID)
			if err != nil || !h.priorityAlertsAvailable(ctx, owner) {
				return err
			}
			worker := *h
			worker.repo = store
			return worker.dispatchOnePrioritySavedSearch(ctx, tx, current, now)
		})
		if err != nil {
			slog.WarnContext(ctx, "jobs: priority alert check failed", "search", search.ID, "error", err)
		}
	}
	return ctx.Err()
}

func (s *savedSearchTxStore) claimPrioritySavedSearchCheck(ctx context.Context, searchID string, now time.Time, dueBefore pgtype.Timestamptz) (bool, error) {
	id, err := database.ParseUUID(searchID)
	if err != nil {
		return false, err
	}
	count, err := s.queries.ClaimPrioritySavedSearchCheck(ctx, postgres.ClaimPrioritySavedSearchCheckParams{
		ID:        id,
		CheckedAt: pgtype.Timestamptz{Time: now, Valid: true},
		DueBefore: dueBefore,
	})
	return count > 0, err
}

func (h *Handler) dispatchOnePrioritySavedSearch(ctx context.Context, store *savedSearchTxStore, search SavedSearch, now time.Time) error {
	if search.PriorityAlertsEnabledAt == nil {
		return nil
	}
	budget := priorityAlertsJobCap
	if search.DailyCap > 0 {
		hits, err := store.CountSavedSearchHitsSince(ctx, search.ID, now.Add(-24*time.Hour))
		if err != nil {
			return err
		}
		budget = min(budget, search.DailyCap-hits)
		if budget <= 0 {
			return nil
		}
	}
	_, filter, err := normalizeSavedFilter(search.Filter)
	if err != nil {
		return err
	}
	start, startID := now.Add(-priorityAlertsLookback), ""
	if search.PriorityAlertsEnabledAt.After(start) {
		start = *search.PriorityAlertsEnabledAt
	}
	if !search.CursorAt.Before(start) {
		start, startID = search.CursorAt, search.CursorJobID
	}
	// Reuse already-calculated match scores. Standard dispatch owns unscored jobs.
	matchFloor := 0
	if search.ResumeID != "" {
		matchFloor = search.MatchFloor
	}
	jobs := h.savedSearchJobFilter(ctx, search.ProfileID, filter, search.ResumeID, matchFloor, budget)
	jobs.Sort, jobs.SeenAfter, jobs.SeenAfterID = "first_seen", &start, startID
	jobs.SkipAggregates, jobs.MutedBy, jobs.ViewerProfileID = true, search.ProfileID, search.ProfileID
	jobs.priorityAlertSearchID = search.ID
	jobs.priorityAlertSources = h.priorityAlertSources
	jobs.prioritySeenBefore = now
	page, err := h.repo.ListJobs(ctx, jobs)
	if err != nil {
		return err
	}
	alerted := 0
	for _, job := range page.Jobs {
		inserted, err := insertSavedSearchHit(ctx, func(ctx context.Context, params postgres.InsertSavedSearchHitParams) (int64, error) {
			return store.queries.InsertPrioritySavedSearchHit(ctx, postgres.InsertPrioritySavedSearchHitParams(params))
		}, search.ID, job.ID, job.MatchScore)
		if err != nil {
			return err
		}
		if inserted {
			alerted++
		}
	}
	if alerted > 0 {
		_, err = h.notifySavedSearchInApp(ctx, search, alerted, 0)
	}
	return err
}
