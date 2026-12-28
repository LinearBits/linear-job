package employer

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"
)

const (
	submissionResumeStoragePrefix  = "private/employer-submissions/"
	submissionResumeStorageTimeout = 30 * time.Second
	submissionResumeDeleteTimeout  = 15 * time.Second
	maxSubmissionResumeBytes       = 15 << 20
)

var submissionResumeExtPattern = regexp.MustCompile(`^\.[a-z0-9]{1,8}$`)

type durableEmployerFileStore interface {
	CanReleaseDatabaseCopy() bool
}

func isDurableEmployerFileStore(store jobcontract.FileStore) bool {
	durable, ok := store.(durableEmployerFileStore)
	return store != nil && ok && durable.CanReleaseDatabaseCopy()
}

func submissionResumeExt(filename, contentType string) string {
	ext := strings.ToLower(filepath.Ext(filename))
	if submissionResumeExtPattern.MatchString(ext) {
		return ext
	}
	if mediaType, _, err := mime.ParseMediaType(contentType); err == nil {
		if exts, err := mime.ExtensionsByType(mediaType); err == nil && len(exts) > 0 &&
			submissionResumeExtPattern.MatchString(exts[0]) {
			return exts[0]
		}
	}
	return ""
}

func newSubmissionResumeStorageKey(orgID, filename, contentType string) string {
	return submissionResumeStoragePrefix + orgID + "/" + uuid.NewString() + submissionResumeExt(filename, contentType)
}

func uploadSubmissionResumeObject(
	ctx context.Context,
	store jobcontract.FileStore,
	orgID, filename, contentType string,
	data []byte,
) (key string, digest string, uploaded bool, err error) {
	sum := sha256.Sum256(data)
	digest = hex.EncodeToString(sum[:])
	if !isDurableEmployerFileStore(store) || len(data) == 0 {
		return "", digest, false, nil
	}
	key = newSubmissionResumeStorageKey(orgID, filename, contentType)
	uploadCtx, cancel := context.WithTimeout(ctx, submissionResumeStorageTimeout)
	defer cancel()
	ct := strings.TrimSpace(contentType)
	if ct == "" {
		ct = "application/octet-stream"
	}
	if _, err := store.Upload(uploadCtx, key, bytes.NewReader(data), ct); err != nil {
		return "", digest, false, fmt.Errorf("upload employer submission resume: %w", err)
	}
	return key, digest, true, nil
}

func downloadVerifiedSubmissionResume(
	ctx context.Context,
	store jobcontract.FileStore,
	key, expectedSHA string,
	expectedBytes int,
) ([]byte, error) {
	if store == nil {
		return nil, errors.New("employer submission object storage unavailable")
	}
	readCtx, cancel := context.WithTimeout(ctx, submissionResumeStorageTimeout)
	defer cancel()
	rc, err := store.Download(readCtx, key)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rc.Close() }()
	data, err := io.ReadAll(io.LimitReader(rc, maxSubmissionResumeBytes+1))
	if err != nil {
		return nil, fmt.Errorf("read employer submission resume: %w", err)
	}
	if len(data) == 0 {
		return nil, jobcontract.ErrFileNotFound
	}
	if len(data) > maxSubmissionResumeBytes {
		return nil, fmt.Errorf("employer submission resume exceeds %d bytes", maxSubmissionResumeBytes)
	}
	if expectedBytes > 0 && len(data) != expectedBytes {
		return nil, fmt.Errorf("employer submission resume size mismatch: got %d, want %d", len(data), expectedBytes)
	}
	if expectedSHA != "" {
		sum := sha256.Sum256(data)
		if hex.EncodeToString(sum[:]) != expectedSHA {
			return nil, errors.New("employer submission resume checksum mismatch")
		}
	}
	return data, nil
}

func deleteSubmissionResumeObject(ctx context.Context, store jobcontract.FileStore, key string) {
	if store == nil || key == "" {
		return
	}
	delCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), submissionResumeDeleteTimeout)
	defer cancel()
	if err := store.Delete(delCtx, key); err != nil && !errors.Is(err, jobcontract.ErrFileNotFound) {
		slog.WarnContext(ctx, "employer: failed to delete submission resume object", "key", key, "error", err)
	}
}
