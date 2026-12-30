package jobs

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

// Accepting an offer and withdrawing the other open applications is one
// locked transaction that reports the stage each application left; a
// withdrawn or rejected application cannot accept.
func TestAcceptOfferIsOneTransactionThatNamesEachStageLeft(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	owner := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, owner); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), owner)
		_, _ = db.Pool().Exec(context.Background(), `delete from identity.users where id = $1::uuid`, owner)
	})
	ids := map[string]string{}
	for _, status := range []string{"offer", "applied", "interviewing", "rejected"} {
		id := uuid.NewString()
		ids[status] = id
		if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_applications (id, profile_id, status, job_title) values ($1::uuid, $2::uuid, $3, 'Offer test')`, id, owner, status); err != nil {
			t.Fatal(err)
		}
	}
	repo := NewRepository(db)
	if _, err := repo.AcceptOffer(ctx, owner, ids["rejected"], time.Now(), nil, false); !errors.Is(err, errOfferNotAcceptable) {
		t.Fatalf("rejected accept error = %v", err)
	}
	if _, err := repo.AcceptOffer(ctx, owner, uuid.NewString(), time.Now(), nil, false); !errors.Is(err, errOfferMissing) {
		t.Fatalf("missing accept error = %v", err)
	}
	due := time.Now().Add(24 * time.Hour)
	for _, stage := range []string{"offer", "applied"} {
		id := ids[stage]
		if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_applications set next_follow_up_at=$2, next_action='Follow up' where id=$1::uuid`, id, due); err != nil {
			t.Fatal(err)
		}
		if _, err := repo.InsertApplicationEvent(ctx, id, owner, "reminder", stage, stage, "Follow up", &due); err != nil {
			t.Fatal(err)
		}
	}
	got, err := repo.AcceptOffer(ctx, owner, ids["offer"], time.Now(), nil, true)
	if err != nil {
		t.Fatal(err)
	}
	if got.PreviousStatus != "offer" || len(got.Withdrawn["applied"]) != 1 || len(got.Withdrawn["interviewing"]) != 1 || len(got.withdrawnIDs()) != 2 {
		t.Fatalf("acceptance = %+v", got)
	}
	if _, err := repo.AcceptOffer(ctx, owner, ids["offer"], time.Now(), nil, false); !errors.Is(err, errOfferNotAcceptable) {
		t.Fatalf("duplicate acceptance error = %v", err)
	}
	for _, stage := range []string{"offer", "applied"} {
		id := ids[stage]
		app, err := repo.GetApplication(ctx, id, owner)
		if err != nil || app.NextFollowUpAt != nil || app.NextAction != "" {
			t.Fatalf("closed application retained a follow-up: %+v, %v", app, err)
		}
		reminders, err := repo.ListApplicationReminders(ctx, id, owner)
		if err != nil || len(reminders) != 1 || reminders[0].CompletedAt == nil {
			t.Fatalf("pending reminder after closure: %+v, %v", reminders, err)
		}
	}
	var statuses []string
	if err := db.Pool().QueryRow(ctx, `select array_agg(status order by status) from jobs.jobtrace_applications where profile_id=$1::uuid`, owner).Scan(&statuses); err != nil {
		t.Fatal(err)
	}
	if want := []string{"accepted", "rejected", "withdrawn", "withdrawn"}; len(statuses) != 4 || statuses[0] != want[0] || statuses[1] != want[1] || statuses[2] != want[2] || statuses[3] != want[3] {
		t.Fatalf("statuses = %v, want %v", statuses, want)
	}
}

func TestPlausiblePastDate(t *testing.T) {
	now := time.Now()
	for _, tc := range []struct {
		at   time.Time
		want bool
	}{
		{now.Add(-48 * time.Hour), true},
		{now.Add(12 * time.Hour), true},
		{now.Add(72 * time.Hour), false},
		{time.Date(1999, 12, 31, 0, 0, 0, 0, time.UTC), false},
	} {
		if got := plausiblePastDate(tc.at); got != tc.want {
			t.Errorf("plausiblePastDate(%s) = %v, want %v", tc.at, got, tc.want)
		}
	}
}
