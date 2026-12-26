package employer

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"strings"
	"testing"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

type fakeEmployerFileStore struct {
	objects map[string][]byte
	durable bool
	deleted []string
}

func (f *fakeEmployerFileStore) Upload(_ context.Context, key string, r io.Reader, _ string) (string, error) {
	b, err := io.ReadAll(r)
	if err != nil {
		return "", err
	}
	if f.objects == nil {
		f.objects = map[string][]byte{}
	}
	f.objects[key] = b
	return "/" + key, nil
}

func (f *fakeEmployerFileStore) Download(_ context.Context, key string) (io.ReadCloser, error) {
	b, ok := f.objects[key]
	if !ok {
		return nil, jobcontract.ErrFileNotFound
	}
	return io.NopCloser(bytes.NewReader(b)), nil
}

func (f *fakeEmployerFileStore) Delete(_ context.Context, key string) error {
	f.deleted = append(f.deleted, key)
	delete(f.objects, key)
	return nil
}

func (f *fakeEmployerFileStore) CanReleaseDatabaseCopy() bool {
	return f.durable
}

func TestSubmissionResumeObjectLifecycle(t *testing.T) {
	t.Parallel()

	pdf := []byte("%PDF-1.7 candidate submission resume")
	sum := sha256.Sum256(pdf)
	wantSHA := hex.EncodeToString(sum[:])

	t.Run("non-durable store returns digest without uploading", func(t *testing.T) {
		t.Parallel()
		store := &fakeEmployerFileStore{durable: false}
		key, digest, uploaded, err := uploadSubmissionResumeObject(context.Background(), store, "org-1", "cv.pdf", "application/pdf", pdf)
		if err != nil || uploaded || key != "" || digest != wantSHA {
			t.Fatalf("got (%q, %q, %v, %v)", key, digest, uploaded, err)
		}
	})

	t.Run("durable store uploads, isolates submissions, verifies sha256, and deletes", func(t *testing.T) {
		t.Parallel()
		store := &fakeEmployerFileStore{durable: true}
		key1, digest1, uploaded, err := uploadSubmissionResumeObject(context.Background(), store, "org-1", "cv.pdf", "application/pdf", pdf)
		if err != nil || !uploaded || digest1 != wantSHA {
			t.Fatalf("upload 1 failed: key=%q digest=%q uploaded=%v err=%v", key1, digest1, uploaded, err)
		}
		key2, _, uploaded, err := uploadSubmissionResumeObject(context.Background(), store, "org-1", "cv.pdf", "application/pdf", pdf)
		if err != nil || !uploaded {
			t.Fatalf("upload 2 failed: uploaded=%v err=%v", uploaded, err)
		}
		if key1 == key2 {
			t.Fatalf("separate submissions must use distinct keys, both got %q", key1)
		}
		if !strings.HasPrefix(key1, "private/employer-submissions/org-1/") || !strings.HasSuffix(key1, ".pdf") {
			t.Fatalf("unexpected key %q", key1)
		}
		got, err := downloadVerifiedSubmissionResume(context.Background(), store, key1, digest1, len(pdf))
		if err != nil {
			t.Fatalf("download failed: %v", err)
		}
		if !bytes.Equal(got, pdf) {
			t.Fatalf("got %q, want %q", got, pdf)
		}

		// Corrupted bytes must be rejected.
		corrupt := append([]byte(nil), pdf...)
		corrupt[0] ^= 0xff
		store.objects[key1] = corrupt
		if _, err := downloadVerifiedSubmissionResume(context.Background(), store, key1, digest1, len(pdf)); err == nil || !strings.Contains(err.Error(), "checksum mismatch") {
			t.Fatalf("err = %v, want checksum mismatch", err)
		}

		deleteSubmissionResumeObject(context.Background(), store, key1)
		if _, err := downloadVerifiedSubmissionResume(context.Background(), store, key1, digest1, len(pdf)); !errors.Is(err, jobcontract.ErrFileNotFound) {
			t.Fatalf("after delete err = %v, want ErrFileNotFound", err)
		}
		// Deleting submission 1 must not touch submission 2.
		if _, err := downloadVerifiedSubmissionResume(context.Background(), store, key2, digest1, len(pdf)); err != nil {
			t.Fatalf("key2 should remain readable, got %v", err)
		}
	})
}
