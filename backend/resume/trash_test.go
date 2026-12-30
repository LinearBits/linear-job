package resume

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// trashFakeStore keeps deleted résumés beside the live library fakeStore serves.
type trashFakeStore struct {
	*fakeStore
	live         int
	deleted      map[string]DeletedResumeSummary
	gotAfter     time.Time
	purgedBefore time.Time
}

var (
	_ resumeTrashStore        = (*trashFakeStore)(nil)
	_ deletedResumePurgeStore = (*trashFakeStore)(nil)
)

func newTrashFakeStore(live int, deleted ...DeletedResumeSummary) *trashFakeStore {
	s := &trashFakeStore{fakeStore: &fakeStore{}, live: live, deleted: map[string]DeletedResumeSummary{}}
	for _, d := range deleted {
		s.deleted[d.ID] = d
	}
	return s
}

func (s *trashFakeStore) ListDeletedResumes(_ context.Context, _ string, after time.Time) ([]DeletedResumeSummary, error) {
	s.gotAfter = after
	out := []DeletedResumeSummary{}
	for _, d := range s.deleted {
		if d.DeletedAt.After(after) {
			out = append(out, d)
		}
	}
	return out, nil
}

func (s *trashFakeStore) RestoreResume(_ context.Context, id, owner string, after time.Time) (*Resume, error) {
	s.gotAfter = after
	d, ok := s.deleted[id]
	if !ok || !d.DeletedAt.After(after) {
		return nil, nil
	}
	if s.live >= MaxResumesPerOwner {
		return nil, ErrResumeLimitReached
	}
	delete(s.deleted, id)
	s.live++
	return &Resume{ID: id, OwnerProfileID: owner, Title: d.Title, Mapping: json.RawMessage(`{}`)}, nil
}

func (s *trashFakeStore) PurgeDeletedResumes(_ context.Context, deletedBefore time.Time, _ int) (int64, error) {
	s.purgedBefore = deletedBefore
	var n int64
	for id, d := range s.deleted {
		if !d.DeletedAt.After(deletedBefore) {
			delete(s.deleted, id)
			n++
		}
	}
	return n, nil
}

func (s *trashFakeStore) OrphanedOriginalFilesAfter(context.Context, time.Time, string, int) ([]UserFile, error) {
	return nil, nil
}

func (s *trashFakeStore) PurgeOrphanedOriginal(context.Context, string, time.Time, func(context.Context, string) error) (bool, error) {
	return false, nil
}

func deletedSummary(id, title string, ago time.Duration) DeletedResumeSummary {
	at := time.Now().UTC().Add(-ago)
	return DeletedResumeSummary{ID: id, Title: title, DeletedAt: at, RestorableUntil: at.Add(deletedResumeRetention)}
}

func TestRestoreBringsBackADeletedResume(t *testing.T) {
	store := newTrashFakeStore(2, deletedSummary("r-1", "Backend", time.Hour))
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)

	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r-1/restore", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	if got := decodeResume(t, rec); got.ID != "r-1" || got.Title != "Backend" {
		t.Fatalf("restored %+v", got)
	}
	if want := time.Now().UTC().Add(-deletedResumeRetention); store.gotAfter.Sub(want).Abs() > time.Minute {
		t.Fatalf("restore window starts %v, want about %v", store.gotAfter, want)
	}
	if store.live != 3 {
		t.Fatalf("live résumés = %d, want 3", store.live)
	}
}

func TestRestoreIntoAFullLibraryIsRefusedPlainly(t *testing.T) {
	store := newTrashFakeStore(MaxResumesPerOwner, deletedSummary("r-1", "Backend", time.Hour))
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)

	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r-1/restore", nil))
	if rec.Code != http.StatusConflict {
		t.Fatalf("status=%d body=%s, want 409", rec.Code, rec.Body.String())
	}
	var body struct {
		Error  string `json:"error"`
		Code   string `json:"code"`
		Fields struct {
			Limit int `json:"limit"`
		} `json:"fields"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.Code != "resume_limit_reached" || body.Fields.Limit != MaxResumesPerOwner || body.Error != resumeRestoreLimitMessage {
		t.Fatalf("body = %+v", body)
	}
	if _, still := store.deleted["r-1"]; !still {
		t.Fatal("a refused restore took the résumé out of recently deleted")
	}
}

func TestRestoreAfterTheWindowIsNotFound(t *testing.T) {
	store := newTrashFakeStore(1, deletedSummary("old", "Old", deletedResumeRetention+time.Hour))
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	for _, id := range []string{"old", "missing"} {
		rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/"+id+"/restore", nil))
		if rec.Code != http.StatusNotFound {
			t.Fatalf("%s: status=%d body=%s, want 404", id, rec.Code, rec.Body.String())
		}
	}
}

func TestRestoreNeedsASignedInMember(t *testing.T) {
	store := newTrashFakeStore(0, deletedSummary("r-1", "Backend", time.Hour))
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: anonProfile("anon-1")}, nil)
	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r-1/restore", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status=%d, want 401", rec.Code)
	}
	if _, still := store.deleted["r-1"]; !still {
		t.Fatal("an anonymous caller restored a résumé")
	}
}

func TestListDeletedResumesShowsTheRestoreWindow(t *testing.T) {
	store := newTrashFakeStore(1,
		deletedSummary("r-1", "Backend", 2*time.Hour),
		deletedSummary("gone", "Gone", deletedResumeRetention+time.Hour),
	)
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)

	rec := serve(t, h, httptest.NewRequest(http.MethodGet, "/api/resumes/deleted", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	var body struct {
		Resumes       []DeletedResumeSummary `json:"resumes"`
		RetentionDays int                    `json:"retentionDays"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.RetentionDays != 30 || len(body.Resumes) != 1 || body.Resumes[0].ID != "r-1" {
		t.Fatalf("body = %+v", body)
	}
	if got := body.Resumes[0]; got.RestorableUntil.Sub(got.DeletedAt) != deletedResumeRetention {
		t.Fatalf("restorable until %v for a résumé deleted %v", got.RestorableUntil, got.DeletedAt)
	}
}

func TestListDeletedResumesNeedsSignIn(t *testing.T) {
	h := newTestHandler(newTrashFakeStore(0), fakeProfiles{}, fakeAuth{p: anonProfile("anon-1")}, nil)
	rec := serve(t, h, httptest.NewRequest(http.MethodGet, "/api/resumes/deleted", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status=%d, want 401", rec.Code)
	}
}

func TestPurgeRemovesOnlyResumesPastTheWindow(t *testing.T) {
	store := newTrashFakeStore(0,
		deletedSummary("recent", "Recent", 29*24*time.Hour),
		deletedSummary("due", "Due", deletedResumeRetention+time.Minute),
	)
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	now := time.Now().UTC()
	h.purgeDeletedResumes(context.Background(), now)
	if !store.purgedBefore.Equal(now.Add(-deletedResumeRetention)) {
		t.Fatalf("purged before %v, want %v", store.purgedBefore, now.Add(-deletedResumeRetention))
	}
	if _, ok := store.deleted["recent"]; !ok {
		t.Fatal("purged a résumé still inside its restore window")
	}
	if _, ok := store.deleted["due"]; ok {
		t.Fatal("kept a résumé past its restore window")
	}
}
