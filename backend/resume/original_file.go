package resume

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	storage "github.com/LinearBits/linear-bits/shared/jobcontract"
)

// Original résumé files in media storage.
//
// Uploads first keep a database fallback and a private, indexed object. With
// RESUME_OBJECT_STORAGE_PRIMARY enabled on durable storage, read-back checksum
// verification allows releasing the matching database bytes. All source readers
// resolve private objects and retain legacy database fallback support.

// originalFileBudget bounds each storage call made for one résumé, detached from
// the request so a client that hangs up mid-upload still leaves an indexed file.
const originalFileBudget = 30 * time.Second

// storedFilesPurgeBudget bounds each purge pass inside account closure's 60 s
// budget, as closureStorageRevokeBudget does for storage grants. A var so tests
// can shorten it.
var storedFilesPurgeBudget = 15 * time.Second

// FileStore is the slice of media storage (storage.Storage) résumés use.
type FileStore interface {
	Upload(ctx context.Context, key string, reader io.Reader, contentType string) (string, error)
	Download(ctx context.Context, key string) (io.ReadCloser, error)
	Delete(ctx context.Context, key string) error
}

// UserFile is one identity.user_files row.
type UserFile struct {
	ID             string
	OwnerProfileID string
	Purpose        string
	StorageKey     string
	FileName       string
	ContentType    string
	SizeBytes      int64
	SHA256         string
}

// originalFileStore is the persistence for stored originals, asserted on the
// handler's repo like resumeSourceStore.
type originalFileStore interface {
	AttachResumeOriginalFile(ctx context.Context, resumeID, ownerID string, file UserFile) (replacedKeys []string, found bool, err error)
	ResumeOriginalFileForOwner(ctx context.Context, resumeID, ownerID string) (*UserFile, error)
	DeleteUserFile(ctx context.Context, fileID, ownerID string) error
	UserFileKeysForOwner(ctx context.Context, ownerID string) ([]string, error)
}

// SetFileStore wires the media store that keeps original résumé files. Nil
// disables object access; only retained database copies can then be read.
func (h *Handler) SetFileStore(store FileStore) {
	if h != nil {
		h.files = store
		if repo, ok := h.repo.(interface{ SetFileStore(FileStore) }); ok {
			repo.SetFileStore(store)
		}
	}
}

func (h *Handler) originalFiles() (FileStore, originalFileStore, bool) {
	if h == nil || h.files == nil {
		return nil, nil, false
	}
	repo, ok := h.repo.(originalFileStore)
	return h.files, repo, ok
}

var originalFileExtPattern = regexp.MustCompile(`^\.[a-z0-9]{1,8}$`)

// originalFileKey is the private object key for a résumé's original:
// private/resumes/{owner}/{résumé}/{sha256}{ext}. Never under public/, which the
// media routes serve without a session.
func originalFileKey(ownerID, resumeID, digest, filename, contentType string) string {
	ext := strings.ToLower(filepath.Ext(filename))
	if !originalFileExtPattern.MatchString(ext) {
		ext = ""
		if mediaType, _, err := mime.ParseMediaType(contentType); err == nil {
			if exts, err := mime.ExtensionsByType(mediaType); err == nil && len(exts) > 0 &&
				originalFileExtPattern.MatchString(exts[0]) {
				ext = exts[0]
			}
		}
	}
	return "private/resumes/" + ownerID + "/" + resumeID + "/" + digest + ext
}

// storeOriginalFile keeps an uploaded source in media storage and links it to
// the résumé. Best effort: any failure is logged and the database copy serves.
func (h *Handler) storeOriginalFile(ctx context.Context, ownerID, resumeID, filename, contentType string, data []byte) {
	store, repo, ok := h.originalFiles()
	if !ok || resumeID == "" || len(data) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), originalFileBudget)
	defer cancel()
	sum := sha256.Sum256(data)
	digest := hex.EncodeToString(sum[:])
	key := originalFileKey(ownerID, resumeID, digest, filename, contentType)
	if _, err := store.Upload(ctx, key, bytes.NewReader(data), contentType); err != nil {
		slog.WarnContext(ctx, "resume: original file not stored; the database copy serves it",
			"resume", resumeID, "error", err)
		return
	}
	replaced, found, err := repo.AttachResumeOriginalFile(ctx, resumeID, ownerID, UserFile{
		OwnerProfileID: ownerID, Purpose: userFilePurposeResumeOriginal, StorageKey: key,
		FileName: filename, ContentType: contentType, SizeBytes: int64(len(data)), SHA256: digest,
	})
	if err != nil || !found {
		if err != nil {
			slog.WarnContext(ctx, "resume: original file stored but not indexed; removing it",
				"resume", resumeID, "error", err)
		}
		deleteStoredObject(ctx, store, key)
		return
	}
	h.compactOriginal(ctx, resumeID, ownerID)
	for _, old := range replaced {
		if old != key {
			deleteStoredObject(ctx, store, old)
		}
	}
}

