package jobs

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

type fakeDurableJobsFileStore struct {
	objects map[string][]byte
	durable bool
	deleted []string
}

func (f *fakeDurableJobsFileStore) Upload(_ context.Context, key string, r io.Reader, _ string) (string, error) {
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

func (f *fakeDurableJobsFileStore) Download(_ context.Context, key string) (io.ReadCloser, error) {
	b, ok := f.objects[key]
	if !ok {
		return nil, jobcontract.ErrFileNotFound
	}
	return io.NopCloser(bytes.NewReader(b)), nil
}

func (f *fakeDurableJobsFileStore) Delete(_ context.Context, key string) error {
	f.deleted = append(f.deleted, key)
	delete(f.objects, key)
	return nil
}

func (f *fakeDurableJobsFileStore) CanReleaseDatabaseCopy() bool {
	return f.durable
}

func TestApplicantPhotoObjectLifecycle(t *testing.T) {
	t.Parallel()

	payload := []byte("fake-webp-applicant-photo")
	sum := sha256.Sum256(payload)
	wantSHA := hex.EncodeToString(sum[:])

	t.Run("non-durable store skips upload", func(t *testing.T) {
		t.Parallel()
		store := &fakeDurableJobsFileStore{durable: false}
		key, digest, uploaded, err := uploadApplicantPhotoObject(context.Background(), store, "prof-1", "image/webp", payload)
		if err != nil || uploaded || key != "" || digest != "" {
			t.Fatalf("got (%q, %q, %v, %v), want skipped", key, digest, uploaded, err)
		}
	})

	t.Run("durable store uploads, verifies checksum, and deletes", func(t *testing.T) {
		t.Parallel()
		store := &fakeDurableJobsFileStore{durable: true}
		key, digest, uploaded, err := uploadApplicantPhotoObject(context.Background(), store, "prof-1", "image/webp", payload)
		if err != nil || !uploaded {
			t.Fatalf("upload failed: uploaded=%v err=%v", uploaded, err)
		}
		if digest != wantSHA {
			t.Fatalf("digest = %q, want %q", digest, wantSHA)
		}
		if !strings.HasPrefix(key, "private/applicant-photos/prof-1/") || !strings.HasSuffix(key, ".webp") {
			t.Fatalf("unexpected key %q", key)
		}
		got, err := downloadVerifiedApplicantPhoto(context.Background(), store, key, digest, len(payload))
		if err != nil {
			t.Fatalf("download failed: %v", err)
		}
		if !bytes.Equal(got, payload) {
			t.Fatalf("got %q, want %q", got, payload)
		}

		// Tampered bytes must be rejected.
		corrupt := append([]byte(nil), payload...)
		corrupt[0] ^= 0xff
		store.objects[key] = corrupt
		if _, err := downloadVerifiedApplicantPhoto(context.Background(), store, key, digest, len(payload)); err == nil || !strings.Contains(err.Error(), "checksum mismatch") {
			t.Fatalf("err = %v, want checksum mismatch", err)
		}

		deleteApplicantPhotoObject(context.Background(), store, key)
		if _, err := downloadVerifiedApplicantPhoto(context.Background(), store, key, digest, len(payload)); !errors.Is(err, jobcontract.ErrFileNotFound) {
			t.Fatalf("after delete err = %v, want ErrFileNotFound", err)
		}
	})
}
