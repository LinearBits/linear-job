package resume

import (
	"context"
	"testing"
)

func TestNewRepository(t *testing.T) {
	repo := NewRepository(nil)
	if repo == nil {
		t.Errorf("expected non-nil repository")
	}
}

func TestGetResumeMalformedIDIsAbsence(t *testing.T) {
	repo := NewRepository(nil)
	localID := "local-03355958-e0b1-4202-9d0d-3d1894d88a71"
	owner := "00000000-0000-0000-0000-000000000001"

	got, err := repo.GetResume(context.Background(), localID)
	if err != nil || got != nil {
		t.Fatalf("GetResume: want (nil, nil), got (%v, %v)", got, err)
	}
	got, err = repo.GetResumeForOwner(context.Background(), localID, owner)
	if err != nil || got != nil {
		t.Fatalf("GetResumeForOwner: want (nil, nil), got (%v, %v)", got, err)
	}
	updated, ok, err := repo.UpdateResume(context.Background(), localID, owner, nil, nil, nil, nil)
	if err != nil || ok || updated != nil {
		t.Fatalf("UpdateResume: want (nil, false, nil), got (%v, %v, %v)", updated, ok, err)
	}
	deleted, err := repo.DeleteResume(context.Background(), localID, owner)
	if err != nil || deleted {
		t.Fatalf("DeleteResume: want (false, nil), got (%v, %v)", deleted, err)
	}
}
