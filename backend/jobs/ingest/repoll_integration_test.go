package ingest

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestRepollHonorsCompanyLockAndCancellation(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not configured")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	db := database.NewDB(pool)
	id := uuid.NewString()
	conn, err := pool.Acquire(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Release()
	key := companyPollLockKey(id)
	if _, err := conn.Exec(ctx, "select pg_advisory_lock($1)", key); err != nil {
		t.Fatal(err)
	}
	defer conn.Exec(context.Background(), "select pg_advisory_unlock($1)", key)
	if err := PollCompany(ctx, db, id, "invalid-provider", "unused"); !errors.Is(err, ErrCompanyPollBusy) {
		t.Fatalf("repoll overlapped another poll: err=%v", err)
	}
	if _, err := conn.Exec(ctx, "select pg_advisory_unlock($1)", key); err != nil {
		t.Fatal(err)
	}
	if err := PollCompany(ctx, db, id, "invalid-provider", "unused"); err == nil || errors.Is(err, ErrCompanyPollBusy) {
		t.Fatalf("unlocked repoll did not reach provider validation: err=%v", err)
	}
	canceled, stop := context.WithCancel(ctx)
	stop()
	called := false
	if withCompanyPollLock(canceled, db, uuid.NewString(), func() { called = true }) || called {
		t.Fatal("canceled lock acquisition must not execute an unlocked poll")
	}
}
