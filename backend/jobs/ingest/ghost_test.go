package ingest

import (
	"testing"
	"time"
)

// daysAgo returns a timestamp n*24h before now, so calcGhostScore's
// time.Since()/24 rounding lands on exactly n whole days.
func daysAgo(n int) time.Time {
	return time.Now().Add(-time.Duration(n) * 24 * time.Hour)
}

func TestCalcGhostScore(t *testing.T) {
	tests := []struct {
		name       string
		firstDays  int // days since first_seen
		changeDays int // days since last content change
		want       int
	}{
		// --- day buckets, evergreen bonus deliberately not triggered ---
		{name: "changed today is fresh", firstDays: 0, changeDays: 0, want: 0},
		{name: "14d unchanged is still fresh (boundary)", firstDays: 14, changeDays: 14, want: 0},
		{name: "15d unchanged enters 20 (boundary)", firstDays: 15, changeDays: 15, want: 20},
		{name: "30d unchanged top of 20 bucket (boundary)", firstDays: 30, changeDays: 30, want: 20},
		{name: "31d unchanged enters 40 (boundary)", firstDays: 31, changeDays: 31, want: 40},
		{name: "60d unchanged top of 40 bucket (boundary)", firstDays: 60, changeDays: 60, want: 40},
		{name: "61d unchanged enters 60 (boundary)", firstDays: 61, changeDays: 61, want: 60},
		{name: "90d unchanged top of 60 bucket (boundary)", firstDays: 90, changeDays: 90, want: 60},

		// >90 unchanged reaches the 80 bucket. Keeping days-since-first at the
		// 90 boundary (not >90) isolates the switch arm from the evergreen
		// bonus; physically first_seen can't post-date last_changed, but the
		// function treats the two inputs independently.
		{name: "91d unchanged, 90d old isolates 80 bucket", firstDays: 90, changeDays: 91, want: 80},

		// --- evergreen bonus: first_seen >90d AND unchanged >60d adds +20 ---
		{name: "old posting 61d unchanged gets +20", firstDays: 91, changeDays: 61, want: 80},
		{name: "bonus needs change>60: 60d unchanged, no bonus", firstDays: 91, changeDays: 60, want: 40},
		{name: "bonus needs first>90: 90d old, no bonus", firstDays: 90, changeDays: 61, want: 60},

		// --- 0..100 cap: max bucket (80) + bonus (20) never exceeds 100 ---
		{name: "91d unchanged and 91d old caps at 100", firstDays: 91, changeDays: 91, want: 100},
		{name: "very old and very stale caps at 100", firstDays: 400, changeDays: 200, want: 100},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := calcGhostScore(daysAgo(tc.firstDays), daysAgo(tc.changeDays), time.Time{})
			if got != tc.want {
				t.Errorf("calcGhostScore(first=%dd, change=%dd) = %d, want %d",
					tc.firstDays, tc.changeDays, got, tc.want)
			}
			if got < 0 || got > 100 {
				t.Errorf("score %d out of 0..100 range", got)
			}
		})
	}
}

func TestCalcGhostScoreCountsTheEmployersPostedDate(t *testing.T) {
	// Found yesterday, unchanged since, but posted 100 days ago: stale, not fresh.
	found := daysAgo(1)
	if got := calcGhostScore(found, found, daysAgo(100)); got != 100 {
		t.Errorf("posted 100d ago, found yesterday = %d, want 100", got)
	}
	// Found yesterday, posted 20 days ago: aging.
	if got := calcGhostScore(found, found, daysAgo(20)); got != 20 {
		t.Errorf("posted 20d ago, found yesterday = %d, want 20", got)
	}
	// A change seen after it was found is real evidence; the posted date
	// no longer stands in for it.
	if got := calcGhostScore(daysAgo(40), daysAgo(2), daysAgo(100)); got != 0 {
		t.Errorf("changed 2d ago = %d, want 0", got)
	}
	// A posted date after first seen (a feed's re-stamp) is ignored.
	if got := calcGhostScore(daysAgo(30), daysAgo(30), daysAgo(1)); got != 20 {
		t.Errorf("re-stamped posted date = %d, want 20", got)
	}
}

func TestStoredRemoteFollowsWorkMode(t *testing.T) {
	cases := []struct {
		mode   string
		source bool
		want   bool
	}{
		{"remote", false, true},
		{"hybrid", true, false},
		{"on_site", true, false},
		{"", true, true},
		{"", false, false},
	}
	for _, tc := range cases {
		if got := storedRemote(tc.mode, tc.source); got != tc.want {
			t.Errorf("storedRemote(%q, %v) = %v, want %v", tc.mode, tc.source, got, tc.want)
		}
	}
}
