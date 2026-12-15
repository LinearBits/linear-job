package resume

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"strings"
)

var ErrOriginalUnavailable = errors.New("resume original unavailable")

func readVerifiedOriginal(ctx context.Context, store FileStore, file *UserFile, resumeID, ownerID string) ([]byte, error) {
	if store == nil || file == nil || file.OwnerProfileID != ownerID || file.Purpose != userFilePurposeResumeOriginal ||
		!strings.HasPrefix(file.StorageKey, "private/resumes/"+ownerID+"/"+resumeID+"/") ||
		len(file.SHA256) != 64 || file.SizeBytes <= 0 || file.SizeBytes > maxResumeFileBytes {
		return nil, ErrOriginalUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, originalFileBudget)
	defer cancel()
	body, err := store.Download(ctx, file.StorageKey)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrOriginalUnavailable, err)
	}
	defer body.Close()
	data, err := io.ReadAll(io.LimitReader(body, file.SizeBytes+1))
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrOriginalUnavailable, err)
	}
	sum := sha256.Sum256(data)
	if int64(len(data)) != file.SizeBytes || hex.EncodeToString(sum[:]) != file.SHA256 {
		return nil, ErrOriginalUnavailable
	}
	return data, nil
}

func (r *Repository) SetFileStore(store FileStore) { r.files = store }

func (r *Repository) storedResumeSource(ctx context.Context, resumeID, ownerID string) (*UserFile, []byte, error) {
	if r.files == nil {
		return nil, nil, nil
	}
	file, err := r.ResumeOriginalFileForOwner(ctx, resumeID, ownerID)
	if err != nil || file == nil {
		return file, nil, err
	}
	data, err := readVerifiedOriginal(ctx, r.files, file, resumeID, ownerID)
	return file, data, err
}
