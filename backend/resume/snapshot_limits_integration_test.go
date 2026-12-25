package resume

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"testing"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const snapshotOwnerID = "30000000-0000-4000-8000-000000000413"

// Pinned versions are never pruned, so they are capped, and every kept
// version fits the list they are restored from. A malformed snapshot id is
// not found, not a server error.
func TestResumeSnapshotPinCapListAndMalformedIDs(t *testing.T) {
	ctx, pool := resumeIntegrationPool(t)
	cleanup := func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, pool, snapshotOwnerID)
		_, _ = pool.Exec(bg, `delete from identity.users where id = $1`, snapshotOwnerID)
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := pool.Exec(ctx, `
		insert into identity.users (id, email, display_name, is_anonymous)
		values ($1::uuid, $1::text || '@example.test', 'Snapshots', false)`, snapshotOwnerID); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(database.NewDB(pool))
	mapping := json.RawMessage(`{"summary":"Backend engineer.","skills":[],"experience":[]}`)
	res, err := repo.CreateResume(ctx, snapshotOwnerID, "Snapshots", "s.txt", "text/plain", []byte("s"), "raw", mapping, false)
	if err != nil || res == nil {
		t.Fatalf("create resume: %v", err)
	}
	for i := range maxManualSnapshotsPerResume {
		if _, err := repo.CreateResumeSnapshot(ctx, res.ID, snapshotOwnerID, "Snapshots", "Pinned", "manual", "", mapping); err != nil {
			t.Fatalf("pin %d: %v", i, err)
		}
	}
	if _, err := repo.CreateResumeSnapshot(ctx, res.ID, snapshotOwnerID, "Snapshots", "One more", "manual", "", mapping); !errors.Is(err, errSnapshotLimit) {
		t.Fatalf("pin past the cap: %v", err)
	}
	var autoID string
	for range maxAutoSnapshotsPerResume + 3 {
		snap, err := repo.CreateResumeSnapshot(ctx, res.ID, snapshotOwnerID, "Snapshots", "Autosave", "auto", "", mapping)
		if err != nil {
			t.Fatal(err)
		}
		autoID = snap.ID
	}
	if latest, err := repo.LatestResumeSnapshot(ctx, res.ID, snapshotOwnerID); err != nil || latest == nil || latest.ID != autoID {
		t.Fatalf("latest snapshot = %+v, %v; want the last auto %s", latest, err, autoID)
	}
	if _, _, err := repo.UpdateResumeSnapshotMeta(ctx, autoID, res.ID, snapshotOwnerID, "Pin me", new("manual"), new("")); !errors.Is(err, errSnapshotLimit) {
		t.Fatalf("re-pin past the cap: %v", err)
	}
	list, err := repo.ListResumeSnapshots(ctx, res.ID, snapshotOwnerID)
	if err != nil {
		t.Fatal(err)
	}
	pinned := 0
	for _, s := range list {
		if s.Kind == "manual" {
			pinned++
		}
	}
	if pinned != maxManualSnapshotsPerResume || len(list) != maxManualSnapshotsPerResume+maxAutoSnapshotsPerResume {
		t.Fatalf("listed %d (pinned %d)", len(list), pinned)
	}
	if _, found, err := repo.UpdateResumeSnapshotMeta(ctx, "not-a-uuid", res.ID, snapshotOwnerID, "x", new("auto"), new("")); err != nil || found {
		t.Fatalf("malformed update id: found=%v err=%v", found, err)
	}
	if deleted, err := repo.DeleteResumeSnapshot(ctx, "not-a-uuid", res.ID, snapshotOwnerID); err != nil || deleted {
		t.Fatalf("malformed delete id: deleted=%v err=%v", deleted, err)
	}
}

const concurrentPinOwnerID = "30000000-0000-4000-8000-000000000414"

// The cap is counted and taken in one step: parallel pins (two tabs, a
// double click) cannot both take the last place.
func TestResumeSnapshotPinCapHoldsUnderConcurrentPins(t *testing.T) {
	ctx, pool := resumeIntegrationPool(t)
	cleanup := func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, pool, concurrentPinOwnerID)
		_, _ = pool.Exec(bg, `delete from identity.users where id = $1`, concurrentPinOwnerID)
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := pool.Exec(ctx, `
		insert into identity.users (id, email, display_name, is_anonymous)
		values ($1::uuid, $1::text || '@example.test', 'Pins', false)`, concurrentPinOwnerID); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(database.NewDB(pool))
	mapping := json.RawMessage(`{"summary":"Backend engineer.","skills":[],"experience":[]}`)
	res, err := repo.CreateResume(ctx, concurrentPinOwnerID, "Pins", "p.txt", "text/plain", []byte("p"), "raw", mapping, false)
	if err != nil || res == nil {
		t.Fatalf("create resume: %v", err)
	}
	for range maxManualSnapshotsPerResume - 2 {
		if _, err := repo.CreateResumeSnapshot(ctx, res.ID, concurrentPinOwnerID, "Pins", "Pinned", "manual", "", mapping); err != nil {
			t.Fatal(err)
		}
	}
	var wg sync.WaitGroup
	for range 16 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := repo.CreateResumeSnapshot(ctx, res.ID, concurrentPinOwnerID, "Pins", "Race", "manual", "", mapping); err != nil && !errors.Is(err, errSnapshotLimit) {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	var pinned int
	if err := pool.QueryRow(ctx, `select count(*) from jobs.resume_snapshots where resume_id = $1::uuid and kind = 'manual'`, res.ID).Scan(&pinned); err != nil {
		t.Fatal(err)
	}
	if pinned != maxManualSnapshotsPerResume {
		t.Fatalf("pinned %d after concurrent pins, want exactly %d", pinned, maxManualSnapshotsPerResume)
	}
}

// A NUL in a variant's label or job fields is dropped, not a 500: a text
// column refuses it, and JSON carries it as \u0000.
func TestResumeVariantTextDropsNUL(t *testing.T) {
	ctx, pool := resumeIntegrationPool(t)
	const owner = "30000000-0000-4000-8000-000000000414"
	cleanup := func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, pool, owner)
		_, _ = pool.Exec(bg, `delete from identity.users where id = $1`, owner)
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := pool.Exec(ctx, `
		insert into identity.users (id, email, display_name, is_anonymous)
		values ($1::uuid, $1::text || '@example.test', 'Variants', false)`, owner); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(database.NewDB(pool))
	mapping := json.RawMessage(`{"summary":"Backend engineer.","skills":[],"experience":[]}`)
	res, err := repo.CreateResume(ctx, owner, "Variants", "v.txt", "text/plain", []byte("v"), "raw", mapping, false)
	if err != nil || res == nil {
		t.Fatalf("create resume: %v", err)
	}
	variant, err := repo.CreateResumeVariant(ctx, res.ID, owner, "Tail\x00ored", "go\x00", "SRE\x00", "rules", mapping,
		VariantJob{Title: "Platform\x00 Engineer", Company: "Acme\x00"})
	if err != nil || variant == nil {
		t.Fatalf("variant with NUL text: %+v err=%v", variant, err)
	}
	if variant.Label != "Tailored" || variant.Focus != "go" || variant.TargetRole != "SRE" ||
		variant.JobTitle != "Platform Engineer" || variant.JobCompany != "Acme" {
		t.Fatalf("variant = %+v, want the NULs dropped", variant)
	}
}
