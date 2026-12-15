package resume

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// fakeFileStore is an in-memory media store with injectable failures.
type fakeFileStore struct {
	mu          sync.Mutex
	objects     map[string][]byte
	uploadErr   error
	downloadErr error
	deleteErr   error
}

func newFakeFileStore() *fakeFileStore {
	return &fakeFileStore{objects: map[string][]byte{}}
}

func (s *fakeFileStore) Upload(_ context.Context, key string, reader io.Reader, _ string) (string, error) {
	if s.uploadErr != nil {
		return "", s.uploadErr
	}
	data, err := io.ReadAll(reader)
	if err != nil {
		return "", err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.objects[key] = data
	return "/uploads/" + key, nil
}

func (s *fakeFileStore) Download(_ context.Context, key string) (io.ReadCloser, error) {
	if s.downloadErr != nil {
		return nil, s.downloadErr
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	data, ok := s.objects[key]
	if !ok {
		return nil, fmt.Errorf("open %s: %w", key, jobcontract.ErrFileNotFound)
	}
	return io.NopCloser(strings.NewReader(string(data))), nil
}

func (s *fakeFileStore) Delete(_ context.Context, key string) error {
	if s.deleteErr != nil {
		return s.deleteErr
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.objects, key)
	return nil
}

func (s *fakeFileStore) keys() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]string, 0, len(s.objects))
	for key := range s.objects {
		out = append(out, key)
	}
	return out
}

// originalFileFakeStore adds the public.user_files index to the ingestion fake.
type originalFileFakeStore struct {
	*ingestionFakeStore
	fmu       sync.Mutex
	files     map[string]UserFile // by id
	links     map[string]string   // résumé id -> file id
	nextID    int
	attachErr error
	deletedAt *time.Time // guarded by mu, like current
}

var _ originalFileStore = (*originalFileFakeStore)(nil)

func newOriginalFileFakeStore() *originalFileFakeStore {
	return &originalFileFakeStore{
		ingestionFakeStore: newIngestionFakeStore(&fakeStore{}),
		files:              map[string]UserFile{},
		links:              map[string]string{},
	}
}

func (s *originalFileFakeStore) resumeExists(resumeID, ownerID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.current.ID == resumeID && s.current.OwnerProfileID == ownerID && s.deletedAt == nil
}

func (s *originalFileFakeStore) AttachResumeOriginalFile(
	_ context.Context, resumeID, ownerID string, file UserFile,
) ([]string, bool, error) {
	if s.attachErr != nil {
		return nil, false, s.attachErr
	}
	if !s.resumeExists(resumeID, ownerID) {
		return nil, false, nil
	}
	s.fmu.Lock()
	defer s.fmu.Unlock()
	fileID := ""
	for id, existing := range s.files {
		if existing.StorageKey == file.StorageKey {
			fileID = id
		}
	}
	if fileID == "" {
		s.nextID++
		fileID = fmt.Sprintf("file-%d", s.nextID)
	}
	file.ID = fileID
	file.OwnerProfileID = ownerID
	s.files[fileID] = file
	var replaced []string
	if previous, ok := s.links[resumeID]; ok && previous != fileID {
		replaced = append(replaced, s.files[previous].StorageKey)
		delete(s.files, previous)
	}
	s.links[resumeID] = fileID
	return replaced, true, nil
}

func (s *originalFileFakeStore) ResumeOriginalFileForOwner(_ context.Context, resumeID, ownerID string) (*UserFile, error) {
	if !s.resumeExists(resumeID, ownerID) {
		return nil, nil
	}
	s.fmu.Lock()
	defer s.fmu.Unlock()
	file, ok := s.files[s.links[resumeID]]
	if !ok || file.OwnerProfileID != ownerID {
		return nil, nil
	}
	return &file, nil
}

func (s *originalFileFakeStore) DeleteUserFile(_ context.Context, fileID, ownerID string) error {
	s.fmu.Lock()
	defer s.fmu.Unlock()
	if file, ok := s.files[fileID]; ok && file.OwnerProfileID == ownerID {
		delete(s.files, fileID)
		for resumeID, linked := range s.links {
			if linked == fileID {
				delete(s.links, resumeID)
			}
		}
	}
	return nil
}

