package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// fakeDeviceNotesStore keeps notes per profile in memory.
type fakeDeviceNotesStore struct {
	Store
	roles  map[string]map[string]RoleNote
	pads   map[string]InterviewPad
	full   bool
	writes int
}

func newFakeDeviceNotesStore() *fakeDeviceNotesStore {
	return &fakeDeviceNotesStore{roles: map[string]map[string]RoleNote{}, pads: map[string]InterviewPad{}}
}

func (s *fakeDeviceNotesStore) GetRoleNote(_ context.Context, profileID, jobID string) (*RoleNote, error) {
	note, ok := s.roles[profileID][jobID]
	if !ok {
		return nil, nil
	}
	return &note, nil
}

func (s *fakeDeviceNotesStore) PutRoleNote(_ context.Context, profileID, jobID, text string, _ int) (*RoleNote, error) {
	s.writes++
	if s.roles[profileID] == nil {
		s.roles[profileID] = map[string]RoleNote{}
	}
	if _, ok := s.roles[profileID][jobID]; !ok && s.full {
		return nil, errRoleNotesFull
	}
	note := RoleNote{JobID: jobID, Text: text, UpdatedAt: time.Now().UTC()}
	s.roles[profileID][jobID] = note
	return &note, nil
}

func (s *fakeDeviceNotesStore) DeleteRoleNote(_ context.Context, profileID, jobID string) error {
	s.writes++
	delete(s.roles[profileID], jobID)
	return nil
}

func (s *fakeDeviceNotesStore) GetInterviewPad(_ context.Context, profileID string) (*InterviewPad, error) {
	pad, ok := s.pads[profileID]
	if !ok {
		return nil, nil
	}
	return &pad, nil
}

func (s *fakeDeviceNotesStore) PutInterviewPad(_ context.Context, profileID string, pad InterviewPad) (*InterviewPad, error) {
	s.writes++
	pad.UpdatedAt = time.Now().UTC()
	s.pads[profileID] = pad
	return &pad, nil
}

func serveDeviceNotes(h *Handler, method, path, body string) *httptest.ResponseRecorder {
	mux := http.NewServeMux()
	h.registerDeviceNoteRoutes(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(method, path, strings.NewReader(body)))
	return rec
}

const noteJobID = "f4000000-0000-4000-8000-0000000000c1"

