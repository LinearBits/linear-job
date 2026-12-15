package resume

import (
	"context"
	"testing"
	"time"
)

// hangingFileStore never answers a delete until its context ends, like a
// storage endpoint that accepts the connection and goes silent.
type hangingFileStore struct{ *fakeFileStore }

func (s hangingFileStore) Delete(ctx context.Context, _ string) error {
	<-ctx.Done()
	return ctx.Err()
}

func TestPurgeStoredFilesRetryIsBounded(t *testing.T) {
	previous := storedFilesPurgeBudget
	storedFilesPurgeBudget = 50 * time.Millisecond
	t.Cleanup(func() { storedFilesPurgeBudget = previous })

	store := newOriginalFileFakeStore()
	files := newFakeFileStore()
	store.seed(t, files, []byte("database bytes"), []byte("stored bytes"))
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	h.SetFileStore(hangingFileStore{files})

	done := make(chan struct{})
	go func() {
		h.PurgeStoredFiles(context.Background(), ownerID)
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("PurgeStoredFiles still blocked on an unanswered storage delete")
	}
}
