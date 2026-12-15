package resume

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/LinearBits/linear-job/access/accesstest"
)

func TestCreateSnapshotSkipsAutoDuplicateOfNewest(t *testing.T) {
	mapping := fullMapping(t)
	store := &fakeSnapshotStore{
		fakeStore: &fakeStore{
			resume: &Resume{ID: "r1", OwnerProfileID: ownerID, Title: "Backend CV", Mapping: mapping},
		},
	}
	mux := http.NewServeMux()
	newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil).Register(mux)
	post := func(body string) int {
		t.Helper()
		req := httptest.NewRequest(http.MethodPost, "/api/resumes/r1/history", bytes.NewBufferString(body))
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec.Code
	}

	// The same stored version, asked for on every open of the studio.
	if code := post(`{"kind":"save"}`); code != http.StatusCreated {
		t.Fatalf("first save = %d, want 201", code)
	}
	for range 3 {
		if code := post(`{"kind":"save"}`); code != http.StatusOK {
			t.Fatalf("repeat save = %d, want 200 (answered by the newest)", code)
		}
	}
	if len(store.snapshots) != 1 {
		t.Fatalf("snapshots = %d, want 1", len(store.snapshots))
	}
	// The check reads the newest snapshot only, never the whole history.
	if store.listCalls != 0 || store.latestCalls != 4 {
		t.Fatalf("list calls = %d, latest calls = %d; want 0 and 4", store.listCalls, store.latestCalls)
	}

	// A different title is new content.
	if code := post(`{"kind":"save","title":"Backend CV v2"}`); code != http.StatusCreated {
		t.Fatalf("changed title = %d, want 201", code)
	}
	// Pinned checkpoints are the user's own call: never collapsed.
	if code := post(`{"kind":"manual","title":"Backend CV v2"}`); code != http.StatusCreated {
		t.Fatalf("manual = %d, want 201", code)
	}
	if len(store.snapshots) != 3 {
		t.Fatalf("snapshots = %d, want 3", len(store.snapshots))
	}
	// An AI, import or restore checkpoint of the same content is its own
	// labelled history, never answered by the newest save.
	for _, kind := range []string{"ai", "import", "restore"} {
		if code := post(`{"kind":"` + kind + `","title":"Backend CV v2"}`); code != http.StatusCreated {
			t.Fatalf("%s checkpoint = %d, want 201", kind, code)
		}
	}
	if len(store.snapshots) != 6 {
		t.Fatalf("snapshots = %d, want 6", len(store.snapshots))
	}
}

func TestSameJSONValueIgnoresKeyOrderAndSpacing(t *testing.T) {
	if !sameJSONValue([]byte(`{"a":1,"b":[1,2]}`), []byte(`{ "b": [1, 2], "a": 1 }`)) {
		t.Fatal("same value, different bytes, should match")
	}
	if sameJSONValue([]byte(`{"a":1}`), []byte(`{"a":2}`)) {
		t.Fatal("different values should not match")
	}
	if sameJSONValue([]byte(`not json`), []byte(`not json`)) {
		t.Fatal("unreadable JSON never matches")
	}
}

// History follows the résumé: an account without Résumé access is refused,
// and a trashed résumé's history cannot be renamed or pruned until it is
// restored.
func TestSnapshotRoutesNeedResumeAccessAndALiveResume(t *testing.T) {
	store := &fakeSnapshotStore{
		fakeStore: &fakeStore{resume: &Resume{ID: "r1", OwnerProfileID: ownerID, Mapping: fullMapping(t)}},
		snapshots: []ResumeSnapshot{{ID: "s1", ResumeID: "r1", OwnerProfileID: ownerID, Kind: "save"}},
	}
	serveAs := func(h *Handler, method, path, body string) int {
		t.Helper()
		mux := http.NewServeMux()
		h.Register(mux)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(method, path, bytes.NewBufferString(body)))
		return rec.Code
	}
	denied := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	denied.SetEntitlementEngine(denyAllEngine{accesstest.Engine()})
	for _, route := range []struct{ method, path, body string }{
		{http.MethodGet, "/api/resumes/r1/history", ""},
		{http.MethodPost, "/api/resumes/r1/history", `{"kind":"manual"}`},
		{http.MethodPatch, "/api/resumes/r1/history/s1", `{"label":"x"}`},
		{http.MethodDelete, "/api/resumes/r1/history/s1", ""},
	} {
		if code := serveAs(denied, route.method, route.path, route.body); code != http.StatusForbidden {
			t.Errorf("without Résumé access %s %s = %d, want 403", route.method, route.path, code)
		}
	}

	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	store.resume = nil // in the trash: the owner lookup no longer finds it
	if code := serveAs(h, http.MethodPatch, "/api/resumes/r1/history/s1", `{"label":"x"}`); code != http.StatusNotFound {
		t.Errorf("rename a trashed résumé's snapshot = %d, want 404", code)
	}
	if code := serveAs(h, http.MethodDelete, "/api/resumes/r1/history/s1", ""); code != http.StatusNotFound {
		t.Errorf("delete a trashed résumé's snapshot = %d, want 404", code)
	}
	if len(store.snapshots) != 1 {
		t.Fatalf("snapshots = %d, want the trashed résumé's history kept", len(store.snapshots))
	}
}
