package jobs

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestApplyCreditCapacity(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	repo := NewRepository(db)
	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()
	setup := func(t *testing.T) ([]AIApplyRunInput, EmailApplyPrepare) {
		t.Helper()
		profileID := uuid.NewString()
		if _, err := db.Pool().Exec(ctx, "insert into identity.users(id) values($1)", profileID); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			bg := context.Background()
			if err := database.CleanProfileJobsData(bg, db.Pool(), profileID); err != nil {
				t.Error(err)
			}
			if _, err := db.Pool().Exec(bg, "delete from identity.users where id=$1", profileID); err != nil {
				t.Error(err)
			}
		})
		runs := make([]AIApplyRunInput, 3)
		for i := range runs {
			var id string
			if err := db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_applications(profile_id,status,job_title,job_company)
values ($1,'saved','Engineer','Company') returning id::text`, profileID).Scan(&id); err != nil {
				t.Fatal(err)
			}
			runs[i] = AIApplyRunInput{ProfileID: profileID, ApplicationID: id, Channel: "browser", Status: aiRunQueued}
		}
		runs[2].Channel = "email"
		return runs, EmailApplyPrepare{
			ProfileID: profileID, ApplicationID: runs[2].ApplicationID,
			FromAddress: "from@example.test", ToAddress: "to@example.test", Subject: "Application", BodyText: "Hello",
		}
	}
	t.Run("retry reservation and delivery contend for one credit", func(t *testing.T) {
		runs, email := setup(t)
		if _, err := repo.GetCreditBalance(ctx, email.ProfileID, 1); err != nil {
			t.Fatal(err)
		}
		runs[0].Status = aiRunFailed
		failed, _, err := repo.CreateAIApplyRun(ctx, runs[0])
		if err != nil {
			t.Fatal(err)
		}
		start := make(chan struct{})
		results := make(chan error, 3)
		go func() {
			<-start
			_, err := repo.RequeueAIApplyRun(ctx, email.ProfileID, failed.ID, false)
			results <- err
		}()
		go func() {
			<-start
			_, _, err := repo.ReserveAIApplyRun(ctx, runs[1], 1, 0)
			results <- err
		}()
		go func() {
			<-start
			prepared, err := repo.PrepareEmailApply(ctx, email)
			if err == nil && prepared.Disposition == EmailApplyOutOfCredits {
				err = errAIApplyQueueCapacity
			}
			results <- err
		}()
		close(start)
		wins := 0
		for range 3 {
			if err := <-results; err == nil {
				wins++
			} else if !errors.Is(err, errAIApplyQueueCapacity) {
				t.Error(err)
			}
		}
		var balance, holds, debits int
		if err := db.Pool().QueryRow(ctx, `
select balance,
  (select count(*) from jobs.jobtrace_ai_apply_runs where profile_id=$1 and status='queued'),
  (select count(*) from jobs.jobtrace_credit_ledger where profile_id=$1 and delta=-1)
from jobs.jobtrace_apply_credits where profile_id=$1`, email.ProfileID).Scan(&balance, &holds, &debits); err != nil {
			t.Fatal(err)
		}
		if wins != 1 || holds+debits != 1 || balance != holds {
			t.Fatalf("wins=%d balance=%d holds=%d debits=%d", wins, balance, holds, debits)
		}
	})
	t.Run("only the matching email may convert its hold", func(t *testing.T) {
		runs, email := setup(t)
		if _, created, err := repo.ReserveAIApplyRun(ctx, runs[2], 1, 1); err != nil || !created {
			t.Fatalf("reserve email created=%t err=%v", created, err)
		}
		if _, _, err := repo.ReserveAIApplyRun(ctx, runs[1], 1, 1); !errors.Is(err, errAIApplyQueueFull) {
			t.Fatalf("expected queue limit before credit limit, got %v", err)
		}
		other := email
		other.ApplicationID = runs[0].ApplicationID
		if got, err := repo.PrepareEmailApply(ctx, other); err != nil || got.Disposition != EmailApplyOutOfCredits || got.Balance != 1 {
			t.Fatalf("other email disposition=%v balance=%d err=%v", got.Disposition, got.Balance, err)
		}
		if got, err := repo.PrepareEmailApply(ctx, email); err != nil || got.Disposition != EmailApplyReady || got.Balance != 0 {
			t.Fatalf("matching email disposition=%v balance=%d err=%v", got.Disposition, got.Balance, err)
		}
		assertEmailApplyDatabaseState(t, ctx, db, email.ProfileID, email.ApplicationID, "applied", 0, 2, 1)
	})
}
