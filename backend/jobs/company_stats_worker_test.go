package jobs

import (
	"context"
	"slices"
	"testing"
	"time"

	"github.com/LinearBits/linear-job/internal/careersite"
)

func TestCompanyStatsWorker_SyncsStatsOnlyWithWeeklyPacing(t *testing.T) {
	store := newFakeOpeningsStore()
	boards := &fakeBoards{}
	h := NewHandler(store, nil, nil, nil, nil, nil)
	h.boards = boards

	// Mark all readable slugs fresh except three known ones:
	// - "1password" (succeeds)
	// - "1x" (fails with 404 in fakeBoards)
	// - "aalyria" (returns ErrBusy in fakeBoards)
	for _, slug := range careersite.ReadableSlugs() {
		if slug != "1password" && slug != "1x" && slug != "aalyria" {
			store.fresh[slug] = true
		}
	}

	updated := h.syncWeeklyCompanyStatsBatch(context.Background(), companyStatsBatchSize)
	if updated != 1 {
		t.Fatalf("updated = %d, want 1", updated)
	}
	if store.claimed != companyStatsWeeklyMaxAge {
		t.Fatalf("claimed maxAge = %v, want %v (weekly)", store.claimed, companyStatsWeeklyMaxAge)
	}
	if store.staleClaimLimit != companyStatsBatchSize {
		t.Fatalf("claim limit = %d, want %d", store.staleClaimLimit, companyStatsBatchSize)
	}
	// Must persist stats-only, NEVER full board openings.
	if !slices.Equal(store.statsOnlySaves, []string{"1password"}) {
		t.Fatalf("statsOnlySaves = %v, want [1password]", store.statsOnlySaves)
	}
	if len(store.fullBoardSaves) != 0 {
		t.Fatalf("fullBoardSaves = %v, want empty (weekly worker must not bloat company_openings)", store.fullBoardSaves)
	}
	if !slices.Equal(store.failed, []string{"1x"}) {
		t.Fatalf("failed = %v, want [1x]", store.failed)
	}
	if !slices.Equal(store.freed, []string{"aalyria"}) {
		t.Fatalf("freed = %v, want [aalyria]", store.freed)
	}
}

func TestCompanyStatsWorker_RespectsBatchLimit(t *testing.T) {
	store := newFakeOpeningsStore()
	boards := &fakeBoards{}
	h := NewHandler(store, nil, nil, nil, nil, nil)
	h.boards = boards

	updated := h.syncWeeklyCompanyStatsBatch(context.Background(), 2)
	if len(boards.reads) != 2 {
		t.Fatalf("reads = %d (%v), want 2", len(boards.reads), boards.reads)
	}
	if updated > 2 {
		t.Fatalf("updated = %d, want <= 2", updated)
	}
	if len(store.fullBoardSaves) != 0 {
		t.Fatalf("fullBoardSaves = %v, want empty", store.fullBoardSaves)
	}
}

func TestCompanyStatsWorker_WeeklyCadenceMath(t *testing.T) {
	// Verify pacing spreads the full readable directory over multiple days,
	// not in a burst.
	readableCount := len(careersite.ReadableSlugs())
	if readableCount < 1000 {
		t.Fatalf("expected >1000 readable companies, got %d", readableCount)
	}
	perDay := float64(24*time.Hour/companyStatsPollInterval) * float64(companyStatsBatchSize)
	daysToCover := float64(readableCount) / perDay
	if daysToCover < 3.0 || daysToCover > 7.5 {
		t.Fatalf("daysToCover = %.2f (readable=%d, perDay=%.0f); expected pacing spread over 3-7.5 days", daysToCover, readableCount, perDay)
	}
}
