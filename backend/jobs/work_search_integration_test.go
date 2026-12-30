package jobs

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

type workSearchImportTrace struct{ inserts int }

func (tr *workSearchImportTrace) TraceQueryStart(ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryStartData) context.Context {
	if strings.Contains(strings.ToLower(data.SQL), "insert into jobs.jobtrace_work_search_activities") {
		tr.inserts++
	}
	return ctx
}
func (*workSearchImportTrace) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}

func TestWorkSearchUploadBatchesDeviceHistory(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	cfg := db.Pool().Config()
	tracer := new(workSearchImportTrace)
	cfg.ConnConfig.Tracer = tracer
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	owner := uuid.NewString()
	if _, err := pool.Exec(ctx, "insert into identity.users(id) values($1)", owner); err != nil {
		t.Fatal(err)
	}
	defer func() { _, _ = pool.Exec(ctx, "delete from identity.users where id=$1", owner) }()
	now := time.Now().UTC().Truncate(time.Microsecond)
	rows := make([]WorkSearchActivityInput, maxWorkSearchImportBatch)
	for i := range rows {
		rows[i] = WorkSearchActivityInput{ClientID: fmt.Sprintf("wsa_bulk_%d", i), Date: now, CreatedAt: &now, Category: "job_fair", Organization: "Fair", RoleOrTopic: "Openings", Method: "In-person", Result: "Interview"}
	}
	repo := NewRepository(database.NewDB(pool))
	out, err := repo.ImportWorkSearchActivities(ctx, owner, rows, len(rows))
	if err != nil || len(out.Imported) != len(rows) {
		t.Fatalf("imported=%d err=%v", len(out.Imported), err)
	}
	if tracer.inserts != 1 {
		t.Errorf("device upload issued %d insert statements", tracer.inserts)
	}
	persisted, err := repo.ListWorkSearchActivities(ctx, owner, len(rows))
	if err != nil || len(persisted) != len(rows) || !persisted[0].CreatedAt.Equal(now) {
		t.Fatalf("imported history dates: count=%d err=%v", len(persisted), err)
	}
}

