//go:build integration

package resume

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"testing"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const trashOwnerID = "30000000-0000-4000-8000-000000000442"

// Migration 442: a deleted résumé leaves every read path, frees its slot, comes
// back with its history on restore, and is purged after the window.
func TestDeletedResumeIsHiddenRestorableAndPurged(t *testing.T) {
	ctx, pool := resumeIntegrationPool(t)
	cleanup := func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, pool, trashOwnerID)
		_, _ = pool.Exec(bg, `delete from identity.users where id = $1`, trashOwnerID)
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := pool.Exec(ctx, `
		insert into identity.users (id, email, display_name, is_anonymous)
		values ($1::uuid, $1::text || '@example.test', 'Trash', false)`, trashOwnerID); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(database.NewDB(pool))
	repo.SetUserFileStore(dbUserFileStore{db: repo.db})
	mapping := json.RawMessage(`{"summary":"Backend engineer.","skills":[{"name":"Go"}]}`)
	ids := make([]string, 0, MaxResumesPerOwner)
	for i := range MaxResumesPerOwner {
		res, err := repo.CreateResume(ctx, trashOwnerID, fmt.Sprintf("CV %d", i), "cv.txt", "text/plain",
			[]byte(fmt.Sprintf("source %d", i)), "raw", mapping, i == 0)
		if err != nil || res == nil {
			t.Fatalf("create %d: %v", i, err)
		}
		ids = append(ids, res.ID)
	}
	if _, err := repo.CreateResume(ctx, trashOwnerID, "Fifth", "cv.txt", "text/plain", []byte("x"), "raw", mapping, false); !errors.Is(err, ErrResumeLimitReached) {
		t.Fatalf("fifth upload err = %v, want the limit", err)
	}

	target := ids[0] // public, shared, with a tailored version and a snapshot
	variant, err := repo.CreateResumeVariant(ctx, target, trashOwnerID, "Tailored", "go", "", "rules", mapping, VariantJob{})
	if err != nil || variant == nil {
		t.Fatalf("variant: %v", err)
	}
	if _, err := repo.CreateResumeSnapshot(ctx, target, trashOwnerID, "CV 0", "Pinned", "manual", "", mapping); err != nil {
		t.Fatalf("snapshot: %v", err)
	}
	share, _, err := repo.SetResumeShare(ctx, target, trashOwnerID, true, "trash-share-slug-442", false)
	if err != nil || share.Slug == "" {
		t.Fatalf("share: %+v err=%v", share, err)
	}

	if ok, err := repo.DeleteResume(ctx, target, trashOwnerID); err != nil || !ok {
		t.Fatalf("delete: ok=%v err=%v", ok, err)
	}
	if ok, err := repo.DeleteResume(ctx, target, trashOwnerID); err != nil || ok {
		t.Fatalf("second delete: ok=%v err=%v, want not found", ok, err)
	}

	// Gone from every read path.
	if list, _ := repo.ListResumes(ctx, trashOwnerID); len(list) != MaxResumesPerOwner-1 || containsSummary(list, target) {
		t.Fatalf("library still lists the deleted résumé: %+v", list)
	}
	if res, err := repo.GetResumeForOwner(ctx, target, trashOwnerID); err != nil || res != nil {
		t.Fatalf("owner read: %+v err=%v", res, err)
	}
	if res, err := repo.GetResume(ctx, target); err != nil || res != nil {
		t.Fatalf("public read: %+v err=%v", res, err)
	}
	if _, found, err := repo.ResumeMappingForOwner(ctx, target, trashOwnerID); err != nil || found {
		t.Fatalf("mapping for matching/AI Apply: found=%v err=%v", found, err)
	}
	if _, _, _, ok, err := repo.ResumeFileForOwner(ctx, target, trashOwnerID); err != nil || ok {
		t.Fatalf("attachment: ok=%v err=%v", ok, err)
	}
	if latest, _, _ := repo.LatestResumeIDForOwner(ctx, trashOwnerID); latest == target {
		t.Fatal("autopilot's latest résumé is the deleted one")
	}
	if vs, _ := repo.ListResumeVariants(ctx, target, trashOwnerID); len(vs) != 0 {
		t.Fatalf("variants of a deleted résumé listed: %+v", vs)
	}
	if owned, _ := repo.ResumeVariantOwnedBy(ctx, variant.ID, trashOwnerID); owned {
		t.Fatal("a deleted résumé's variant still counts as the owner's to pick")
	}
	if _, _, _, ok, _ := repo.ResumeFileForVariant(ctx, variant.ID, trashOwnerID); ok {
		t.Fatal("a deleted résumé's variant still attaches its file")
	}
	if shared, _ := repo.GetSharedResume(ctx, share.Slug); shared != nil {
		t.Fatal("the share link still opens a deleted résumé")
	}
	if dir, _ := repo.ListResumeDirectory(ctx); containsDirectory(dir, target) {
		t.Fatal("the public directory still lists a deleted résumé")
	}
	catalog, err := repo.ExtensionResumeCatalog(ctx, trashOwnerID)
	if err != nil || json.Valid(catalog) && containsJSONID(t, catalog, target) {
		t.Fatalf("extension catalog lists the deleted résumé (err=%v): %s", err, catalog)
	}
	deleted, err := repo.ListDeletedResumes(ctx, trashOwnerID, restorableAfter(time.Now()))
	if err != nil || len(deleted) != 1 || deleted[0].ID != target || deleted[0].Title != "CV 0" {
		t.Fatalf("recently deleted = %+v err=%v", deleted, err)
	}

	// Its slot is free: a new upload fits, and the library is full again.
	refill, err := repo.CreateResume(ctx, trashOwnerID, "Refill", "cv.txt", "text/plain", []byte("refill"), "raw", mapping, false)
	if err != nil || refill == nil {
		t.Fatalf("upload into the freed slot: %v", err)
	}
	if _, err := repo.RestoreResume(ctx, target, trashOwnerID, restorableAfter(time.Now())); !errors.Is(err, ErrResumeLimitReached) {
		t.Fatalf("restore into a full library err = %v, want the limit", err)
	}
	// The database refuses it too, whoever writes.
	if _, err := pool.Exec(ctx, `update jobs.resumes set deleted_at = null where id = $1`, target); err == nil ||
		!errors.Is(normalizeResumeCreateError(err), ErrResumeLimitReached) {
		t.Fatalf("direct restore into a full library err = %v, want resume_limit_reached", err)
	}

	// With a slot free it comes back with its history.
	if ok, err := repo.DeleteResume(ctx, refill.ID, trashOwnerID); err != nil || !ok {
		t.Fatalf("delete refill: %v", err)
	}
	if res, err := repo.RestoreResume(ctx, target, trashOwnerID, restorableAfter(time.Now().Add(deletedResumeRetention+time.Hour))); err != nil || res != nil {
		t.Fatalf("restore after the window: %+v err=%v, want nothing", res, err)
	}
	restored, err := repo.RestoreResume(ctx, target, trashOwnerID, restorableAfter(time.Now()))
	if err != nil || restored == nil || restored.ID != target || restored.Title != "CV 0" {
		t.Fatalf("restore: %+v err=%v", restored, err)
	}
	if vs, _ := repo.ListResumeVariants(ctx, target, trashOwnerID); len(vs) != 1 {
		t.Fatalf("variants after restore = %d, want 1", len(vs))
	}
	if snaps, _ := repo.ListResumeSnapshots(ctx, target, trashOwnerID); len(snaps) != 1 {
		t.Fatalf("snapshots after restore = %d, want 1", len(snaps))
	}
	if shared, _ := repo.GetSharedResume(ctx, share.Slug); shared == nil {
		t.Fatal("the share link did not come back with the résumé")
	}
	if _, _, _, ok, _ := repo.ResumeFileForOwner(ctx, target, trashOwnerID); !ok {
		t.Fatal("the original file did not come back with the résumé")
	}

	// The purge takes only what is past the window, with its dependants.
	stored := UserFile{StorageKey: "private/resumes/" + trashOwnerID + "/" + refill.ID + "/r.txt", FileName: "r.txt", ContentType: "text/plain"}
	if _, err := pool.Exec(ctx, `update jobs.resumes set deleted_at = null where id = $1`, refill.ID); err == nil {
		t.Fatal("restored a fifth résumé behind the trigger's back")
	}
	if _, err := pool.Exec(ctx, `
		with f as (
		  insert into identity.user_files (owner_profile_id, purpose, storage_key, created_at)
		  values ($1, 'resume_original', $3, now() - interval '2 hours') returning id
		)
		update jobs.resumes set original_file_id = (select id from f), deleted_at = now() - interval '31 days'
		 where id = $2`, trashOwnerID, refill.ID, stored.StorageKey); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.DeleteResume(ctx, ids[1], trashOwnerID); err != nil {
		t.Fatal(err)
	}
	n, err := repo.PurgeDeletedResumes(ctx, restorableAfter(time.Now()), deletedResumePurgeBatch)
	if err != nil || n < 1 {
		t.Fatalf("purged %d (err=%v), want the résumé past its window", n, err)
	}
	var left int
	_ = pool.QueryRow(ctx, `select count(*) from jobs.resumes where id = $1`, refill.ID).Scan(&left)
	if left != 0 {
		t.Fatal("the résumé past its window survived the purge")
	}
	if recent, _ := repo.ListDeletedResumes(ctx, trashOwnerID, restorableAfter(time.Now())); len(recent) != 1 || recent[0].ID != ids[1] {
		t.Fatalf("recently deleted after the purge = %+v", recent)
	}
	orphans, err := repo.OrphanedOriginalFilesAfter(ctx, time.Now().Add(-orphanedOriginalMinAge), "", 100)
	if err != nil || !containsKey(orphans, stored.StorageKey) {
		t.Fatalf("orphaned originals = %+v err=%v", orphans, err)
	}
	for _, f := range orphans {
		if f.StorageKey == stored.StorageKey {
			if ok, err := repo.PurgeOrphanedOriginal(ctx, f.ID, time.Now().Add(-orphanedOriginalMinAge), func(context.Context, string) error { return nil }); err != nil || !ok {
				t.Fatalf("delete orphan row: ok=%v err=%v", ok, err)
			}
		}
	}
	if keys, _ := repo.UserFileKeysForOwner(ctx, trashOwnerID); len(keys) != 0 {
		t.Fatalf("user_files left after the orphan sweep: %v", keys)
	}
}

