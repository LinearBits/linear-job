package jobs

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

type lostTitlesStore struct {
	Store
	roleStore
	aiApplyLearningStore
	taught int
}

func (*lostTitlesStore) GetApplyPreferences(context.Context, string) (ApplyPreferences, error) {
	return ApplyPreferences{}, nil
}
func (*lostTitlesStore) ListSearchRoles(context.Context, string) ([]SearchRole, error) {
	return nil, errors.New("roles unavailable")
}
func (s *lostTitlesStore) ReplaceRejectionHits(context.Context, string, string, []rejectionHit) error {
	s.taught++
	return nil
}

// Without every role's titles a decline could teach against one of them.
func TestDeclineTeachesNothingWhenRoleTitlesAreLost(t *testing.T) {
	var logs bytes.Buffer
	prior := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	t.Cleanup(func() { slog.SetDefault(prior) })
	store := &lostTitlesStore{}
	h := &Handler{repo: store}
	h.learnFromDecline(context.Background(), &profile.Profile{ID: "p1"}, JobMatchData{ID: "j1", Title: "Data Engineer"}, "not a fit", "")
	if store.taught != 0 {
		t.Fatal("the decline was learned from without the candidate's role titles")
	}
	if !strings.Contains(logs.String(), "roles unavailable") {
		t.Fatalf("the failed lookup was not reported: %q", logs.String())
	}
}
