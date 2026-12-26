//go:build integration

package resume

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"testing"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

type durableFakeFiles struct{ *fakeFileStore }

func (durableFakeFiles) CanReleaseDatabaseCopy() bool { return true }

func TestObjectSourceCompactionPreservesReaders(t *testing.T) {
	ctx, pool := resumeIntegrationPool(t)
	owner := "30000000-0000-4000-8000-000000000431"
	_, err := pool.Exec(ctx, `insert into identity.users(id,email,display_name,is_anonymous) values ($1::uuid,$1::text||'@example.test','Object source',false)`, owner)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = database.CleanProfileJobsData(context.Background(), pool, owner)
		if _, err := pool.Exec(context.Background(), `delete from identity.users where id=$1`, owner); err != nil {
			t.Error(err)
		}
	})
	repo := NewRepository(database.NewDB(pool))
	repo.SetUserFileStore(dbUserFileStore{db: repo.db})
	files := durableFakeFiles{newFakeFileStore()}
	repo.SetFileStore(files)
	data := []byte("%PDF-1.7 source fixture")
	mapping := json.RawMessage(`{"summary":"Engineer"}`)
	res, err := repo.CreateResume(ctx, owner, "Source", "cv.pdf", "application/pdf", data, "Engineer", mapping, false)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(data)
	hash := hex.EncodeToString(sum[:])
	file := UserFile{StorageKey: originalFileKey(owner, res.ID, hash, "cv.pdf", "application/pdf"), FileName: "cv.pdf", ContentType: "application/pdf", SHA256: hash, SizeBytes: int64(len(data))}
	if _, ok, err := repo.AttachResumeOriginalFile(ctx, res.ID, owner, file); err != nil || !ok {
		t.Fatalf("attach: %v %v", ok, err)
	}
	files.objects[file.StorageKey] = data
	variant, err := repo.CreateResumeVariant(ctx, res.ID, owner, "Tailored", "", "", "rules", mapping, VariantJob{})
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("RESUME_OBJECT_STORAGE_PRIMARY", "false")
	if changed, err := repo.ReleaseResumeDatabaseCopy(ctx, res.ID, owner); err != nil || changed {
		t.Fatalf("disabled: %v %v", changed, err)
	}
	t.Setenv("RESUME_OBJECT_STORAGE_PRIMARY", "true")
	files.objects[file.StorageKey] = []byte("corrupt")
	if changed, err := repo.ReleaseResumeDatabaseCopy(ctx, res.ID, owner); err == nil || changed {
		t.Fatalf("corrupt: %v %v", changed, err)
	}
	if _, _, got, ok, err := repo.ResumeFileForOwner(ctx, res.ID, owner); err != nil || !ok || string(got) != string(data) {
		t.Fatalf("database fallback: %v %v", ok, err)
	}
	files.objects[file.StorageKey] = data
	replacement := append([]byte(nil), data...)
	replacement[len(replacement)-1] = '!'
	if _, err := pool.Exec(ctx, `update jobs.resumes set file_bytes=$2 where id=$1`, res.ID, replacement); err != nil {
		t.Fatal(err)
	}
	if changed, err := repo.ReleaseResumeDatabaseCopy(ctx, res.ID, owner); err != nil || changed {
		t.Fatalf("different database source released: %v %v", changed, err)
	}
	if _, err := pool.Exec(ctx, `update jobs.resumes set file_bytes=$2 where id=$1`, res.ID, data); err != nil {
		t.Fatal(err)
	}
	if changed, err := repo.ReleaseResumeDatabaseCopy(ctx, res.ID, owner); err != nil || !changed {
		t.Fatalf("release: %v %v", changed, err)
	}
	replacementFile := file
	replacementFile.SHA256 = "different"
	if _, _, err := repo.AttachResumeOriginalFile(ctx, res.ID, owner, replacementFile); err == nil {
		t.Fatal("replaced the only original with mismatched content")
	}
	var missing, verified bool
	var size int
	if err := pool.QueryRow(ctx, `select file_bytes is null,file_size_bytes,original_file_verified_at is not null from jobs.resumes where id=$1`, res.ID).Scan(&missing, &size, &verified); err != nil || !missing || size != len(data) || !verified {
		t.Fatalf("metadata: %v %d %v %v", missing, size, verified, err)
	}
	for name, read := range map[string]func() (string, string, []byte, bool, error){
		"owner":   func() (string, string, []byte, bool, error) { return repo.ResumeFileForOwner(ctx, res.ID, owner) },
		"variant": func() (string, string, []byte, bool, error) { return repo.ResumeFileForVariant(ctx, variant.ID, owner) },
	} {
		t.Run(name, func(t *testing.T) {
			filename, kind, got, ok, err := read()
			if err != nil || !ok || filename != "cv.pdf" || kind != "application/pdf" || string(got) != string(data) {
				t.Fatalf("read: %s %s %v %v", filename, kind, ok, err)
			}
		})
	}
	if _, _, _, ok, err := repo.ResumeFileForOwner(ctx, res.ID, userFileOtherID); err != nil || ok {
		t.Fatalf("foreign owner: %v %v", ok, err)
	}
	files.downloadErr = errors.New("unavailable")
	if _, _, got, ok, err := repo.ResumeFileForOwner(ctx, res.ID, owner); err == nil || ok || len(got) != 0 {
		t.Fatalf("outage returned empty success: %v %v", ok, err)
	}
	files.downloadErr = nil
	repo.SetFileStore(nil)
	if _, _, _, ok, err := repo.ResumeFileForOwner(ctx, res.ID, owner); !errors.Is(err, ErrOriginalUnavailable) || ok {
		t.Fatalf("missing store: %v %v", ok, err)
	}
	repo.SetFileStore(files)
	fresh, err := repo.CreateResume(ctx, owner, "New upload", "cv.pdf", "application/pdf", data, "Engineer", mapping, false)
	if err != nil {
		t.Fatal(err)
	}
	handler := &Handler{repo: repo}
	handler.SetFileStore(files)
	handler.storeOriginalFile(ctx, owner, fresh.ID, "cv.pdf", "application/pdf", data)
	if err := pool.QueryRow(ctx, `select file_bytes is null from jobs.resumes where id=$1`, fresh.ID).Scan(&missing); err != nil || !missing {
		t.Fatalf("new upload compaction: %v %v", missing, err)
	}
	if _, err := repo.DeleteResume(ctx, res.ID, owner); err != nil {
		t.Fatal(err)
	}
	if _, _, _, ok, err := repo.ResumeFileForOwner(ctx, res.ID, owner); err != nil || ok {
		t.Fatalf("deleted: %v %v", ok, err)
	}
	if _, err := repo.RestoreResume(ctx, res.ID, owner, restorableAfter(time.Now())); err != nil {
		t.Fatal(err)
	}
	if _, _, got, ok, err := repo.ResumeFileForOwner(ctx, res.ID, owner); err != nil || !ok || string(got) != string(data) {
		t.Fatalf("restored source: %v %v", ok, err)
	}
	legacy, err := repo.CreateResume(ctx, owner, "Legacy upload", "cv.pdf", "application/pdf", data, "Engineer", mapping, false)
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("RESUME_OBJECT_STORAGE_PRIMARY", "false")
	handler.storeOriginalFile(ctx, owner, legacy.ID, "cv.pdf", "application/pdf", data)
	t.Setenv("RESUME_OBJECT_STORAGE_PRIMARY", "true")
	if _, err := repo.compactOriginalBatch(ctx, ""); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `select file_bytes is null from jobs.resumes where id=$1`, legacy.ID).Scan(&missing); err != nil || !missing {
		t.Fatalf("backfill: %v %v", missing, err)
	}

	// Unlinked legacy rows (original_file_id IS NULL, file_bytes IS NOT NULL)
	// must also be uploaded, indexed, verified, and compacted out of Postgres.
	unlinked, err := repo.CreateResume(ctx, owner, "Unlinked legacy", "legacy.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", data, "Engineer", mapping, false)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := repo.compactOriginalBatch(ctx, ""); err != nil {
		t.Fatal(err)
	}
	var linked bool
	if err := pool.QueryRow(ctx, `select file_bytes is null, original_file_id is not null from jobs.resumes where id=$1`, unlinked.ID).Scan(&missing, &linked); err != nil || !missing || !linked {
		t.Fatalf("unlinked backfill: missing=%v linked=%v err=%v", missing, linked, err)
	}
	if _, _, got, ok, err := repo.ResumeFileForOwner(ctx, unlinked.ID, owner); err != nil || !ok || string(got) != string(data) {
		t.Fatalf("unlinked readback: ok=%v err=%v", ok, err)
	}

}
