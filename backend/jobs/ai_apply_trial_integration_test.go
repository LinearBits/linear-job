//go:build integration

package jobs

import (
	"context"
	"errors"
	"testing"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
)

func TestAIApplyTrialCapacity(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	repo := NewRepository(db)
	ctx := t.Context()
	profileID := uuid.NewString()
	t.Cleanup(func() {
		if err := database.CleanProfileJobsData(context.Background(), db.Pool(), profileID); err != nil {
			t.Error(err)
		}
	})
	if _, err := repo.GetCreditBalance(ctx, profileID, 5); err != nil {
		t.Fatal(err)
	}
	var inputs []AIApplyRunInput
	for range 6 {
		in := AIApplyRunInput{ProfileID: profileID, Channel: "browser", Status: aiRunQueued, FreeTrial: true}
		if err := db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_applications(profile_id,status,job_title,job_company)
values ($1,'saved','Engineer','Company') returning id::text`, profileID).Scan(&in.ApplicationID); err != nil {
			t.Fatal(err)
		}
		inputs = append(inputs, in)
	}
	capacity := func(balance, reserved int) {
		t.Helper()
		trial, err := repo.readAIApplyTrial(ctx, profileID, pgtype.UUID{})
		if err != nil || trial.Balance != balance || trial.Reserved != reserved || trial.AvailableBalance != balance-reserved {
			t.Fatalf("trial = %+v, err = %v, expected balance %d reserved %d", trial, err, balance, reserved)
		}
	}
	results := make(chan error, len(inputs))
	for _, in := range inputs {
		go func() {
			_, _, err := repo.ReserveAIApplyRun(ctx, in, 5, 0)
			results <- err
		}()
	}
	limited := 0
	for range inputs {
		err := <-results
		if errors.Is(err, errAIApplyQueueCapacity) {
			limited++
		} else if err != nil {
			t.Fatal(err)
		}
	}
	if limited != 1 {
		t.Fatalf("limited %d of 6 runs, want 1", limited)
	}
	capacity(5, 5)
	for i := range 5 {
		run, err := repo.ClaimAIApplyRun(ctx, profileID, "runner", time.Minute, 5)
		if err != nil || run == nil {
			t.Fatalf("claim %d: run %v, err %v", i, run, err)
		}
		submitted, claimed, err := repo.SubmitRunnerAIApplyRun(ctx, profileID, run.ID, "runner", "receipt")
		if err != nil || !claimed || !submitted.CreditCharged {
			t.Fatalf("submit %d: run %v, claimed %v, err %v", i, submitted, claimed, err)
		}
		if _, claimed, err := repo.SubmitRunnerAIApplyRun(ctx, profileID, run.ID, "runner", "receipt"); err != nil || claimed {
			t.Fatalf("duplicate submit: claimed %v, err %v", claimed, err)
		}
		capacity(4-i, 4-i)
	}
	snapshot, err := repo.readCreditSnapshot(ctx, profileID, pgtype.UUID{}, 5)
	if err != nil || snapshot.available() != 5 {
		t.Fatalf("email balance = %d, err = %v", snapshot.available(), err)
	}
	if _, err := repo.GrantMonthlyCredits(ctx, profileID, 200, "calendar:2027-01"); err != nil {
		t.Fatal(err)
	}
	capacity(0, 0)
}
