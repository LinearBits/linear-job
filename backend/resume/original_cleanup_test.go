package resume

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"
)

type oneFailedDelete struct {
	*fakeFileStore
	failedKey string
}

func (s oneFailedDelete) Delete(ctx context.Context, key string) error {
	if key == s.failedKey {
		return errors.New("one object unavailable")
	}
	return s.fakeFileStore.Delete(ctx, key)
}

func TestOriginalCleanupDrainsMultiplePagesPastFailures(t *testing.T) {
	repo := newOriginalFileFakeStore()
	files := newFakeFileStore()
	for i := 0; i < 350; i++ {
		id := fmt.Sprintf("file-%04d", i)
		key := "private/resumes/owner/resume/" + id
		repo.files[id] = UserFile{ID: id, StorageKey: key}
		files.objects[key] = []byte("source")
	}
	failed := repo.files["file-0000"].StorageKey
	h := &Handler{repo: repo, files: oneFailedDelete{files, failed}}
	h.purgeDeletedResumes(context.Background(), time.Now())
	if rows := repo.fileRows(); len(rows) != 1 || rows[0].ID != "file-0000" {
		t.Fatalf("cleanup stopped at a page or retried a failed row: %d retained", len(rows))
	}
	if keys := files.keys(); len(keys) != 1 || keys[0] != failed {
		t.Fatalf("objects retained: %v", keys)
	}
	h.files = files
	h.purgeDeletedResumes(context.Background(), time.Now())
	if len(repo.fileRows()) != 0 || len(files.keys()) != 0 {
		t.Fatal("failed object was not retried on the next pass")
	}
}

type deadlinePurgeStore struct{ *originalFileFakeStore }

func (deadlinePurgeStore) PurgeDeletedResumes(ctx context.Context, _ time.Time, _ int) (int64, error) {
	<-ctx.Done()
	return 0, ctx.Err()
}

func TestOriginalCleanupHasItsOwnTimeBudget(t *testing.T) {
	previous := deletedResumePurgeBudget
	deletedResumePurgeBudget = 20 * time.Millisecond
	t.Cleanup(func() { deletedResumePurgeBudget = previous })
	repo := newOriginalFileFakeStore()
	files := newFakeFileStore()
	key := "private/resumes/owner/resume/source"
	repo.files["file-1"] = UserFile{ID: "file-1", StorageKey: key}
	files.objects[key] = []byte("source")
	h := &Handler{repo: deadlinePurgeStore{repo}, files: files}
	h.purgeDeletedResumes(context.Background(), time.Now())
	if len(files.keys()) != 0 {
		t.Fatal("database purge timeout starved object cleanup")
	}
}
