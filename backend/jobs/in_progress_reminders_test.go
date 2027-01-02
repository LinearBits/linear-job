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
	claimed        []inProgressReminderRow
	released       [][]inProgressReminderRow
	enqueued       []notify.Params
	notified       []string
	failAll        bool
	afterClaim     context.CancelFunc
	afterQueue     context.CancelFunc
	boundedRelease bool
}

func (f *fakeInProgressReminderRepo) ClaimStaleInProgressApplications(_ context.Context, _ time.Time, _, _ time.Time, _, _ int) ([]inProgressReminderRow, error) {
	if f.afterClaim != nil {
		f.afterClaim()
	}
	return f.claimed, nil
}

func (f *fakeInProgressReminderRepo) ReleaseInProgressReminderClaim(ctx context.Context, _ []string, prev []inProgressReminderRow) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	_, f.boundedRelease = ctx.Deadline()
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
	if f.afterQueue != nil {
		f.afterQueue()
	}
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

func TestInProgressReminderShutdown(t *testing.T) {
	for _, tc := range []struct {
		name      string
		delivered int
	}{{name: "after claim"}, {name: "after first delivery", delivered: 1}} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			repo := &fakeInProgressReminderRepo{
				extensionTestStore: &extensionTestStore{},
				claimed: []inProgressReminderRow{
					{ApplicationID: "a1", ProfileID: "p1"},
					{ApplicationID: "a2", ProfileID: "p2"},
				},
			}
			if tc.delivered == 0 {
				repo.afterClaim = cancel
			} else {
				repo.afterQueue = cancel
			}
			h := &Handler{repo: repo}
			h.runInProgressReminderPass(ctx, time.Now())
			if len(repo.notified) != tc.delivered || len(repo.enqueued) != tc.delivered {
				t.Fatal("started a delivery after cancellation")
			}
			if !repo.boundedRelease || len(repo.released) != 1 || len(repo.released[0]) != 2-tc.delivered ||
				repo.released[0][0].ApplicationID != repo.claimed[tc.delivered].ApplicationID {
				t.Fatalf("released claims %+v", repo.released)
			}
		})
	}
}

func TestInProgressReminderReleaseOnlyOwnClaimPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := t.Context()
	repo := NewRepository(db)
	var owner, id string
	if err := db.Pool().QueryRow(ctx, "insert into identity.users(id) values (gen_random_uuid()) returning id::text").Scan(&owner); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := db.Pool().Exec(context.Background(), "delete from jobs.jobtrace_applications where profile_id=$1", owner); err != nil {
			t.Error(err)
		}
		if _, err := db.Pool().Exec(context.Background(), "delete from identity.users where id=$1", owner); err != nil {
			t.Error(err)
		}
	})
	now := time.Now().UTC().Truncate(time.Microsecond)
	if err := db.Pool().QueryRow(ctx, `insert into jobs.jobtrace_applications
		(profile_id, status, job_title, job_company, in_progress_reminded_at, in_progress_reminder_count)
		values ($1, 'in_progress', 'Engineer', 'Example', $2, 1) returning id::text`, owner, now).Scan(&id); err != nil {
		t.Fatal(err)
	}
	for _, outdated := range []bool{true, false} {
		row := inProgressReminderRow{ApplicationID: id, ProfileID: owner, ClaimedAt: now}
		if outdated {
			row.ClaimedAt = now.Add(-time.Hour)
		}
		if err := repo.ReleaseInProgressReminderClaim(ctx, []string{id}, []inProgressReminderRow{row}); err != nil {
			t.Fatal(err)
		}
		var claimed bool
		if err := db.Pool().QueryRow(ctx, `select in_progress_reminder_count = 1 and in_progress_reminded_at is not null
			from jobs.jobtrace_applications where id = $1`, id).Scan(&claimed); err != nil || claimed != outdated {
			t.Fatalf("outdated %t, claimed %t, error %v", outdated, claimed, err)
		}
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
