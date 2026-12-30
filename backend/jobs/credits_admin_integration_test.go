package jobs

import (
	"context"
	"testing"

	"github.com/jackc/pgx/v5"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestAdminCreditCorrectionsMoveTheJobsLedgerOnce(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	const profileID = "f1000000-0000-4000-8000-000000000001"
	cleanup := func() {
		_, _ = db.Pool().Exec(context.Background(), `delete from jobs.jobtrace_credit_ledger where profile_id = $1::uuid`, profileID)
		_, _ = db.Pool().Exec(context.Background(), `delete from jobs.jobtrace_apply_credits where profile_id = $1::uuid`, profileID)
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), profileID)
		_, _ = db.Pool().Exec(context.Background(), `delete from identity.users where id = $1::uuid`, profileID)
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	audits := 0
	audit := func(context.Context, pgx.Tx, int) error { audits++; return nil }

	balance, ok, err := repo.AdjustCreditsWithAudit(ctx, profileID, 10, "comp", "admin-credit:a:1", 5, audit)
	if err != nil || !ok || balance != 15 || audits != 1 {
		t.Fatalf("grant = %d %v %v audits=%d, want 15 from a seeded 5", balance, ok, err, audits)
	}
	balance, ok, err = repo.AdjustCreditsWithAudit(ctx, profileID, 10, "comp", "admin-credit:a:1", 5, audit)
	if err != nil || !ok || balance != 15 || audits != 1 {
		t.Fatalf("replay = %d %v %v audits=%d, want unchanged 15 and no second audit", balance, ok, err, audits)
	}
	balance, ok, err = repo.AdjustCreditsWithAudit(ctx, profileID, -20, "correction", "admin-credit:a:2", 5, audit)
	if err != nil || ok || balance != 15 || audits != 1 {
		t.Fatalf("over-deduction = %d %v %v, want refused at 15", balance, ok, err)
	}
	if got, err := repo.GetCreditBalance(ctx, profileID, 5); err != nil || got != 15 {
		t.Fatalf("user-facing balance = %d %v, want the same ledger (15)", got, err)
	}
	// The seeded 5 is on the ledger as its initial grant, then the one grant.
	ledger, err := repo.ListCreditLedger(ctx, profileID)
	sum := 0
	for _, entry := range ledger {
		sum += entry.Delta
	}
	if err != nil || len(ledger) != 2 || sum != 15 || ledger[0].Reason != "initial_grant" || ledger[1].RefID != "admin-credit:a:1" {
		t.Fatalf("ledger = %+v %v", ledger, err)
	}
}
