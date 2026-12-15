package jobs

import (
	"context"
	"testing"
	"time"
)

type historyFixtureStore struct {
	Store
	rows         []priorSubmittedRow
	profile, run string
	since        time.Time
}

func (s *historyFixtureStore) ListRecentSubmittedApplications(_ context.Context, profile string, since time.Time) ([]priorSubmittedRow, error) {
	s.profile, s.since = profile, since
	return s.rows, nil
}

func (s *historyFixtureStore) ListAIApplyClaimPriors(ctx context.Context, profile, run string, since time.Time) ([]priorSubmittedRow, error) {
	s.run = run
	return s.ListRecentSubmittedApplications(ctx, profile, since)
}

func TestReapplyHistoryRefreshesOnClaim(t *testing.T) {
	now := time.Date(2026, 1, 16, 12, 0, 0, 0, time.UTC)
	start := now.Add(-48 * time.Hour)
	target := reapplyTarget{JobID: "job"}
	s := &historyFixtureStore{rows: []priorSubmittedRow{{JobID: "job", AppliedAt: start}}}
	h := &Handler{repo: s}
	preview, err := h.submittedHistory(t.Context(), "candidate", 2, now)
	if err != nil || s.profile != "candidate" || !s.since.Equal(start) || preview.match(target) != nil {
		t.Fatalf("preview at cutoff %+v err=%v", preview, err)
	}
	s.rows = []priorSubmittedRow{{JobID: "job", AppliedAt: start.Add(time.Second), Status: "applied"}}
	claim, err := h.claimHistory(t.Context(), "candidate", "run", 2, now)
	if err != nil || s.run != "run" || claim.match(target) == nil || preview.match(target) != nil {
		t.Fatalf("claim did not read the later submission independently: %+v err=%v", claim, err)
	}
	s.rows = append(s.rows, priorSubmittedRow{JobID: "job", AppliedAt: now, Status: aiApplyClaimPriorInProgress})
	claim, err = h.claimHistory(t.Context(), "candidate", "busy", 0, now)
	if err != nil || !s.since.Equal(now.Add(-24*time.Hour)) || len(claim.priors) != 1 || claim.priors[0].Status != aiApplyClaimPriorInProgress || s.rows[0].Status != "applied" {
		t.Fatalf("in-flight guard %+v err=%v", claim, err)
	}
	missing, err := (&Handler{}).submittedHistory(t.Context(), "candidate", 30, now)
	if err != nil || missing.match(target) != nil {
		t.Fatal("a missing optional history store should have no matches")
	}
}