// The work-search log against the real schema (migration 441): ids are scoped
// to their member, saves and uploads are idempotent, two uploads racing from
// two tabs leave one copy of each activity, and the cap holds.
func TestWorkSearchActivitiesRepository(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	pool := db.Pool()
	alice, bob := uuid.NewString(), uuid.NewString()
	for _, id := range []string{alice, bob} {
		if _, err := pool.Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, id); err != nil {
			t.Fatal(err)
		}
	}
	defer func() {
		for _, id := range []string{alice, bob} {
			_ = database.CleanProfileJobsData(context.Background(), pool, id)
			_, _ = pool.Exec(context.Background(), `delete from identity.users where id = $1::uuid`, id)
		}
	}()
	repo := NewRepository(db)
	day := func(s string) time.Time {
		d, err := time.Parse(time.DateOnly, s)
		if err != nil {
			t.Fatal(err)
		}
		return d
	}
	input := func(id, date, org string) WorkSearchActivityInput {
		return WorkSearchActivityInput{
			ClientID: id, Date: day(date), Category: "job_fair", Organization: org,
			RoleOrTopic: "Hiring fair", Method: "In-person", Result: "Attended",
		}
	}

	first := time.Date(2026, 9, 1, 12, 0, 0, 0, time.UTC)
	fair := input("wsa_fair", "2026-11-10", "City expo")
	fair.CreatedAt = &first
	got, created, err := repo.PutWorkSearchActivity(ctx, alice, fair, 10)
	if err != nil || !created {
		t.Fatalf("create = %+v created=%v err=%v", got, created, err)
	}
	if got.ID != "wsa_fair" || got.Date != "2026-11-10" || !got.CreatedAt.Equal(first) {
		t.Fatalf("stored = %+v", got)
	}

	edit := input("wsa_fair", "2026-11-11", "City expo")
	edit.Result = "Got a referral"
	later := time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC)
	edit.CreatedAt = &later
	got, created, err = repo.PutWorkSearchActivity(ctx, alice, edit, 10)
	if err != nil || created {
		t.Fatalf("replace created=%v err=%v", created, err)
	}
	if got.Result != "Got a referral" || got.Date != "2026-11-11" || !got.CreatedAt.Equal(first) {
		t.Fatalf("replaced = %+v (an edit must keep when it was first logged)", got)
	}

	// Bob's same id is his own row; neither can read or delete the other's.
	if _, created, err := repo.PutWorkSearchActivity(ctx, bob, input("wsa_fair", "2026-11-12", "Bob's fair"), 10); err != nil || !created {
		t.Fatalf("bob create created=%v err=%v", created, err)
	}
	if deleted, err := repo.DeleteWorkSearchActivity(ctx, bob, "wsa_fair"); err != nil || !deleted {
		t.Fatalf("bob delete = %v %v", deleted, err)
	}
	list, err := repo.ListWorkSearchActivities(ctx, alice, 10)
	if err != nil || len(list) != 1 || list[0].Organization != "City expo" {
		t.Fatalf("alice after bob's delete = %+v %v", list, err)
	}

	// Two tabs upload the same device log at once: one copy of each, and the
	// account's own edited copy is left alone.
	device := []WorkSearchActivityInput{
		input("wsa_fair", "2026-11-10", "Stale device copy"),
		input("wsa_old1", "2026-10-20", "Workshop A"),
		input("wsa_old2", "2026-10-21", "Workshop B"),
	}
	var wg sync.WaitGroup
	outcomes := make([]WorkSearchImportOutcome, 2)
	errs := make([]error, 2)
	for i := range outcomes {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			outcomes[i], errs[i] = repo.ImportWorkSearchActivities(ctx, alice, device, 10)
		}(i)
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	if total := len(outcomes[0].Imported) + len(outcomes[1].Imported); total != 2 {
		t.Fatalf("racing uploads imported %d activities, want 2: %+v", total, outcomes)
	}
	list, err = repo.ListWorkSearchActivities(ctx, alice, 10)
	if err != nil || len(list) != 3 {
		t.Fatalf("after uploads = %+v %v", list, err)
	}
	if list[0].ID != "wsa_fair" || list[0].Organization != "City expo" || list[0].Result != "Got a referral" {
		t.Fatalf("newest first, account copy kept: %+v", list[0])
	}
	again, err := repo.ImportWorkSearchActivities(ctx, alice, device, 10)
	if err != nil || len(again.Imported) != 0 || len(again.Existing) != 3 {
		t.Fatalf("second upload = %+v %v", again, err)
	}

	// The cap refuses a new activity but not an edit or an id already held.
	if _, _, err := repo.PutWorkSearchActivity(ctx, alice, input("wsa_more", "2026-11-01", "One too many"), 3); !errors.Is(err, errWorkSearchFull) {
		t.Fatalf("over the cap err = %v", err)
	}
	if _, created, err := repo.PutWorkSearchActivity(ctx, alice, input("wsa_old1", "2026-10-20", "Workshop A2"), 3); err != nil || created {
		t.Fatalf("edit at the cap created=%v err=%v", created, err)
	}
	full, err := repo.ImportWorkSearchActivities(ctx, alice, []WorkSearchActivityInput{
		input("wsa_old2", "2026-10-21", "Workshop B"), input("wsa_more", "2026-11-01", "One too many"),
	}, 3)
	if err != nil || len(full.Existing) != 1 || len(full.Full) != 1 || full.Full[0] != "wsa_more" {
		t.Fatalf("upload at the cap = %+v %v", full, err)
	}

	if deleted, err := repo.DeleteWorkSearchActivity(ctx, alice, "wsa_old1"); err != nil || !deleted {
		t.Fatalf("delete = %v %v", deleted, err)
	}
	if deleted, err := repo.DeleteWorkSearchActivity(ctx, alice, "wsa_old1"); err != nil || deleted {
		t.Fatalf("second delete = %v %v", deleted, err)
	}

	// The table refuses what the handler would never send.
	if _, err := pool.Exec(ctx, `insert into jobs.jobtrace_work_search_activities
  (profile_id, client_id, activity_date, category, organization) values ($1::uuid, 'not-ours', '2026-11-01', 'other', 'x')`, alice); err == nil {
		t.Fatal("a client id without the wsa_ prefix was stored")
	}
	if _, err := pool.Exec(ctx, `insert into jobs.jobtrace_work_search_activities
  (profile_id, client_id, activity_date, category, organization) values ($1::uuid, 'wsa_x', '2026-11-01', 'nap', 'x')`, alice); err == nil {
		t.Fatal("an unknown category was stored")
	}
}
