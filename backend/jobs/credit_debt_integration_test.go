package jobs

import (
	"context"
	"testing"

	"github.com/google/uuid"

	"github.com/LinearBits/linear-job/internal/jobdb"
)

// An application AI Apply sends with no credit left is owed, once, and the
// next monthly grant pays it before the member spends the rest.
func TestZeroBalanceSubmitIsOwedAndSettledByTheNextGrant(t *testing.T) {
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
	pid, _ := jobdb.ParseUUID(owner)
	rid, _ := jobdb.ParseUUID(uuid.NewString())
	for range 2 {
		tx, err := db.Pool().Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		charged, err := chargeAIApplyCreditTx(ctx, tx, pid, rid)
		if err != nil || charged {
			t.Fatalf("charge at zero = %v, %v", charged, err)
		}
		if err := tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}
	}
	repo := NewRepository(db)
	if granted, err := repo.GrantMonthlyCredits(ctx, owner, 5, "calendar:2026-12"); err != nil || !granted {
		t.Fatalf("grant = %v, %v", granted, err)
	}
	if balance, err := repo.GetCreditBalance(ctx, owner, 0); err != nil || balance != 4 {
		t.Fatalf("balance after grant = %d, %v; want 5 less the one owed", balance, err)
	}
	if granted, _ := repo.GrantMonthlyCredits(ctx, owner, 5, "calendar:2026-12"); granted {
		t.Fatal("the same period granted twice")
	}
	var debts, settled, sum int
	if err := db.Pool().QueryRow(ctx, `
select count(*) filter (where reason = 'credit_debt'),
       coalesce(sum(delta) filter (where reason = 'credit_debt_settled'), 0),
       coalesce(sum(delta), 0)
  from jobs.jobtrace_credit_ledger where profile_id = $1::uuid`, owner).Scan(&debts, &settled, &sum); err != nil {
		t.Fatal(err)
	}
	if debts != 1 || settled != -1 || sum != 4 {
		t.Fatalf("debts=%d settled=%d ledger sum=%d", debts, settled, sum)
	}
}