func (s *originalFileFakeStore) UserFileKeysForOwner(_ context.Context, ownerID string) ([]string, error) {
	s.fmu.Lock()
	defer s.fmu.Unlock()
	var keys []string
	for _, file := range s.files {
		if file.OwnerProfileID == ownerID {
			keys = append(keys, file.StorageKey)
		}
	}
	return keys, nil
}

// DeleteResume soft-deletes the résumé: it stays linked to its original until
// the purge removes it.
func (s *originalFileFakeStore) DeleteResume(_ context.Context, id, ownerID string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.current.ID != id || s.current.OwnerProfileID != ownerID || s.deletedAt != nil {
		return false, nil
	}
	at := time.Now().UTC()
	s.deletedAt = &at
	return true, nil
}

// PurgeDeletedResumes drops the résumé once its deletion is old enough; the
// index row outlives it (on delete set null).
func (s *originalFileFakeStore) PurgeDeletedResumes(_ context.Context, deletedBefore time.Time, _ int) (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.deletedAt == nil || s.deletedAt.After(deletedBefore) {
		return 0, nil
	}
	id := s.current.ID
	s.current = Resume{}
	s.sourceData = nil
	s.deletedAt = nil
	s.fmu.Lock()
	delete(s.links, id)
	s.fmu.Unlock()
	return 1, nil
}

func (s *originalFileFakeStore) OrphanedOriginalFilesAfter(_ context.Context, _ time.Time, after string, limit int) ([]UserFile, error) {
	s.fmu.Lock()
	defer s.fmu.Unlock()
	linked := map[string]bool{}
	for _, fileID := range s.links {
		linked[fileID] = true
	}
	var out []UserFile
	for id, file := range s.files {
		if !linked[id] && id > after {
			out = append(out, file)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

func (s *originalFileFakeStore) PurgeOrphanedOriginal(ctx context.Context, fileID string, _ time.Time, remove func(context.Context, string) error) (bool, error) {
	s.fmu.Lock()
	defer s.fmu.Unlock()
	for _, linked := range s.links {
		if linked == fileID {
			return false, nil
		}
	}
	file, ok := s.files[fileID]
	if ok {
		if err := remove(ctx, file.StorageKey); err != nil && !errors.Is(err, jobcontract.ErrFileNotFound) {
			return false, err
		}
	}
	delete(s.files, fileID)
	return ok, nil
}

func (s *originalFileFakeStore) fileRows() []UserFile {
	s.fmu.Lock()
	defer s.fmu.Unlock()
	out := make([]UserFile, 0, len(s.files))
	for _, file := range s.files {
		out = append(out, file)
	}
	return out
}

// seed stores a résumé with a database copy and a linked stored original.
func (s *originalFileFakeStore) seed(t *testing.T, files *fakeFileStore, dbBytes, storedBytes []byte) UserFile {
	t.Helper()
	s.mu.Lock()
	s.current = Resume{ID: "resume-1", OwnerProfileID: ownerID}
	s.sourceOwner = ownerID
	s.sourceFilename = "db-name.pdf"
	s.sourceContentType = "application/pdf"
	s.sourceData = dbBytes
	s.mu.Unlock()
	sum := sha256.Sum256(storedBytes)
	file := UserFile{
		SHA256: hex.EncodeToString(sum[:]), Purpose: userFilePurposeResumeOriginal,
		StorageKey: "private/resumes/" + ownerID + "/resume-1/abc.docx", FileName: "Jane CV.docx",
		ContentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
		SizeBytes:   int64(len(storedBytes)),
	}
	if _, found, err := s.AttachResumeOriginalFile(context.Background(), "resume-1", ownerID, file); err != nil || !found {
		t.Fatalf("seed attach: found=%v err=%v", found, err)
	}
	files.objects[file.StorageKey] = storedBytes
	rows := s.fileRows()
	return rows[0]
}

func freeUploader(t *testing.T) *jobcontract.Profile {
	t.Helper()
	// Free + no Python client → a synchronous basic draft, no background work.
	t.Setenv("BILLING_DEV_UNLOCK", "")
	return &jobcontract.Profile{ID: ownerID, PlanID: "free"}
}

func TestUploadKeepsOriginalInStorageAndLinksIt(t *testing.T) {
	store := newOriginalFileFakeStore()
	files := newFakeFileStore()
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: freeUploader(t)}, nil)
	h.SetFileStore(files)

	data := []byte("Jane Doe\nSummary\nPlatform engineer\nSkills\nGo, PostgreSQL")
	rec := serve(t, h, multipartResumeRequest(t, "Jane CV.txt", "text/plain", data))
	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201 (body=%s)", rec.Code, rec.Body.String())
	}
	sum := sha256.Sum256(data)
	wantKey := "private/resumes/" + ownerID + "/resume-1/" + hex.EncodeToString(sum[:]) + ".txt"
	if keys := files.keys(); len(keys) != 1 || keys[0] != wantKey {
		t.Fatalf("stored keys = %v, want [%s]", keys, wantKey)
	}
	if got := string(files.objects[wantKey]); got != string(data) {
		t.Fatalf("stored bytes = %q", got)
	}
	rows := store.fileRows()
	if len(rows) != 1 {
		t.Fatalf("user_files rows = %d, want 1", len(rows))
	}
	row := rows[0]
	if row.StorageKey != wantKey || row.FileName != "Jane CV.txt" || row.ContentType != "text/plain" ||
		row.SizeBytes != int64(len(data)) || row.SHA256 != hex.EncodeToString(sum[:]) ||
		row.Purpose != userFilePurposeResumeOriginal || row.OwnerProfileID != ownerID {
		t.Fatalf("user_files row = %+v", row)
	}
	if store.links["resume-1"] != row.ID {
		t.Fatalf("résumé not linked to its stored original: links=%v", store.links)
	}
	if snap := store.snapshot(); string(snap.sourceData) != string(data) {
		t.Fatal("the database copy must still be kept")
	}
}

