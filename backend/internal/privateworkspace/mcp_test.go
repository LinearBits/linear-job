package privateworkspace

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

type memFollowUpStore struct {
	revision int64
	sealed   []byte
}

func (m *memFollowUpStore) Load(context.Context, string) (int64, []byte, error) {
	return m.revision, append([]byte(nil), m.sealed...), nil
}

func (m *memFollowUpStore) Replace(_ context.Context, _ string, expected int64, sealed []byte) (bool, error) {
	if m.revision != expected {
		return false, nil
	}
	m.revision++
	m.sealed = append([]byte(nil), sealed...)
	return true, nil
}

type memFileReader struct {
	manifest []byte
}

func (m memFileReader) Download(context.Context, string) (io.ReadCloser, error) {
	return io.NopCloser(bytes.NewReader(m.manifest)), nil
}

type stubAuth struct {
	jobcontract.HubAuthenticator
	impersonating bool
}

func (s stubAuth) IsImpersonating(context.Context) bool { return s.impersonating }

func TestWorkspaceMCPAdminAndRevisionLocking(t *testing.T) {
	key := make([]byte, 32)
	_, _ = rand.Read(key)
	fileID := strings.Repeat("a", 32)
	sha := strings.Repeat("b", 64)
	manifest, _ := json.Marshal(map[string]any{
		"version": 1,
		"files":   []File{{ID: fileID, Path: "Tracker.xlsx", Size: 10, SHA256: sha, Role: "tracker"}},
	})
	store := &memFollowUpStore{}
	reader := &memFileReader{}
	ws := New(stubAuth{}, jobcontract.PrivateWorkspace{
		Email: "owner@example.test",
		Key:   base64.StdEncoding.EncodeToString(key),
		Store: reader,
	}, store)
	reader.manifest = ws.aead.Seal(nil, nil, manifest, []byte(workspacePrefix+"manifest"))

	now := time.Now().UTC()
	admin := &jobcontract.Profile{
		ID:              "admin-1",
		Email:           "owner@example.test",
		EmailVerifiedAt: &now,
		IsAdmin:         true,
		AdminRole:       jobcontract.RoleOwner,
	}
	nonAdmin := &jobcontract.Profile{
		ID:              "user-1",
		Email:           "other@example.test",
		EmailVerifiedAt: &now,
	}
	unverifiedAdmin := &jobcontract.Profile{
		ID:        "admin-1",
		Email:     "owner@example.test",
		IsAdmin:   true,
		AdminRole: jobcontract.RoleOwner,
	}

	if !ws.IsAdminProfile(admin) {
		t.Fatal("expected verified owner to satisfy IsAdminProfile")
	}
	if ws.IsAdminProfile(nonAdmin) || ws.IsAdminProfile(unverifiedAdmin) || ws.IsAdminProfile(nil) {
		t.Fatal("expected non-admin/unverified/nil to fail IsAdminProfile")
	}

	ctx := context.Background()
	if _, err := ws.LoadTrackerForAdmin(ctx, nonAdmin); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expected ErrNotFound for non-admin, got %v", err)
	}
	impWS := New(stubAuth{impersonating: true}, jobcontract.PrivateWorkspace{
		Email: "owner@example.test",
		Key:   base64.StdEncoding.EncodeToString(key),
		Store: reader,
	}, store)
	if _, err := impWS.LoadTrackerForAdmin(ctx, admin); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expected ErrNotFound while impersonating, got %v", err)
	}

	snap, err := ws.LoadTrackerForAdmin(ctx, admin)
	if err != nil || snap.Revision != 0 || snap.File.ID != fileID {
		t.Fatalf("unexpected initial snapshot: %+v err=%v", snap, err)
	}

	// Save revision 0 -> 1 with one due item
	payload, _ := json.Marshal(map[string]any{
		"fileId":   fileID,
		"sha256":   sha,
		"revision": 0,
		"state": map[string]any{
			"version": 1,
			"applications": []map[string]any{{
				"row":   6,
				"cells": map[string]string{"A": "Acme", "D": "Applied", "E": "2026-12-20"},
			}},
			"changes": []any{},
		},
	})
	rev, err := ws.SaveTrackerForAdmin(ctx, admin, payload)
	if err != nil || rev != 1 {
		t.Fatalf("expected rev 1, got %d err=%v", rev, err)
	}

	// Stale revision fails with ErrConflict
	if _, err := ws.SaveTrackerForAdmin(ctx, admin, payload); !errors.Is(err, ErrConflict) {
		t.Fatalf("expected ErrConflict on stale revision, got %v", err)
	}

	// Trailing JSON garbage must be rejected
	if _, err := ws.SaveTrackerForAdmin(ctx, admin, append(append([]byte(nil), payload...), []byte(` {"extra":true}`)...)); !errors.Is(err, ErrInvalid) {
		t.Fatalf("expected ErrInvalid on trailing JSON, got %v", err)
	}

	// Reminders count overdue properly
	rem, err := ws.RemindersForAdmin(ctx, admin, "2026-12-22")
	if err != nil || !rem.Initialized || rem.Due != 1 || rem.Overdue != 1 || rem.Revision != 1 {
		t.Fatalf("unexpected reminders: %+v err=%v", rem, err)
	}

	// Load back decrypts cleanly
	snap2, err := ws.LoadTrackerForAdmin(ctx, admin)
	if err != nil || snap2.Revision != 1 || snap2.State == nil || len(snap2.State.Applications) != 1 {
		t.Fatalf("unexpected reloaded snapshot: %+v err=%v", snap2, err)
	}
}
