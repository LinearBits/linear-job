package jobs

import "time"

const (
	freshnessMaxBoost = 15.0 // a just-posted role's freshness bonus
	freshnessNeutral  = 5.0  // boost for an unknown posting date (never the max)
	freshnessDecayWin = 14 * 24 * time.Hour
	ghostPenaltyMax   = 20.0 // max demotion for a fully-stale posting
)

// reviewRank blends fit, freshness and staleness risk into one comparable score.
// Score stays dominant — a fresh bad match must never outrank a strong one —
// while freshness breaks ties inside a band and ghost risk demotes postings that
// look abandoned.
func reviewRank(c ReviewCard, now time.Time) ReviewRank {
	fit := c.Match.Score // 0..100
	fresh := freshnessBoost(c.Job.PostedAt, now)
	ghost := ghostPenalty(c.Job.GhostScore)
	return ReviewRank{
		Score:        float64(fit) + fresh - ghost,
		Fit:          fit,
		Freshness:    fresh,
		GhostPenalty: ghost,
	}
}

// freshnessBoost is 0..15, decaying linearly to zero at 14 days. A nil PostedAt
// gets a neutral boost, NOT the maximum — PostedAt must never fall back to
// FirstSeenAt (crawl time), so an unknown posting date cannot masquerade as a
// brand-new one.
func freshnessBoost(postedAt *time.Time, now time.Time) float64 {
	if postedAt == nil || postedAt.IsZero() {
		return freshnessNeutral
	}
	age := now.Sub(*postedAt)
	if age <= 0 {
		return freshnessMaxBoost
	}
	if age >= freshnessDecayWin {
		return 0
	}
	remaining := 1 - age.Seconds()/freshnessDecayWin.Seconds()
	return freshnessMaxBoost * remaining
}

// ghostPenalty maps a 0..100 stored ghost score to a 0..20 demotion, reusing the
// board's one source of truth rather than re-deriving staleness.
func ghostPenalty(ghostScore int) float64 {
	if ghostScore <= 0 {
		return 0
	}
	if ghostScore >= 100 {
		return ghostPenaltyMax
	}
	return ghostPenaltyMax * float64(ghostScore) / 100.0
}
