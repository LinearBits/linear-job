//go:build integration

package resume

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const (
	userFileOwnerID = "30000000-0000-4000-8000-000000000421"
	userFileOtherID = "30000000-0000-4000-8000-000000000422"
)

func TestResumeOriginalFileIndexRoundTrip(t *testing.T) {
	ctx, pool := resumeIntegrationPool(t)
	cleanup := func() {
		_ = database.CleanProfileJobsData(context.Background(), pool, userFileOwnerID, userFileOtherID)
		_, _ = pool.Exec(ctx, `delete from identity.users where id in ($1, $2)`, userFileOwnerID, userFileOtherID)
	}
	cleanup()
	t.Cleanup(cleanup)
	for _, id := range []string{userFileOwnerID, userFileOtherID} {
		if _, err := pool.Exec(ctx, `
			insert into identity.users (id, email, display_name, is_anonymous)
			values ($1::uuid, $1::text || '@example.test', 'User Files', false)`, id); err != nil {
			t.Fatal(err)
		}
	}
	repo := NewRepository(database.NewDB(pool))
	repo.SetUserFileStore(dbUserFileStore{db: repo.db})
	mapping := json.RawMessage(`{"summary":"Backend engineer."}`)
	res, err := repo.CreateResume(ctx, userFileOwnerID, "Files", "cv.pdf", "application/pdf", []byte("%PDF-1"), "raw", mapping, false)
	if err != nil || res == nil {
		t.Fatalf("create resume: %v", err)
	}

	first := UserFile{StorageKey: "private/resumes/" + userFileOwnerID + "/" + res.ID + "/aaa.pdf",
		FileName: "cv.pdf", ContentType: "application/pdf", SizeBytes: 6, SHA256: "aaa"}
	if replaced, found, err := repo.AttachResumeOriginalFile(ctx, res.ID, userFileOwnerID, first); err != nil || !found || len(replaced) != 0 {
		t.Fatalf("attach: replaced=%v found=%v err=%v", replaced, found, err)
	}
	if _, found, err := repo.AttachResumeOriginalFile(ctx, res.ID, userFileOtherID, first); err != nil || found {
		t.Fatalf("another member attached to the résumé: found=%v err=%v", found, err)
	}
	got, err := repo.ResumeOriginalFileForOwner(ctx, res.ID, userFileOwnerID)
	if err != nil || got == nil || got.StorageKey != first.StorageKey || got.FileName != "cv.pdf" ||
		got.SizeBytes != 6 || got.Purpose != userFilePurposeResumeOriginal {
		t.Fatalf("read back: %+v err=%v", got, err)
	}
	if other, err := repo.ResumeOriginalFileForOwner(ctx, res.ID, userFileOtherID); err != nil || other != nil {
		t.Fatalf("another member read the original: %+v err=%v", other, err)
	}

	// Re-attaching the same key keeps one row; a new key replaces the old one.
	if replaced, _, err := repo.AttachResumeOriginalFile(ctx, res.ID, userFileOwnerID, first); err != nil || len(replaced) != 0 {
		t.Fatalf("re-attach same key: replaced=%v err=%v", replaced, err)
	}
	second := first
	second.StorageKey = "private/resumes/" + userFileOwnerID + "/" + res.ID + "/bbb.pdf"
	second.SHA256 = "bbb"
	replaced, found, err := repo.AttachResumeOriginalFile(ctx, res.ID, userFileOwnerID, second)
	if err != nil || !found || len(replaced) != 1 || replaced[0] != first.StorageKey {
		t.Fatalf("replace: replaced=%v found=%v err=%v", replaced, found, err)
	}
	keys, err := repo.UserFileKeysForOwner(ctx, userFileOwnerID)
	if err != nil || len(keys) != 1 || keys[0] != second.StorageKey {
		t.Fatalf("owner keys = %v err=%v", keys, err)
	}

	// Purging a deleted résumé unlinks the row without deleting it.
	current, _ := repo.ResumeOriginalFileForOwner(ctx, res.ID, userFileOwnerID)
	if ok, err := repo.DeleteResume(ctx, res.ID, userFileOwnerID); err != nil || !ok {
		t.Fatalf("delete resume: ok=%v err=%v", ok, err)
	}
	if hidden, err := repo.ResumeOriginalFileForOwner(ctx, res.ID, userFileOwnerID); err != nil || hidden != nil {
		t.Fatalf("a deleted résumé's original is still served: %+v err=%v", hidden, err)
	}
	expireDeletedResume(t, pool, res.ID)
	if _, err := repo.PurgeDeletedResumes(ctx, restorableAfter(time.Now()), 100); err != nil {
		t.Fatal(err)
	}
	if keys, _ := repo.UserFileKeysForOwner(ctx, userFileOwnerID); len(keys) != 1 {
		t.Fatalf("index row did not outlive the résumé: %v", keys)
	}
	if err := repo.DeleteUserFile(ctx, current.ID, userFileOtherID); err != nil {
		t.Fatal(err)
	}
	if keys, _ := repo.UserFileKeysForOwner(ctx, userFileOwnerID); len(keys) != 1 {
		t.Fatal("another member deleted the owner's index row")
	}
	if err := repo.DeleteUserFile(ctx, current.ID, userFileOwnerID); err != nil {
		t.Fatal(err)
	}
	if keys, _ := repo.UserFileKeysForOwner(ctx, userFileOwnerID); len(keys) != 0 {
		t.Fatalf("index row left after delete: %v", keys)
	}
}
