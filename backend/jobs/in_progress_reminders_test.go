package jobs

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/LinearBits/linear-job/notify"
)

type fakeInProgressReminderRepo struct {
	*extensionTestStore
	claimed  []inProgressReminderRow
	released [][]inProgressReminderRow
	enqueued []notify.Params
	notified []string
	failAll  bool
}

func (f *fakeInProgressReminderRepo) ClaimStaleInProgressApplications(_ context.Context, _ time.Time, _, _ time.Time, _, _ int) ([]inProgressReminderRow, error) {
	return f.claimed, nil
}

func (f *fakeInProgressReminderRepo) ReleaseInProgressReminderClaim(_ context.Context, _ []string, prev []inProgressReminderRow) error {
	f.released = append(f.released, prev)
	return nil
}

func (f *fakeInProgressReminderRepo) CreateNotification(_ context.Context, profileID, kind, title, _ string, _, _ *string) (Notification, error) {
	if f.failAll {
		return Notification{}, context.DeadlineExceeded
	}
	f.notified = append(f.notified, profileID+":"+kind+":"+title)
	return Notification{ID: 1}, nil
}

func (f *fakeInProgressReminderRepo) EnqueueNotificationEmail(_ context.Context, params notify.Params) (bool, error) {
	if f.failAll {
		return false, context.DeadlineExceeded
	}
	f.enqueued = append(f.enqueued, params)
	return true, nil
}

func TestInProgressReminderPassGroupsByProfileAndReleasesOnFailure(t *testing.T) {
	now := time.Date(2026, 12, 19, 15, 0, 0, 0, time.UTC)
	repo := &fakeInProgressReminderRepo{
		extensionTestStore: &extensionTestStore{},
		claimed: []inProgressReminderRow{
			{ApplicationID: "a1", ProfileID: "p1", JobTitle: "Backend Engineer", JobCompany: "Northwind", StartedAt: now.Add(-50 * time.Hour), UpdatedAt: now.Add(-30 * time.Hour)},
			{ApplicationID: "a2", ProfileID: "p1", JobTitle: "Platform Engineer", JobCompany: "Contoso", StartedAt: now.Add(-26 * time.Hour), UpdatedAt: now.Add(-25 * time.Hour)},
			{ApplicationID: "a3", ProfileID: "p2", JobTitle: "Staff SRE", JobCompany: "Fabrikam", StartedAt: now.Add(-30 * time.Hour), UpdatedAt: now.Add(-28 * time.Hour)},
		},
	}
	h := &Handler{repo: repo}
	h.runInProgressReminderPass(context.Background(), now)

	if len(repo.enqueued) != 2 {
		t.Fatalf("enqueued = %d, want 2 digests (one per profile)", len(repo.enqueued))
	}
	if repo.enqueued[0].Event != inProgressReminderEvent || repo.enqueued[0].DigestKey == "" {
		t.Fatalf("unexpected digest params: %+v", repo.enqueued[0])
	}
	if !strings.Contains(repo.enqueued[0].Body, "Backend Engineer at Northwind") || !strings.Contains(repo.enqueued[0].Body, "Platform Engineer at Contoso") {
		t.Fatalf("digest body missing roles: %s", repo.enqueued[0].Body)
	}
	if !strings.Contains(repo.enqueued[1].Subject, "Staff SRE") {
		t.Fatalf("single-item subject should name the role: %s", repo.enqueued[1].Subject)
	}
	if len(repo.notified) != 2 {
		t.Fatalf("notified = %d, want 2", len(repo.notified))
	}
	if len(repo.released) != 0 {
		t.Fatalf("released = %d, want 0", len(repo.released))
	}

	// Failure releases claims for retry on the next pass.
	repo.failAll = true
	h.runInProgressReminderPass(context.Background(), now)
	if len(repo.released) != 2 {
		t.Fatalf("released = %d, want 2 on total delivery failure", len(repo.released))
	}
}

func TestStageAdvancesIncludesInProgress(t *testing.T) {
	if !stageAdvances("saved", "in_progress") {
		t.Fatal("saved -> in_progress must advance")
	}
	if !stageAdvances("in_progress", "applied") {
		t.Fatal("in_progress -> applied must advance")
	}
	if stageAdvances("applied", "in_progress") {
		t.Fatal("applied -> in_progress must not regress")
	}
	if stageAdvances("in_progress", "saved") {
		t.Fatal("in_progress -> saved must not regress")
	}
	if stageAdvances("rejected", "in_progress") {
		t.Fatal("rejected -> in_progress must not reopen")
	}
}
