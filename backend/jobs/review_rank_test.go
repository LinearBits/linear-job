package jobs

import (
	"sort"
	"testing"
	"time"
)

func cardWith(score int, ghost int, posted *time.Time) ReviewCard {
	return ReviewCard{
		Job:   JobSummary{GhostScore: ghost, PostedAt: posted},
		Match: MatchResult{Score: score},
	}
}

func rankAll(cards []ReviewCard, now time.Time) []ReviewCard {
	for i := range cards {
		cards[i].Rank = reviewRank(cards[i], now)
	}
	sort.SliceStable(cards, func(i, j int) bool { return cards[i].Rank.Score > cards[j].Rank.Score })
	return cards
}

// Score stays dominant: a strong-but-old match outranks a weak-but-fresh one.
func TestReviewRankScoreDominates(t *testing.T) {
	now := time.Date(2026, 7, 24, 12, 0, 0, 0, time.UTC)
	twoWeeks := now.Add(-14 * 24 * time.Hour)
	today := now

	strongOld := cardWith(90, 0, &twoWeeks)
	weakFresh := cardWith(60, 0, &today)

	out := rankAll([]ReviewCard{weakFresh, strongOld}, now)
	if out[0].Match.Score != 90 {
		t.Errorf("fresh weak match outranked strong old match: order = %d,%d", out[0].Match.Score, out[1].Match.Score)
	}
}

// Within a fit band, freshness breaks the tie by posting date.
func TestReviewRankFreshnessBreaksTies(t *testing.T) {
	now := time.Date(2026, 7, 24, 12, 0, 0, 0, time.UTC)
	older := now.Add(-5 * 24 * time.Hour)
	newer := now.Add(-1 * time.Hour)

	olderCard := cardWith(80, 0, &older)
	newerCard := cardWith(80, 0, &newer)

	out := rankAll([]ReviewCard{olderCard, newerCard}, now)
	if !out[0].Job.PostedAt.Equal(newer) {
		t.Errorf("newer posting did not win the tie: winner posted %v", out[0].Job.PostedAt)
	}
}

// A high ghost score demotes a posting below an equal-fit fresh one.
func TestReviewRankGhostDemotes(t *testing.T) {
	now := time.Date(2026, 7, 24, 12, 0, 0, 0, time.UTC)
	today := now

	ghosted := cardWith(80, 100, &today)
	clean := cardWith(80, 0, &today)

	out := rankAll([]ReviewCard{ghosted, clean}, now)
	if out[0].Job.GhostScore != 0 {
		t.Errorf("ghosted posting was not demoted below the equal-fit clean one")
	}
}

// A nil PostedAt gets a neutral boost, never the maximum — an unknown posting
// date cannot masquerade as brand new and beat a genuinely fresh posting.
func TestReviewRankNilPostedNeverWinsOnFreshness(t *testing.T) {
	now := time.Date(2026, 7, 24, 12, 0, 0, 0, time.UTC)
	fresh := now.Add(-1 * time.Hour)

	unknown := cardWith(80, 0, nil)
	freshCard := cardWith(80, 0, &fresh)

	if freshnessBoost(nil, now) >= freshnessBoost(&fresh, now) {
		t.Errorf("nil posting date got >= freshness of a genuinely fresh posting")
	}
	out := rankAll([]ReviewCard{unknown, freshCard}, now)
	if out[0].Job.PostedAt == nil {
		t.Errorf("unknown posting date won on freshness over a fresh posting")
	}
}

func TestFreshnessBoostDecay(t *testing.T) {
	now := time.Date(2026, 7, 24, 12, 0, 0, 0, time.UTC)
	if b := freshnessBoost(&now, now); b != freshnessMaxBoost {
		t.Errorf("just-posted boost = %v, want %v", b, freshnessMaxBoost)
	}
	old := now.Add(-14 * 24 * time.Hour)
	if b := freshnessBoost(&old, now); b != 0 {
		t.Errorf("14-day-old boost = %v, want 0", b)
	}
	if b := freshnessBoost(nil, now); b != freshnessNeutral {
		t.Errorf("nil boost = %v, want neutral %v", b, freshnessNeutral)
	}
}