func containsSummary(list []ResumeSummary, id string) bool {
	for _, s := range list {
		if s.ID == id {
			return true
		}
	}
	return false
}

func containsDirectory(list []ResumeDirectoryEntry, id string) bool {
	for _, s := range list {
		if s.ID == id {
			return true
		}
	}
	return false
}

func containsKey(files []UserFile, key string) bool {
	for _, f := range files {
		if f.StorageKey == key {
			return true
		}
	}
	return false
}

func containsJSONID(t *testing.T, raw json.RawMessage, id string) bool {
	t.Helper()
	var items []struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(raw, &items); err != nil {
		t.Fatalf("decode catalog: %v", err)
	}
	for _, item := range items {
		if item.ID == id {
			return true
		}
	}
	return false
}

// Trash counts toward MaxRetainedResumes, so "Recently deleted" must list every
// trashed file the cap can hold; a shorter list hid the ones blocking uploads.
func TestDeletedResumeListShowsEveryRetainedFile(t *testing.T) {
	ctx, pool := resumeIntegrationPool(t)
	owner := "30000000-0000-4000-8000-000000000443"
	if _, err := pool.Exec(ctx, `insert into identity.users(id,email,display_name,is_anonymous) values($1::uuid,$1::text||'@example.test','Trash list',false)`, owner); err != nil {
		t.Fatal(err)
	}
	cleanOwner := func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, pool, owner)
		_, _ = pool.Exec(bg, `delete from identity.users where id=$1`, owner)
	}
	cleanOwner()
	t.Cleanup(cleanOwner)
	if _, err := pool.Exec(ctx, `insert into jobs.resumes(owner_profile_id,title,original_filename,content_type,file_bytes,mapping,deleted_at) select $1::uuid,'Trashed','resume.txt','text/plain',null,'{}',now() - make_interval(secs => g) from generate_series(1,$2::int) g`, owner, MaxRetainedResumes); err != nil {
		t.Fatal(err)
	}
	list, err := NewRepository(database.NewDB(pool)).ListDeletedResumes(ctx, owner, restorableAfter(time.Now()))
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != MaxRetainedResumes {
		t.Fatalf("recently deleted lists %d of %d trashed résumés", len(list), MaxRetainedResumes)
	}
}