func TestUploadSurvivesStorageFailure(t *testing.T) {
	store := newOriginalFileFakeStore()
	files := newFakeFileStore()
	files.uploadErr = errors.New("bucket unreachable")
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: freeUploader(t)}, nil)
	h.SetFileStore(files)

	data := []byte("Jane Doe\nSummary\nPlatform engineer")
	rec := serve(t, h, multipartResumeRequest(t, "resume.txt", "text/plain", data))
	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201 despite the storage failure (body=%s)", rec.Code, rec.Body.String())
	}
	if rows := store.fileRows(); len(rows) != 0 {
		t.Fatalf("user_files rows = %v, want none", rows)
	}
	if snap := store.snapshot(); string(snap.sourceData) != string(data) {
		t.Fatal("upload lost the database copy")
	}

	// And the source still downloads, from the database.
	dl := serve(t, h, httptest.NewRequest(http.MethodGet, "/api/resumes/resume-1/source", nil))
	if dl.Code != http.StatusOK || dl.Body.String() != string(data) {
		t.Fatalf("download status=%d body=%q", dl.Code, dl.Body.String())
	}
}

func TestUploadRemovesObjectItCouldNotIndex(t *testing.T) {
	store := newOriginalFileFakeStore()
	store.attachErr = errors.New("insert failed")
	files := newFakeFileStore()
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: freeUploader(t)}, nil)
	h.SetFileStore(files)

	rec := serve(t, h, multipartResumeRequest(t, "resume.txt", "text/plain", []byte("Jane Doe\nSummary\nEngineer")))
	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201 (body=%s)", rec.Code, rec.Body.String())
	}
	if keys := files.keys(); len(keys) != 0 {
		t.Fatalf("unindexed object left in storage: %v", keys)
	}
}

func TestUploadWithoutFileStoreKeepsDatabaseOnly(t *testing.T) {
	store := newOriginalFileFakeStore()
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: freeUploader(t)}, nil)

	rec := serve(t, h, multipartResumeRequest(t, "resume.txt", "text/plain", []byte("Jane Doe\nSummary\nEngineer")))
	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201 (body=%s)", rec.Code, rec.Body.String())
	}
	if rows := store.fileRows(); len(rows) != 0 {
		t.Fatalf("user_files rows = %v without a store", rows)
	}
}

