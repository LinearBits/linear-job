package jobs

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

const (
	applicantPhotoStoragePrefix  = "private/applicant-photos/"
	applicantPhotoStorageTimeout = 30 * time.Second
	applicantPhotoDeleteTimeout  = 15 * time.Second
)

type durableJobsFileStore interface {
	CanReleaseDatabaseCopy() bool
}

func isDurableJobsFileStore(store jobcontract.FileStore) bool {
	durable, ok := store.(durableJobsFileStore)
	return store != nil && ok && durable.CanReleaseDatabaseCopy()
}

func applicantPhotoStorageKey(profileID, digest, contentType string) string {
	ext := photoExtensions[contentType]
	if ext == "" {
		return ""
	}
	return applicantPhotoStoragePrefix + profileID + "/" + digest + "." + ext
}

func uploadApplicantPhotoObject(
	ctx context.Context,
	store jobcontract.FileStore,
	profileID, contentType string,
	data []byte,
) (key string, digest string, uploaded bool, err error) {
	if !isDurableJobsFileStore(store) || len(data) == 0 {
		return "", "", false, nil
	}
	sum := sha256.Sum256(data)
	digest = hex.EncodeToString(sum[:])
	key = applicantPhotoStorageKey(profileID, digest, contentType)
	if key == "" {
		return "", "", false, fmt.Errorf("unsupported applicant photo content type %q", contentType)
	}
	uploadCtx, cancel := context.WithTimeout(ctx, applicantPhotoStorageTimeout)
	defer cancel()
	if _, err := store.Upload(uploadCtx, key, bytes.NewReader(data), contentType); err != nil {
		return "", "", false, fmt.Errorf("upload applicant photo: %w", err)
	}
	return key, digest, true, nil
}

func downloadVerifiedApplicantPhoto(
	ctx context.Context,
	store jobcontract.FileStore,
	key, expectedSHA string,
	expectedBytes int,
) ([]byte, error) {
	if store == nil {
		return nil, errors.New("applicant photo object storage unavailable")
	}
	readCtx, cancel := context.WithTimeout(ctx, applicantPhotoStorageTimeout)
	defer cancel()
	rc, err := store.Download(readCtx, key)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rc.Close() }()
	data, err := io.ReadAll(io.LimitReader(rc, maxApplicantPhotoBytes+1))
	if err != nil {
		return nil, fmt.Errorf("read applicant photo object: %w", err)
	}
	if len(data) == 0 {
		return nil, jobcontract.ErrFileNotFound
	}
	if len(data) > maxApplicantPhotoBytes {
		return nil, fmt.Errorf("applicant photo object exceeds %d bytes", maxApplicantPhotoBytes)
	}
	if expectedBytes > 0 && len(data) != expectedBytes {
		return nil, fmt.Errorf("applicant photo size mismatch: got %d, want %d", len(data), expectedBytes)
	}
	if expectedSHA != "" {
		sum := sha256.Sum256(data)
		if hex.EncodeToString(sum[:]) != expectedSHA {
			return nil, errors.New("applicant photo checksum mismatch")
		}
	}
	return data, nil
}

func deleteApplicantPhotoObject(ctx context.Context, store jobcontract.FileStore, key string) {
	if store == nil || key == "" {
		return
	}
	delCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), applicantPhotoDeleteTimeout)
	defer cancel()
	if err := store.Delete(delCtx, key); err != nil && !errors.Is(err, jobcontract.ErrFileNotFound) {
		slog.WarnContext(ctx, "jobs: failed to delete applicant photo object", "key", key, "error", err)
	}
}
