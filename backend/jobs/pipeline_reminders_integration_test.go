package jobs

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestApplicationRemindersSurviveABusyTimeline(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	pool := db.Pool()
	profileID := uuid.NewString()
	if _, err := pool.Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), pool, profileID)
		_, _ = pool.Exec(context.Background(), `delete from identity.users where id = $1::uuid`, profileID)
	}()
	var appID string
	if err := pool.QueryRow(ctx, `
insert into jobs.jobtrace_applications (profile_id, status, job_title, job_company)
values ($1::uuid, 'applied', 'Staff Engineer', 'Acme') returning id::text`, profileID).Scan(&appID); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(db)
	due := time.Now().Add(72 * time.Hour)
	reminder, err := repo.InsertApplicationEvent(ctx, appID, profileID, "reminder", "applied", "applied", "Follow up with Dana", &due)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
insert into jobs.jobtrace_application_events (application_id, profile_id, kind, from_status, to_status, note, created_at)
select $1::uuid, $2::uuid, 'email', 'applied', 'applied', 'Recruiter message received: recruiter', now() + make_interval(secs => g)
from generate_series(1, 120) g`, appID, profileID); err != nil {
		t.Fatal(err)
	}

	timeline, err := repo.ListApplicationEvents(ctx, appID, profileID)
	if err != nil {
		t.Fatal(err)
	}
	for _, ev := range timeline {
		if ev.ID == reminder.ID {
			t.Fatal("fixture expected the reminder to fall outside the capped timeline")
		}
	}
	reminders, err := repo.ListApplicationReminders(ctx, appID, profileID)
	if err != nil {
		t.Fatal(err)
	}
	if len(reminders) != 1 || reminders[0].ID != reminder.ID || reminders[0].DueAt == nil || reminders[0].Note != "Follow up with Dana" {
		t.Fatalf("reminders = %+v, want the one reminder", reminders)
	}
	if other, err := repo.ListApplicationReminders(ctx, appID, uuid.NewString()); err != nil || len(other) != 0 {
		t.Fatalf("another profile listed %d reminders (%v)", len(other), err)
	}
}