func TestRoleNoteRoundTripsPerAccount(t *testing.T) {
	store := newFakeDeviceNotesStore()
	h := &Handler{repo: store, auth: allowAuth{id: "p1"}}

	rec := serveDeviceNotes(h, http.MethodGet, "/api/jobs/role-notes/"+noteJobID, "")
	if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != `{"note":null}` {
		t.Fatalf("empty read = %d %s", rec.Code, rec.Body.String())
	}
	// Upper case ids land on the canonical key.
	rec = serveDeviceNotes(h, http.MethodPut, "/api/jobs/role-notes/"+strings.ToUpper(noteJobID), `{"text":"Ask about on-call\u0000 rotation\n"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("save = %d %s", rec.Code, rec.Body.String())
	}
	var saved struct {
		Note RoleNote `json:"note"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &saved); err != nil {
		t.Fatal(err)
	}
	if saved.Note.JobID != noteJobID || saved.Note.Text != "Ask about on-call rotation\n" {
		t.Fatalf("saved = %+v", saved.Note)
	}
	rec = serveDeviceNotes(h, http.MethodGet, "/api/jobs/role-notes/"+noteJobID, "")
	if !strings.Contains(rec.Body.String(), `"text":"Ask about on-call rotation\n"`) {
		t.Fatalf("read back = %s", rec.Body.String())
	}
	other := &Handler{repo: store, auth: allowAuth{id: "p2"}}
	if rec := serveDeviceNotes(other, http.MethodGet, "/api/jobs/role-notes/"+noteJobID, ""); !strings.Contains(rec.Body.String(), `"note":null`) {
		t.Fatalf("another account read %s", rec.Body.String())
	}

	// Blank text deletes the note.
	rec = serveDeviceNotes(h, http.MethodPut, "/api/jobs/role-notes/"+noteJobID, `{"text":"  \n "}`)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"note":null`) {
		t.Fatalf("clear = %d %s", rec.Code, rec.Body.String())
	}
	if _, ok := store.roles["p1"][noteJobID]; ok {
		t.Fatal("blank note was kept")
	}
}

func TestRoleNoteRefusesBadInput(t *testing.T) {
	store := newFakeDeviceNotesStore()
	h := &Handler{repo: store, auth: allowAuth{id: "p1"}}
	cases := []struct {
		name, path, body string
		code             int
	}{
		{"not a job id", "/api/jobs/role-notes/local-123", `{"text":"x"}`, http.StatusBadRequest},
		{"too long", "/api/jobs/role-notes/" + noteJobID, `{"text":"` + strings.Repeat("é", maxRoleNoteChars+1) + `"}`, http.StatusBadRequest},
		{"bad json", "/api/jobs/role-notes/" + noteJobID, `{`, http.StatusBadRequest},
	}
	for _, tc := range cases {
		if rec := serveDeviceNotes(h, http.MethodPut, tc.path, tc.body); rec.Code != tc.code {
			t.Errorf("%s = %d, want %d", tc.name, rec.Code, tc.code)
		}
	}
	exact := serveDeviceNotes(h, http.MethodPut, "/api/jobs/role-notes/"+noteJobID, `{"text":"`+strings.Repeat("é", maxRoleNoteChars)+`"}`)
	if exact.Code != http.StatusOK {
		t.Fatalf("4,000 characters refused: %d", exact.Code)
	}

	store.full = true
	other := "f4000000-0000-4000-8000-0000000000c2"
	rec := serveDeviceNotes(h, http.MethodPut, "/api/jobs/role-notes/"+other, `{"text":"one more"}`)
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), `"code":"role_notes_full"`) {
		t.Fatalf("full = %d %s", rec.Code, rec.Body.String())
	}
	// An existing note can still be edited at the cap.
	if rec := serveDeviceNotes(h, http.MethodPut, "/api/jobs/role-notes/"+noteJobID, `{"text":"edited"}`); rec.Code != http.StatusOK {
		t.Fatalf("edit at the cap = %d", rec.Code)
	}
}

func TestInterviewPadRoundTripsAndValidates(t *testing.T) {
	store := newFakeDeviceNotesStore()
	h := &Handler{repo: store, auth: allowAuth{id: "p1"}}
	if rec := serveDeviceNotes(h, http.MethodGet, "/api/jobs/interview-pad", ""); !strings.Contains(rec.Body.String(), `"pad":null`) {
		t.Fatalf("empty pad = %s", rec.Body.String())
	}
	body := `{"mode":"debrief","pitchNotes":"STAR: cut p99 by 40%","questionsToAsk":"1. Team?","confidence":3,"debriefTakeaways":"Ask about on-call"}`
	rec := serveDeviceNotes(h, http.MethodPut, "/api/jobs/interview-pad", body)
	if rec.Code != http.StatusOK {
		t.Fatalf("save = %d %s", rec.Code, rec.Body.String())
	}
	got := store.pads["p1"]
	if got.Mode != "debrief" || got.Confidence != 3 || got.PitchNotes != "STAR: cut p99 by 40%" || got.DebriefTakeaways != "Ask about on-call" {
		t.Fatalf("stored = %+v", got)
	}
	if rec := serveDeviceNotes(h, http.MethodGet, "/api/jobs/interview-pad", ""); !strings.Contains(rec.Body.String(), `"questionsToAsk":"1. Team?"`) {
		t.Fatalf("read back = %s", rec.Body.String())
	}

	writes := store.writes
	for name, bad := range map[string]string{
		"mode":       `{"mode":"essay","confidence":3}`,
		"confidence": `{"mode":"cheatsheet","confidence":9}`,
		"too long":   `{"mode":"cheatsheet","confidence":3,"pitchNotes":"` + strings.Repeat("x", maxInterviewPadChars+1) + `"}`,
	} {
		if rec := serveDeviceNotes(h, http.MethodPut, "/api/jobs/interview-pad", bad); rec.Code != http.StatusBadRequest {
			t.Errorf("%s = %d, want 400", name, rec.Code)
		}
	}
	if store.writes != writes {
		t.Fatal("a refused pad reached the store")
	}
}

func TestDeviceNotesAreReadOnlyWhileImpersonatingAndClosedToGuests(t *testing.T) {
	store := newFakeDeviceNotesStore()
	store.roles["p1"] = map[string]RoleNote{noteJobID: {JobID: noteJobID, Text: "mine"}}
	operator := &Handler{repo: store, auth: impersonatingWorkSearchAuth{allowAuth{id: "p1"}}}
	for _, req := range []struct{ method, path, body string }{
		{http.MethodPut, "/api/jobs/role-notes/" + noteJobID, `{"text":"theirs"}`},
		{http.MethodPut, "/api/jobs/interview-pad", `{"mode":"cheatsheet","confidence":4}`},
	} {
		if rec := serveDeviceNotes(operator, req.method, req.path, req.body); rec.Code != http.StatusForbidden {
			t.Fatalf("%s %s while impersonating = %d", req.method, req.path, rec.Code)
		}
	}
	if rec := serveDeviceNotes(operator, http.MethodGet, "/api/jobs/role-notes/"+noteJobID, ""); rec.Code != http.StatusOK {
		t.Fatalf("reading while impersonating = %d", rec.Code)
	}
	if store.writes != 0 || store.roles["p1"][noteJobID].Text != "mine" {
		t.Fatal("an impersonated write reached the store")
	}

	guest := &Handler{repo: store, auth: guestWorkSearchAuth{}}
	for _, path := range []string{"/api/jobs/role-notes/" + noteJobID, "/api/jobs/interview-pad"} {
		if rec := serveDeviceNotes(guest, http.MethodGet, path, ""); rec.Code != http.StatusUnauthorized {
			t.Fatalf("guest GET %s = %d", path, rec.Code)
		}
	}
}
