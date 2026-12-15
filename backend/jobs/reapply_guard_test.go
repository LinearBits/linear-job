package jobs

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestReapplyCooldownExpiresAtBoundary(t *testing.T) {
	now := time.Date(2026, 11, 19, 12, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		age  time.Duration
		days int
	}{
		{90 * 24 * time.Hour, 0},
		{90*24*time.Hour - time.Second, 1},
		{89 * 24 * time.Hour, 1},
		{88*24*time.Hour + 12*time.Hour, 2},
	} {
		got := detectReapplyConflict(reapplyTarget{JobID: testJobID}, []priorSubmittedRow{{
			ID: testAppID, JobID: testJobID, AppliedAt: now.Add(-tc.age),
		}}, 90, now)
		if tc.days == 0 {
			if got != nil {
				t.Fatalf("expired cooldown: %+v", got)
			}
		} else if got == nil || got.DaysRemaining != tc.days {
			t.Fatalf("age %v: got %+v, want %d days", tc.age, got, tc.days)
		}
	}
}

type failedReapplyHistoryStore struct{ Store }

func (failedReapplyHistoryStore) ListRecentSubmittedApplications(context.Context, string, time.Time) ([]priorSubmittedRow, error) {
	return nil, errors.New("history unavailable")
}
func TestReapplyHistoryFailureIsNotAConfirmedClearance(t *testing.T) {
	h := newTestHandler(failedReapplyHistoryStore{}, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	conflict, err := h.checkApplicationReapplyConflict(context.Background(), proProfile().ID, &Application{ID: testAppID}, 90)
	if err == nil || conflict != nil {
		t.Fatalf("history failure hidden: conflict=%v err=%v", conflict, err)
	}
}

func TestReapplyMatchesCanonicalURLDespiteTracking(t *testing.T) {
	now := time.Date(2026, 11, 19, 12, 0, 0, 0, time.UTC)
	got := detectReapplyConflict(reapplyTarget{CanonicalURL: "https://Boards.greenhouse.io/acme/jobs/123?utm_source=linkedin#apply"},
		[]priorSubmittedRow{{ID: testAppID, CanonicalURL: "https://boards.greenhouse.io/acme/jobs/123/", AppliedAt: now.Add(-24 * time.Hour)}}, 90, now)
	if got == nil || got.MatchKind != "canonical_url" {
		t.Fatalf("tracking-tagged repeat not caught: %+v", got)
	}
}
