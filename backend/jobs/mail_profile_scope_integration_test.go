package jobs

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestRecentInboundMailAndExportStayOnTheProfilesThreads(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	pool := db.Pool()
	profileID, otherID := uuid.NewString(), uuid.NewString()
	for _, id := range []string{profileID, otherID} {
		if _, err := pool.Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, id); err != nil {
			t.Fatal(err)
		}
	}
	defer func() {
		for _, id := range []string{profileID, otherID} {
			_ = jobdb.CleanProfileJobsData(context.Background(), pool, id)
			_, _ = pool.Exec(context.Background(), `delete from identity.users where id = $1::uuid`, id)
		}
	}()
	repo := NewRepository(db)
	for _, m := range []struct{ profile, subject, direction string }{
		{profileID, "Your verification code", "inbound"},
		{profileID, "Re: my note", "outbound"},
		{otherID, "Someone else's code", "inbound"},
	} {
		if _, _, err := repo.AppendEmailMessage(ctx, m.profile, nil, nil, "noreply@ats.test", m.subject, m.direction,
			uuid.NewString(), "noreply@ats.test", []string{"me@careers.test"}, "Code 123456", "", nil); err != nil {
			t.Fatal(err)
		}
	}
	old, _, err := repo.AppendEmailMessage(ctx, profileID, nil, nil, "old@ats.test", "Old code", "inbound",
		uuid.NewString(), "old@ats.test", []string{"me@careers.test"}, "Code 654321", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `update jobs.jobtrace_email_messages set received_at = now() - interval '2 hours' where thread_id = $1::uuid`, old.ID); err != nil {
		t.Fatal(err)
	}

	recent, err := repo.RecentInboundApplyMail(ctx, profileID, time.Now().Add(-10*time.Minute), 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(recent) != 1 || recent[0].Subject != "Your verification code" {
		t.Fatalf("recent inbound = %+v, want only this profile's new inbound mail", recent)
	}

	var subjects []string
	if err := repo.EachMailForExport(ctx, profileID, func(row MailExportRow) error {
		subjects = append(subjects, row.Subject)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if len(subjects) != 3 {
		t.Fatalf("export = %v, want this profile's three messages", subjects)
	}
	for _, s := range subjects {
		if s == "Someone else's code" {
			t.Fatalf("export leaked another profile's mail: %v", subjects)
		}
	}
}
