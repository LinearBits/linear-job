//go:build integration

package jobs

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestAIApplyTrialCapacity(t *testing.T) {
	testBrowserSubmissionAllowance(t, "free", 5)
}

func TestAIApplyProMonthlyCapacity(t *testing.T) {
	testBrowserSubmissionAllowance(t, "pro", 200)
}

func testBrowserSubmissionAllowance(t *testing.T, plan string, limit int) {
	t.Helper()
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	repo := NewRepository(db)
	ctx := t.Context()
	profileID := uuid.NewString()
	p := &jobcontract.Profile{ID: profileID, PlanID: plan, SubscriptionStatus: "active"}
	h := newTestHandler(repo, fakeAuth{p: p}, nil, nil, nil, nil)
	trial := h.usesAIApplyTrial(ctx, p)
	if monthly := h.monthlyApplyCredits(ctx, p); monthly != limit || trial != (plan == "free") {
		t.Fatalf("%s: monthly credits %d, trial %t", plan, monthly, trial)
	}
	t.Cleanup(func() {
		if err := database.CleanProfileJobsData(context.Background(), db.Pool(), profileID); err != nil {
			t.Error(err)
		}
	})
	if granted, err := repo.GrantMonthlyCredits(ctx, profileID, limit, "calendar:2027-01"); err != nil || !granted {
		t.Fatalf("first grant: granted %t, err %v", granted, err)
	}
	var inputs []AIApplyRunInput
	for range limit + 1 {
		in := AIApplyRunInput{ProfileID: profileID, Channel: "browser", Status: aiRunQueued, FreeTrial: trial}
		if err := db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_applications(profile_id,status,job_title,job_company)
values ($1,'saved','Engineer','Company') returning id::text`, profileID).Scan(&in.ApplicationID); err != nil {
			t.Fatal(err)
		}
		inputs = append(inputs, in)
	}
	capacity := func(balance, reserved int) {
		t.Helper()
		if trial {
			remaining, err := repo.readAIApplyTrial(ctx, profileID, pgtype.UUID{})
			if err != nil || remaining.Balance != balance || remaining.Reserved != reserved || remaining.AvailableBalance != balance-reserved {
				t.Fatalf("trial = %+v, err = %v, expected balance %d reserved %d", remaining, err, balance, reserved)
			}
			return
		}
		snapshot, err := repo.readCreditSnapshot(ctx, profileID, pgtype.UUID{}, limit)
		if err != nil || snapshot.balance != balance || snapshot.reserved != reserved || snapshot.available() != balance-reserved {
			t.Fatalf("monthly = %+v, err = %v, expected balance %d reserved %d", snapshot, err, balance, reserved)
		}
	}
	capacity(limit, 0)
	// Race for the final slot while exercising the same reservation path for both plans.
	for _, in := range inputs[:limit-1] {
		if _, created, err := repo.ReserveAIApplyRun(ctx, in, limit, 0); err != nil || !created {
			t.Fatalf("reserve: created %t, err %v", created, err)
		}
	}
	last := inputs[limit-1:]
	results := make(chan AIApplyRunInput, len(last))
	for _, in := range last {
		go func() {
			_, created, err := repo.ReserveAIApplyRun(ctx, in, limit, 0)
			if errors.Is(err, errAIApplyQueueCapacity) {
				results <- in
				return
			}
			if err != nil || !created {
				t.Errorf("reserve last slot: created %t, err %v", created, err)
			}
			results <- AIApplyRunInput{}
		}()
	}
	var rejected []AIApplyRunInput
	for range last {
		if in := <-results; in.ApplicationID != "" {
			rejected = append(rejected, in)
		}
	}
	if len(rejected) != 1 {
		t.Fatalf("limited %d of %d runs, want 1", len(rejected), limit+1)
	}
	capacity(limit, limit)
	for i := range limit {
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
		capacity(limit-i-1, limit-i-1)
	}
	snapshot, err := repo.readCreditSnapshot(ctx, profileID, pgtype.UUID{}, limit)
	wantEmail := 0
	if trial {
		wantEmail = 5
	}
	if err != nil || snapshot.available() != wantEmail {
		t.Fatalf("email balance = %d, err = %v", snapshot.available(), err)
	}
	if granted, err := repo.GrantMonthlyCredits(ctx, profileID, limit, "calendar:2027-01"); err != nil || granted {
		t.Fatalf("duplicate grant: granted %t, err %v", granted, err)
	}
	capacity(0, 0)
	if _, _, err := repo.ReserveAIApplyRun(ctx, rejected[0], limit, 0); !errors.Is(err, errAIApplyQueueCapacity) {
		t.Fatalf("submission %d after spending all credits: %v", limit+1, err)
	}
	if _, err := repo.GrantMonthlyCredits(ctx, profileID, limit, "calendar:2027-02"); err != nil {
		t.Fatal(err)
	}
	if trial {
		capacity(0, 0)
	} else {
		capacity(limit, 0)
	}
}
