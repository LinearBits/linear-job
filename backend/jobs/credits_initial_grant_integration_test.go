package jobs

import (
	"context"
	"testing"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

// The first balance a member gets is on the ledger, so the ledger adds up to
// the balance; seeding again writes nothing.
func TestFirstCreditBalanceWritesItsInitialGrant(t *testing.T) {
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
	repo := NewRepository(db)
	for range 2 {
		if balance, err := repo.GetCreditBalance(ctx, owner, 25); err != nil || balance != 25 {
			t.Fatalf("balance = %d, %v", balance, err)
		}
	}
	var rows, total int
	if err := db.Pool().QueryRow(ctx, `select count(*), coalesce(sum(delta), 0) from jobs.jobtrace_credit_ledger where profile_id = $1::uuid and reason = 'initial_grant'`, owner).Scan(&rows, &total); err != nil || rows != 1 || total != 25 {
		t.Fatalf("initial grant rows=%d total=%d err=%v", rows, total, err)
	}
}