// serveStoredOriginal verifies and returns the résumé's stored original. It reports false,
// having written nothing, when there is none or it cannot be read, so the
// caller falls back to the database bytes.
func (h *Handler) serveStoredOriginal(w http.ResponseWriter, r *http.Request, resumeID, ownerID string) bool {
	store, repo, ok := h.originalFiles()
	if !ok {
		return false
	}
	ctx := r.Context()
	file, err := repo.ResumeOriginalFileForOwner(ctx, resumeID, ownerID)
	if err != nil {
		slog.WarnContext(r.Context(), "resume: stored original lookup failed; serving the database copy",
			"resume", resumeID, "error", err)
		return false
	}
	if file == nil || file.StorageKey == "" {
		return false
	}
	data, err := readVerifiedOriginal(ctx, store, file, resumeID, ownerID)
	if err != nil {
		slog.WarnContext(r.Context(), "resume: stored original verification failed; serving the database copy", "resume", resumeID, "error", err)
		return false
	}
	writeResumeSourceHeaders(w, file.FileName, file.ContentType)
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data) //nolint:gosec // G705: binary attachment download with explicit Content-Type and nosniff.
	return true
}

// writeResumeSourceHeaders sets the download headers for an original source.
func writeResumeSourceHeaders(w http.ResponseWriter, filename, contentType string) {
	if filename == "" {
		filename = "resume-source"
	}
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": filename}))
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
}

// PurgeStoredFiles deletes every object ownerID keeps in media storage. Account
// erasure calls it before the erasure plan deletes the identity.user_files rows
// that name them. Best effort, like revoking storage grants: a failure is
// logged and never blocks the erasure.
func (h *Handler) PurgeStoredFiles(ctx context.Context, ownerID string) {
	store, repo, ok := h.originalFiles()
	if !ok || ownerID == "" {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, storedFilesPurgeBudget)
	defer cancel()
	keys, err := repo.UserFileKeysForOwner(ctx, ownerID)
	if err != nil {
		slog.WarnContext(ctx, "resume: stored files not listed for erasure", "profile", ownerID, "error", err)
		return
	}
	var left []string
	for _, key := range keys {
		if !deleteStoredObject(ctx, store, key) {
			left = append(left, key)
		}
	}
	// One more try for what failed (a timeout, a throttled request): the rows
	// naming these objects go with the erasure, so a miss here is a file the
	// account no longer owns. Whatever is still left is logged as an error
	// for an operator to remove by hand.
	// The retry is detached from the first pass's spent deadline but gets its
	// own: context.WithoutCancel alone dropped the deadline too, so a storage
	// call that never answers held account closure open indefinitely.
	retryCtx, retryCancel := context.WithTimeout(context.WithoutCancel(ctx), storedFilesPurgeBudget)
	defer retryCancel()
	var still []string
	for _, key := range left {
		if !deleteStoredObject(retryCtx, store, key) {
			still = append(still, key)
		}
	}
	if len(still) > 0 {
		slog.ErrorContext(ctx, "resume: stored files left in media storage after erasure", "profile", ownerID, "count", len(still), "keys", still)
	}
}

func deleteStoredObject(ctx context.Context, store FileStore, key string) bool {
	if err := store.Delete(ctx, key); err != nil && !errors.Is(err, storage.ErrFileNotFound) {
		slog.WarnContext(ctx, "resume: stored object not deleted", "error", err)
		return false
	}
	return true
}
