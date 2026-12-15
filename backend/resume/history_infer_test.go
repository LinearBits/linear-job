package resume

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

type fakeSnapshotStore struct {
	*fakeStore
	snapshots   []ResumeSnapshot
	listCalls   int
	latestCalls int
}

func (s *fakeSnapshotStore) ListResumeSnapshots(_ context.Context, resumeID, ownerID string) ([]ResumeSnapshot, error) {
	s.listCalls++
	var out []ResumeSnapshot
	for _, snap := range s.snapshots {
		if snap.ResumeID == resumeID && snap.OwnerProfileID == ownerID {
			out = append(out, snap)
		}
	}
	return out, nil
}

func (s *fakeSnapshotStore) LatestResumeSnapshot(_ context.Context, resumeID, ownerID string) (*ResumeSnapshot, error) {
	s.latestCalls++
	var latest *ResumeSnapshot
	for i := range s.snapshots {
		snap := s.snapshots[i]
		if snap.ResumeID != resumeID || snap.OwnerProfileID != ownerID {
			continue
		}
		if latest == nil || snap.CreatedAt.After(latest.CreatedAt) {
			latest = &snap
		}
	}
	return latest, nil
}

func (s *fakeSnapshotStore) CreateResumeSnapshot(_ context.Context, resumeID, ownerID, title, label, kind, note string, mapping json.RawMessage) (*ResumeSnapshot, error) {
	snap := ResumeSnapshot{
		ID:             "snap-1",
		ResumeID:       resumeID,
		OwnerProfileID: ownerID,
		Title:          title,
		Label:          label,
		Kind:           validSnapshotKind(kind),
		Note:           note,
		Mapping:        mapping,
		CreatedAt:      time.Now().UTC(),
	}
	s.snapshots = append([]ResumeSnapshot{snap}, s.snapshots...)
	return &snap, nil
}

func (s *fakeSnapshotStore) UpdateResumeSnapshotMeta(_ context.Context, id, resumeID, ownerID, label string, kind, note *string) (*ResumeSnapshot, bool, error) {
	for i := range s.snapshots {
		if s.snapshots[i].ID == id && s.snapshots[i].ResumeID == resumeID && s.snapshots[i].OwnerProfileID == ownerID {
			s.snapshots[i].Label = label
			if kind != nil {
				s.snapshots[i].Kind = validSnapshotKind(*kind)
			}
			if note != nil {
				s.snapshots[i].Note = *note
			}
			cp := s.snapshots[i]
			return &cp, true, nil
		}
	}
	return nil, false, nil
}

func (s *fakeSnapshotStore) DeleteResumeSnapshot(_ context.Context, id, resumeID, ownerID string) (bool, error) {
	for i := range s.snapshots {
		if s.snapshots[i].ID == id && s.snapshots[i].ResumeID == resumeID && s.snapshots[i].OwnerProfileID == ownerID {
			s.snapshots = append(s.snapshots[:i], s.snapshots[i+1:]...)
			return true, nil
		}
	}
	return false, nil
}

func TestHistoryEndpointsLifecycleAndAuthz(t *testing.T) {
	mapping := fullMapping(t)
	store := &fakeSnapshotStore{
		fakeStore: &fakeStore{
			resume: &Resume{
				ID:             "r1",
				OwnerProfileID: ownerID,
				Title:          "Backend CV",
				Mapping:        mapping,
			},
		},
	}

	mux := http.NewServeMux()
	newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil).Register(mux)

	// Create snapshot
	createBody := `{"label":"Before Stripe edit","kind":"manual","note":"Pre-tailoring checkpoint"}`
	req := httptest.NewRequest(http.MethodPost, "/api/resumes/r1/history", bytes.NewBufferString(createBody))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create status = %d, want 201 (%s)", rec.Code, rec.Body.String())
	}

	// List snapshots
	req = httptest.NewRequest(http.MethodGet, "/api/resumes/r1/history", nil)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("list status = %d, want 200", rec.Code)
	}
	var listResp struct {
		Snapshots []ResumeSnapshot `json:"snapshots"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &listResp); err != nil {
		t.Fatalf("decode list: %v", err)
	}
	if len(listResp.Snapshots) != 1 || listResp.Snapshots[0].Label != "Before Stripe edit" {
		t.Fatalf("unexpected snapshots: %+v", listResp.Snapshots)
	}

	// Update snapshot metadata
	patchBody := `{"label":"Pinned v1","kind":"manual","note":"Updated note"}`
	req = httptest.NewRequest(http.MethodPatch, "/api/resumes/r1/history/snap-1", bytes.NewBufferString(patchBody))
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("patch status = %d, want 200 (%s)", rec.Code, rec.Body.String())
	}

	// Cross-owner denial
	otherMux := http.NewServeMux()
	newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(otherID)}, nil).Register(otherMux)
	req = httptest.NewRequest(http.MethodGet, "/api/resumes/r1/history", nil)
	rec = httptest.NewRecorder()
	otherMux.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("cross-owner status = %d, want 404", rec.Code)
	}

	// Anonymous denial
	anonMux := http.NewServeMux()
	newTestHandler(store, fakeProfiles{}, fakeAuth{p: anonProfile(ownerID)}, nil).Register(anonMux)
	req = httptest.NewRequest(http.MethodGet, "/api/resumes/r1/history", nil)
	rec = httptest.NewRecorder()
	anonMux.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous status = %d, want 401", rec.Code)
	}

	// Delete snapshot
	req = httptest.NewRequest(http.MethodDelete, "/api/resumes/r1/history/snap-1", nil)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, want 204", rec.Code)
	}
}

func TestInferEndpointAuthzAndUnconfiguredAI(t *testing.T) {
	store := &fakeStore{
		resume: &Resume{
			ID:             "r1",
			OwnerProfileID: ownerID,
			Title:          "Backend CV",
			Mapping:        fullMapping(t),
		},
	}

	// Other user gets 404
	otherMux := http.NewServeMux()
	newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(otherID)}, nil).Register(otherMux)
	req := httptest.NewRequest(http.MethodPost, "/api/resumes/r1/ai/infer", bytes.NewBufferString(`{"audience":"recruiter"}`))
	rec := httptest.NewRecorder()
	otherMux.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("cross-owner infer status = %d, want 404", rec.Code)
	}

	// Owner without AI key gets 503
	ownerMux := http.NewServeMux()
	newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil).Register(ownerMux)
	req = httptest.NewRequest(http.MethodPost, "/api/resumes/r1/ai/infer", bytes.NewBufferString(`{"audience":"recruiter"}`))
	rec = httptest.NewRecorder()
	ownerMux.ServeHTTP(rec, req)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("unconfigured AI infer status = %d, want 503 (%s)", rec.Code, rec.Body.String())
	}
}

func TestNewTemplatePresentations(t *testing.T) {
	for _, tpl := range []string{"editorial", "swiss", "slate", "mono"} {
		design := resolveTemplateDesign(catalogTemplate(tpl), nil)
		if design.id != tpl || design.bodyFamily == "" || design.heading == "" {
			t.Fatalf("template %q missing its design: %+v", tpl, design)
		}
	}
}
