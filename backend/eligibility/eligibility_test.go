package eligibility

import (
	"testing"
	"time"
)

func TestApplicationAgeBoundaries(t *testing.T) {
	now := time.Date(2026, 11, 19, 12, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		age      time.Duration
		category string
		allowed  bool
	}{
		{30*24*time.Hour - time.Nanosecond, "current", true},
		{30 * 24 * time.Hour, "old", false},
		{60*24*time.Hour - time.Nanosecond, "old", false},
		{60 * 24 * time.Hour, "very_old", false},
	} {
		posted := now.Add(-tc.age)
		got := Evaluate("active", &posted, now, now)
		if got.Category != tc.category || got.CanApply != tc.allowed {
			t.Errorf("age %v: %+v", tc.age, got)
		}
	}
}

func TestAgeEvidenceAndClosure(t *testing.T) {
	now := time.Now().UTC()
	old := now.Add(-45 * 24 * time.Hour)
	future := now.Add(24 * time.Hour)
	for _, tc := range []struct {
		name, status string
		posted       *time.Time
		seen         time.Time
		category     string
		allowed      bool
	}{
		{"closed fresh job", "gone", &now, now, "closed", false},
		{"unverifiable source", "unverified", &now, now, "unverified", false},
		{"unknown publication", "active", nil, now, "unknown", true},
		{"old crawl without publication", "active", nil, old, "old", false},
		{"refresh cannot reset age", "active", &now, old, "old", false},
		{"new crawl cannot reset publication", "active", &old, now, "old", false},
		{"future date is not fresh", "active", &future, now, "unknown", true},
		{"no dates", "active", nil, time.Time{}, "unknown", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := Evaluate(tc.status, tc.posted, tc.seen, now)
			if got.Category != tc.category || got.CanApply != tc.allowed {
				t.Fatalf("%+v", got)
			}
		})
	}
}

func TestEvaluateWithLastSeenEvergreenGrace(t *testing.T) {
	now := time.Date(2026, 11, 19, 12, 0, 0, 0, time.UTC)
	seen45d := now.Add(-45 * 24 * time.Hour)
	seen95d := now.Add(-95 * 24 * time.Hour)
	recent := now.Add(-12 * time.Hour)
	staleLastSeen := now.Add(-72 * time.Hour)

	if got := EvaluateWithLastSeen("active", &seen45d, seen45d, recent, now); !got.CanApply || got.Category != "evergreen" {
		t.Fatalf("expected live-confirmed evergreen, got %+v", got)
	}
	if got := EvaluateWithLastSeen("active", &seen45d, seen45d, staleLastSeen, now); got.CanApply || got.Category != "old" {
		t.Fatalf("stale lastSeenAt must remain old, got %+v", got)
	}
	if got := EvaluateWithLastSeen("active", &seen95d, seen95d, recent, now); got.CanApply || got.Category != "very_old" {
		t.Fatalf("90+ days must remain very_old even if re-seen, got %+v", got)
	}
	if got := EvaluateWithLastSeen("active", &seen45d, now, recent, now); got.CanApply || got.Category != "old" {
		t.Fatalf("single-day crawl of old posting must stay old, got %+v", got)
	}
}
