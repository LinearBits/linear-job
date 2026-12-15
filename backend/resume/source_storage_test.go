package resume

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"testing"
)

func TestVerifiedOriginalRejectsCorruptionAndForeignKeys(t *testing.T) {
	data := []byte("%PDF-1.7 original")
	sum := sha256.Sum256(data)
	base := UserFile{OwnerProfileID: "owner", Purpose: userFilePurposeResumeOriginal,
		StorageKey: "private/resumes/owner/resume/source.pdf", SHA256: hex.EncodeToString(sum[:]), SizeBytes: int64(len(data))}
	store := newFakeFileStore()
	store.objects[base.StorageKey] = data
	if got, err := readVerifiedOriginal(context.Background(), store, &base, "resume", "owner"); err != nil || string(got) != string(data) {
		t.Fatalf("valid source: %q %v", got, err)
	}
	for name, mutate := range map[string]func(*UserFile){
		"owner":     func(f *UserFile) { f.OwnerProfileID = "other" },
		"key":       func(f *UserFile) { f.StorageKey = "public/source.pdf" },
		"purpose":   func(f *UserFile) { f.Purpose = "other" },
		"checksum":  func(f *UserFile) { f.SHA256 = string(make([]byte, 64)) },
		"short":     func(f *UserFile) { f.SizeBytes-- },
		"long":      func(f *UserFile) { f.SizeBytes++ },
		"oversized": func(f *UserFile) { f.SizeBytes = maxResumeFileBytes + 1 },
	} {
		t.Run(name, func(t *testing.T) {
			f := base
			mutate(&f)
			if got, err := readVerifiedOriginal(context.Background(), store, &f, "resume", "owner"); err == nil || got != nil {
				t.Fatalf("accepted invalid file: %q %v", got, err)
			}
		})
	}
}

func TestLocalStoreCannotReleaseDatabaseCopy(t *testing.T) {
	t.Setenv("RESUME_OBJECT_STORAGE_PRIMARY", "true")
	if canCompactOriginals(newFakeFileStore()) || canCompactOriginals(nil) {
		t.Fatal("unproven storage accepted as durable")
	}
}