func TestStoringAgainReplacesThePreviousOriginal(t *testing.T) {
	store := newOriginalFileFakeStore()
	store.current = Resume{ID: "resume-1", OwnerProfileID: ownerID}
	files := newFakeFileStore()
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	h.SetFileStore(files)

	ctx := context.Background()
	h.storeOriginalFile(ctx, ownerID, "resume-1", "old.pdf", "application/pdf", []byte("%PDF-old"))
	h.storeOriginalFile(ctx, ownerID, "resume-1", "new.pdf", "application/pdf", []byte("%PDF-new"))

	keys := files.keys()
	if len(keys) != 1 || string(files.objects[keys[0]]) != "%PDF-new" {
		t.Fatalf("stored objects = %v, want only the replacement", keys)
	}
	rows := store.fileRows()
	if len(rows) != 1 || rows[0].FileName != "new.pdf" || rows[0].StorageKey != keys[0] {
		t.Fatalf("user_files rows = %+v, want only the replacement", rows)
	}
	if !strings.HasSuffix(keys[0], ".pdf") || !strings.HasPrefix(keys[0], "private/resumes/owner-1/resume-1/") {
		t.Fatalf("key = %q", keys[0])
	}

	// The same bytes again land on the same key and row.
	h.storeOriginalFile(ctx, ownerID, "resume-1", "new.pdf", "application/pdf", []byte("%PDF-new"))
	if got := store.fileRows(); len(got) != 1 || got[0].ID != rows[0].ID {
		t.Fatalf("re-storing identical bytes made rows %+v", got)
	}
	if len(files.keys()) != 1 {
		t.Fatalf("re-storing identical bytes made objects %v", files.keys())
	}
}

func TestSourceDownloadPrefersStoredOriginal(t *testing.T) {
	store := newOriginalFileFakeStore()
	files := newFakeFileStore()
	file := store.seed(t, files, []byte("database bytes"), []byte("stored bytes"))
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	h.SetFileStore(files)

	rec := serve(t, h, httptest.NewRequest(http.MethodGet, "/api/resumes/resume-1/source", nil))
	if rec.Code != http.StatusOK || rec.Body.String() != "stored bytes" {
		t.Fatalf("status=%d body=%q, want the stored original", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("Content-Type"); got != file.ContentType {
		t.Fatalf("Content-Type = %q", got)
	}
	if got := rec.Header().Get("Content-Disposition"); !strings.Contains(got, `filename="Jane CV.docx"`) || !strings.HasPrefix(got, "attachment") {
		t.Fatalf("Content-Disposition = %q", got)
	}
	if got := rec.Header().Get("Cache-Control"); got != "private, no-store" {
		t.Fatalf("Cache-Control = %q", got)
	}

	other := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(otherID)}, nil)
	other.SetFileStore(files)
	denied := serve(t, other, httptest.NewRequest(http.MethodGet, "/api/resumes/resume-1/source", nil))
	if denied.Code != http.StatusNotFound {
		t.Fatalf("non-owner status=%d, want 404", denied.Code)
	}
}

func TestSourceDownloadFallsBackToDatabase(t *testing.T) {
	for name, setup := range map[string]func(*fakeFileStore, UserFile){
		"corrupt object":      func(f *fakeFileStore, file UserFile) { f.objects[file.StorageKey] = []byte("broken bytes") },
		"object missing":      func(f *fakeFileStore, file UserFile) { delete(f.objects, file.StorageKey) },
		"storage unavailable": func(f *fakeFileStore, _ UserFile) { f.downloadErr = errors.New("bucket down") },
	} {
		t.Run(name, func(t *testing.T) {
			store := newOriginalFileFakeStore()
			files := newFakeFileStore()
			file := store.seed(t, files, []byte("database bytes"), []byte("stored bytes"))
			setup(files, file)
			h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
			h.SetFileStore(files)

			rec := serve(t, h, httptest.NewRequest(http.MethodGet, "/api/resumes/resume-1/source", nil))
			if rec.Code != http.StatusOK || rec.Body.String() != "database bytes" {
				t.Fatalf("status=%d body=%q, want the database copy", rec.Code, rec.Body.String())
			}
			if got := rec.Header().Get("Content-Disposition"); !strings.Contains(got, "filename=db-name.pdf") {
				t.Fatalf("Content-Disposition = %q", got)
			}
		})
	}
}

