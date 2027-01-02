package jobdb

import (
	"io/fs"
	"os"
	"path/filepath"
	"testing"
)

func TestPoolConfigRequiresDisposableDatabase(t *testing.T) {
	for _, tc := range []struct {
		target string
		ok     bool
	}{
		{target: "127.0.0.1/linear_learn_audit_test", ok: true},
		{target: "localhost/linear_learn_audit", ok: true},
		{target: "[::1]/linear_learn_audit_integration", ok: true},
		{target: "db.example.invalid/linear_learn_audit"},
		{target: "localhost,db.example.invalid/linear_learn_audit"},
		{target: "localhost/linear_learn"},
		{target: "localhost/latest"},
	} {
		t.Run(tc.target, func(t *testing.T) {
			_, err := TestPoolConfig("postgres://tester@" + tc.target)
			if (err == nil) != tc.ok {
				t.Fatalf("accepted = %v, want %v", err == nil, tc.ok)
			}
		})
	}
}

func TestResolveMigrateFSRejectsInvalidDirAndComposesBootstrap(t *testing.T) {
	if _, err := resolveMigrateFS(filepath.Join(t.TempDir(), "missing")); err == nil {
		t.Fatal("expected error for missing MIGRATIONS_DIR")
	}

	notDir := filepath.Join(t.TempDir(), "file.sql")
	if err := os.WriteFile(notDir, []byte("SELECT 1;"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := resolveMigrateFS(notDir); err == nil {
		t.Fatal("expected error for non-directory MIGRATIONS_DIR")
	}

	jobsOnlyDir := t.TempDir()
	jobsSub := filepath.Join(jobsOnlyDir, "jobs")
	if err := os.MkdirAll(jobsSub, 0o750); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(jobsSub, "001_test.sql"), []byte("SELECT 1;"), 0o600); err != nil {
		t.Fatal(err)
	}
	fsys, err := resolveMigrateFS(jobsOnlyDir)
	if err != nil {
		t.Fatalf("resolveMigrateFS(jobsOnlyDir): %v", err)
	}
	if _, err := fs.Stat(fsys, "base/001_extensions_and_ledger.sql"); err != nil {
		t.Fatalf("expected composed basebootstrap migration: %v", err)
	}
	if _, err := fs.Stat(fsys, "jobs/001_test.sql"); err != nil {
		t.Fatalf("expected jobs migration from MIGRATIONS_DIR: %v", err)
	}
}
