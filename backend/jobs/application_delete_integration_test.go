package jobs

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestDeleteApplicationPreservesUnfinishedDelivery(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)
	owner, other := uuid.NewString(), uuid.NewString()
	exec := func(t *testing.T, sql string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(t, `insert into identity.users(id) values ($1),($2)`, owner, other)
	defer func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, db.Pool(), owner, other)
		_, _ = db.Pool().Exec(bg, `delete from identity.users where id in ($1,$2)`, owner, other)
	}()
	for _, tc := range []struct {
		kind, state string
		blocked     bool
	}{
		{"browser", "queued", true}, {"browser", "running", true}, {"browser", "needs_user", true},
		{"browser", "canceled", false}, {"browser", "submitted", false},
		{"email", "pending", true}, {"email", "sending", true}, {"email", "sent", true}, {"email", "needs_review", true}, {"email", "completed", false},
	} {
		t.Run(tc.kind+"/"+tc.state, func(t *testing.T) {
			id := uuid.NewString()
			exec(t, `insert into jobs.jobtrace_applications(id,profile_id,status) values ($1,$2,'applied')`, id, owner)
			if tc.kind == "browser" {
				exec(t, `insert into jobs.jobtrace_ai_apply_runs(profile_id,application_id,status) values ($1,$2,$3)`, owner, id, tc.state)
			} else {
				exec(t, `insert into jobs.jobtrace_email_apply_operations(application_id,profile_id,state,idempotency_key,from_address,to_address,subject,completed_at) values ($1::uuid,$2::uuid,$3,$1::text,'from@example.test','to@example.test','Test',case when $3='completed' then now() end)`, id, owner, tc.state)
			}
			if deleted, err := repo.DeleteApplication(ctx, id, other); err != nil || deleted {
				t.Fatalf("other owner delete=%v err=%v", deleted, err)
			}
			deleted, err := repo.DeleteApplication(ctx, id, owner)
			if tc.blocked {
				if deleted || !errors.Is(err, errApplicationDeliveryActive) {
					t.Fatalf("delete=%v err=%v", deleted, err)
				}
			} else if !deleted || err != nil {
				t.Fatalf("delete=%v err=%v", deleted, err)
			}
			app, err := repo.GetApplication(ctx, id, owner)
			if err != nil || (app != nil) != tc.blocked {
				t.Fatalf("application=%+v err=%v", app, err)
			}
		})
	}
	t.Run("delivery being updated", func(t *testing.T) {
		id := uuid.NewString()
		exec(t, `insert into jobs.jobtrace_applications(id,profile_id,status) values ($1,$2,'saved')`, id, owner)
		exec(t, `insert into jobs.jobtrace_ai_apply_runs(profile_id,application_id,status) values ($1,$2,'failed')`, owner, id)
		tx, err := db.Pool().Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer database.RollbackTx(ctx, tx)
		if _, err := tx.Exec(ctx, `select id from jobs.jobtrace_ai_apply_runs where application_id=$1 for update`, id); err != nil {
			t.Fatal(err)
		}
		if deleted, err := repo.DeleteApplication(ctx, id, owner); deleted || !errors.Is(err, errApplicationDeliveryActive) {
			t.Fatalf("concurrent delete=%v err=%v", deleted, err)
		}
		if err := tx.Rollback(ctx); err != nil {
			t.Fatal(err)
		}
		if deleted, err := repo.DeleteApplication(ctx, id, owner); !deleted || err != nil {
			t.Fatalf("settled delete=%v err=%v", deleted, err)
		}
	})
}