func TestDeleteKeepsStoredOriginalUntilThePurge(t *testing.T) {
	store := newOriginalFileFakeStore()
	files := newFakeFileStore()
	store.seed(t, files, []byte("database bytes"), []byte("stored bytes"))
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	h.SetFileStore(files)

	rec := serve(t, h, httptest.NewRequest(http.MethodDelete, "/api/resumes/resume-1", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), `"restorableUntil"`) {
		t.Fatalf("delete answered %s, want when the restore window closes", rec.Body.String())
	}
	// Restorable: the file and its index row stay.
	if len(files.keys()) != 1 || len(store.fileRows()) != 1 {
		t.Fatalf("a deleted résumé lost its stored original before the purge: objects=%v rows=%+v",
			files.keys(), store.fileRows())
	}
	h.purgeDeletedResumes(context.Background(), time.Now().UTC())
	if len(files.keys()) != 1 || len(store.fileRows()) != 1 {
		t.Fatal("the purge removed a résumé still inside its restore window")
	}

	h.purgeDeletedResumes(context.Background(), time.Now().UTC().Add(deletedResumeRetention+time.Minute))
	if keys := files.keys(); len(keys) != 0 {
		t.Fatalf("stored objects left after the purge: %v", keys)
	}
	if rows := store.fileRows(); len(rows) != 0 {
		t.Fatalf("user_files rows left after the purge: %+v", rows)
	}
}

func TestPurgeKeepsIndexRowWhenObjectDeleteFails(t *testing.T) {
	store := newOriginalFileFakeStore()
	files := newFakeFileStore()
	store.seed(t, files, []byte("database bytes"), []byte("stored bytes"))
	files.deleteErr = errors.New("bucket down")
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	h.SetFileStore(files)

	rec := serve(t, h, httptest.NewRequest(http.MethodDelete, "/api/resumes/resume-1", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	h.purgeDeletedResumes(context.Background(), time.Now().UTC().Add(deletedResumeRetention+time.Minute))
	if rows := store.fileRows(); len(rows) != 1 {
		t.Fatalf("user_files rows = %+v, want the row kept for the next pass and erasure to find", rows)
	}
	files.deleteErr = nil
	h.purgeDeletedResumes(context.Background(), time.Now().UTC().Add(deletedResumeRetention+2*time.Minute))
	if rows := store.fileRows(); len(rows) != 0 || len(files.keys()) != 0 {
		t.Fatalf("the next pass left rows=%+v objects=%v", rows, files.keys())
	}
}

func TestDeleteByAnotherMemberLeavesStoredOriginal(t *testing.T) {
	store := newOriginalFileFakeStore()
	files := newFakeFileStore()
	store.seed(t, files, []byte("database bytes"), []byte("stored bytes"))
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(otherID)}, nil)
	h.SetFileStore(files)

	rec := serve(t, h, httptest.NewRequest(http.MethodDelete, "/api/resumes/resume-1", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status=%d, want 404", rec.Code)
	}
	if len(files.keys()) != 1 || len(store.fileRows()) != 1 {
		t.Fatal("a non-owner delete touched the stored original")
	}
}

func TestPurgeStoredFilesDeletesEveryObject(t *testing.T) {
	store := newOriginalFileFakeStore()
	files := newFakeFileStore()
	store.seed(t, files, []byte("database bytes"), []byte("stored bytes"))
	files.objects["private/resumes/other-1/r/x.pdf"] = []byte("someone else's")
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	h.SetFileStore(files)

	h.PurgeStoredFiles(context.Background(), ownerID)
	if keys := files.keys(); len(keys) != 1 || keys[0] != "private/resumes/other-1/r/x.pdf" {
		t.Fatalf("objects after purge = %v, want only the other member's", keys)
	}
}

func TestOriginalFileKeyIsPrivateAndTyped(t *testing.T) {
	cases := []struct {
		filename, contentType, wantSuffix string
	}{
		{"CV.PDF", "application/pdf", "/d.pdf"},
		{"cv.docx", "application/octet-stream", "/d.docx"},
		{"no-extension", "application/pdf", "/d.pdf"},
		{"weird.p/df", "", "/d"},
	}
	for _, tc := range cases {
		key := originalFileKey("o", "r", "d", tc.filename, tc.contentType)
		if !strings.HasPrefix(key, "private/resumes/o/r/") || !strings.HasSuffix(key, tc.wantSuffix) {
			t.Errorf("originalFileKey(%q, %q) = %q, want suffix %q", tc.filename, tc.contentType, key, tc.wantSuffix)
		}
	}
}
