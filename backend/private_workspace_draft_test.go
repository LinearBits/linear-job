package jobhub

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/LinearBits/linear-job/internal/privateworkspace"
)

func requestDraft(t *testing.T, mux *http.ServeMux, operation, body string, headers http.Header, want int) string {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, workspaceURL+"/tracker/"+testFileID+"/"+operation, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	for k, v := range headers {
		req.Header[k] = v
	}
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, req)
	if res.Code != want || res.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatalf("draft %s status=%d cache=%q, want %d private, no-store", operation, res.Code, res.Header().Get("Cache-Control"), want)
	}
	return strings.TrimSpace(res.Body.String())
}

func TestPrivateWorkspaceTrackerDraft(t *testing.T) {
	store := configureWorkspace()
	session := &fakeAuth{p: verifiedWorkspaceProfile(owner)}
	mux := workspaceMux(session, store, nil)
	tracker := privateworkspace.File{ID: testFileID, Path: "Tracker.xlsx", Role: "tracker", Size: 12, SHA256: strings.Repeat("a", 64)}
	install := func() {
		data, err := json.Marshal(map[string]any{"version": 1, "files": []privateworkspace.File{tracker}})
		if err != nil {
			t.Fatal(err)
		}
		store.objects[testManifestKey] = store.seal(t, testManifestKey, data)
	}
	install()
	const input = `{"changes":[[0,6,"A","Private example"]]}`
	one := requestDraft(t, mux, "seal", input, nil, 200)
	two := requestDraft(t, mux, "seal", input, nil, 200)
	if one == two || strings.Contains(one, "Private example") || !strings.HasPrefix(one, `{"sealed":"`) {
		t.Fatal("expected independently encrypted edits")
	}
	if requestDraft(t, mux, "open", one, nil, 200) != input {
		t.Fatal("tracker edits did not round-trip")
	}
	var envelope struct {
		Sealed []byte `json:"sealed"`
	}
	if err := json.Unmarshal([]byte(one), &envelope); err != nil {
		t.Fatal(err)
	}
	envelope.Sealed[len(envelope.Sealed)-1] ^= 1
	changed, _ := json.Marshal(envelope)
	requestDraft(t, mux, "open", string(changed), nil, 400)
	// A pass through authorization never grants a future read.
	session.impersonating = true
	requestDraft(t, mux, "open", one, nil, 404)
	session.impersonating = false
	session.p.ID += "-other"
	requestDraft(t, mux, "open", one, nil, 400)
	session.p = verifiedWorkspaceProfile(owner)
	tracker.SHA256 = strings.Repeat("f", 64)
	install()
	requestDraft(t, mux, "open", one, nil, 400)
	tracker.Role = "guide"
	install()
	requestDraft(t, mux, "open", one, nil, 404)
	requestDraft(t, mux, "seal", input, nil, 404)
	delete(store.objects, testManifestKey)
	requestDraft(t, mux, "open", one, nil, 503)
	for _, read := range store.reads {
		if read != testManifestKey {
			t.Fatal("unexpected file read")
		}
	}
}

func TestPrivateWorkspaceInvalidTrackerDraft(t *testing.T) {
	store := configureWorkspace()
	mux := workspaceMux(fakeAuth{p: verifiedWorkspaceProfile(admin)}, store, nil)
	for _, body := range []string{"{}", `{"changes":null}`, `{"changes":{}}`, `{"changes":[]}{}`, `{"changes":["` + strings.Repeat("a", privateworkspace.MaxTrackerChanges) + `"]}`} {
		requestDraft(t, mux, "seal", body, nil, 400)
	}
	requestDraft(t, mux, "open", `{"sealed":"aA=="}`, nil, 400)
	requestDraft(t, mux, "seal", "{}", http.Header{"Content-Type": {"text/plain"}}, 415)
	requestDraft(t, mux, "seal", "{}", http.Header{"Sec-Fetch-Site": {"cross-site"}}, 404)
	if len(store.reads) != 0 {
		t.Fatal("unexpected storage access")
	}
}
