package ingest

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// An operator's "poll now" takes the per-company lock the sweep and fast lane
// hold, so it never polls a board another poll is already writing.
func TestPollCompanyStandsDownWhileTheBoardIsPolling(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	const companyID = "e8a00000-0000-4000-8000-0000000000d1"
	cleanup := func() {
		_, _ = pool.Exec(context.Background(), `delete from linear_job.jobtrace_companies where id = $1::uuid`, companyID)
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := pool.Exec(ctx, `insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token) values ($1::uuid, 'Lockco', 'lockco-review', 'lever', 'lockco-review')`, companyID); err != nil {
		t.Fatal(err)
	}
	var fetches atomic.Int32
	previous := httpClient
	httpClient = &http.Client{Transport: fixtureRoundTripper(func(req *http.Request) (*http.Response, error) {
		fetches.Add(1)
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(`[]`)), Request: req}, nil
	})}
	t.Cleanup(func() { httpClient = previous })

	holder, err := pool.Acquire(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := holder.Exec(ctx, `select pg_advisory_lock($1)`, companyPollLockKey(companyID)); err != nil {
		t.Fatal(err)
	}
	if err := PollCompany(ctx, db, companyID, "lever", "lockco-review"); !errors.Is(err, ErrCompanyPollBusy) || fetches.Load() != 0 {
		t.Fatalf("PollCompany while the board is locked = (err %v, fetches %d), want ErrCompanyPollBusy without a fetch", err, fetches.Load())
	}
	if _, err := holder.Exec(ctx, `select pg_advisory_unlock($1)`, companyPollLockKey(companyID)); err != nil {
		t.Fatal(err)
	}
	holder.Release()

	// Every poll slot taken: the wait times out, which is not "already polling".
	release, err := acquireCompanyPollSlot(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	held := []func(){release}
	for len(companyPollSlots) < cap(companyPollSlots) {
		companyPollSlots <- struct{}{}
		held = append(held, func() { <-companyPollSlots })
	}
	short, cancel := context.WithTimeout(ctx, 50*time.Millisecond)
	err = PollCompany(short, db, companyID, "lever", "lockco-review")
	cancel()
	for _, free := range held {
		free()
	}
	if !errors.Is(err, context.DeadlineExceeded) || errors.Is(err, ErrCompanyPollBusy) || fetches.Load() != 0 {
		t.Fatalf("PollCompany with no free slot = (err %v, fetches %d), want a deadline error", err, fetches.Load())
	}

	if err := PollCompany(ctx, db, companyID, "lever", "lockco-review"); err != nil || fetches.Load() != 1 {
		t.Fatalf("PollCompany on a free board = (err %v, fetches %d), want one poll", err, fetches.Load())
	}
}
