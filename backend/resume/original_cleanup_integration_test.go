//go:build integration

package resume

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestOriginalCleanupLocksAndRechecksReferences(t *testing.T) {
	ctx, pool := resumeIntegrationPool(t)
	owner := "30000000-0000-4000-8000-000000000432"
	cleanup := func() {
		_ = database.CleanProfileJobsData(context.Background(), pool, owner)
		_, _ = pool.Exec(context.Background(), `delete from identity.users where id=$1`, owner)
	}
	cleanup()
	if _, err := pool.Exec(ctx, `insert into identity.users(id,email,display_name,is_anonymous) values($1::uuid,$1::text||'@example.test','Cleanup',false)`, owner); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(cleanup)
	repo := NewRepository(database.NewDB(pool))
	repo.SetUserFileStore(dbUserFileStore{db: repo.db})
	res, err := repo.CreateResume(ctx, owner, "Cleanup", "cv.pdf", "application/pdf", []byte("source"), "Engineer", json.RawMessage(`{}`), false)
	if err != nil {
		t.Fatal(err)
	}
	key := "private/resumes/" + owner + "/" + res.ID + "/source.pdf"
	var id string
	if err := pool.QueryRow(ctx, `insert into identity.user_files(owner_profile_id,purpose,storage_key,created_at) values($1::uuid,'resume_original',$2,now()-interval '2 hours') returning id::text`, owner, key).Scan(&id); err != nil {
		t.Fatal(err)
	}
	before := time.Now().Add(-time.Hour)
	if files, err := repo.OrphanedOriginalFilesAfter(ctx, before, "", 100); err != nil || len(files) != 1 {
		t.Fatalf("list: %d %v", len(files), err)
	}
	if _, err := pool.Exec(ctx, `update jobs.resumes set original_file_id=$2::uuid where id=$1::uuid`, res.ID, id); err != nil {
		t.Fatal(err)
	}
	called := false
	if ok, err := repo.PurgeOrphanedOriginal(ctx, id, before, func(context.Context, string) error { called = true; return nil }); err != nil || ok || called {
		t.Fatalf("deleted a relinked source: %v %v %v", ok, called, err)
	}
	if _, err := pool.Exec(ctx, `update jobs.resumes set original_file_id=null where id=$1::uuid`, res.ID); err != nil {
		t.Fatal(err)
	}
	unavailable := errors.New("object delete failed")
	if ok, err := repo.PurgeOrphanedOriginal(ctx, id, before, func(context.Context, string) error { return unavailable }); ok || !errors.Is(err, unavailable) {
		t.Fatalf("failure: %v %v", ok, err)
	}
	entered := make(chan struct{})
	release := make(chan struct{})
	done := make(chan error, 1)
	t.Cleanup(func() {
		select {
		case <-release:
		default:
			close(release)
		}
	})
	go func() {
		ok, err := repo.PurgeOrphanedOriginal(ctx, id, before, func(context.Context, string) error { close(entered); <-release; return nil })
		if err == nil && !ok {
			err = errors.New("first cleanup skipped")
		}
		done <- err
	}()
	select {
	case <-entered:
	case <-time.After(3 * time.Second):
		t.Fatal("cleanup did not acquire row lock")
	}

	if ok, err := repo.PurgeOrphanedOriginal(ctx, id, before, func(context.Context, string) error { t.Error("duplicate object deletion"); return nil }); err != nil || ok {
		t.Fatalf("second replica: %v %v", ok, err)
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	if _, err := tx.Exec(ctx, `set local lock_timeout='100ms'`); err != nil {
		t.Fatal(err)
	}
	store := dbUserFileStore{db: repo.db}
	if _, linkErr := store.GetUserFileByIDAndOwnerTx(ctx, tx, id, owner); linkErr == nil {
		_, linkErr = tx.Exec(ctx, `update jobs.resumes set original_file_id=$2::uuid where id=$1::uuid`, res.ID, id)
		_ = tx.Rollback(ctx)
		if linkErr == nil {
			t.Fatal("new source link bypassed cleanup lock")
		}
	} else {
		_ = tx.Rollback(ctx)
	}
	close(release)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	var exists bool
	if err := pool.QueryRow(ctx, `select exists(select 1 from identity.user_files where id=$1::uuid)`, id).Scan(&exists); err != nil || exists {
		t.Fatalf("orphan metadata retained: %v %v", exists, err)
	}
}
