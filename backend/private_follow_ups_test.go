package jobhub

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/LinearBits/linear-job/internal/privateworkspace"
)

const (
	privateQueueURL    = workspaceURL + "/follow-ups"
	privateReminderURL = workspaceURL + "/reminders?today=2026-11-01"
	testTrackerState   = `{"version":1,"applications":[
		{"row":6,"cells":{"A":"Private company","D":"Applied","E":"2026-10-31","G":"Ask about the project","ZZ":"keep"}},
		{"row":7,"cells":{"A":"Second","D":"Waiting","E":"2026-11-01"},"history":[{"kind":"outreach","on":"2026-10-27","due":"2026-11-01"}]},
		{"row":8,"cells":{"A":"Third","D":"Interview","E":"2026-11-02"}},
		{"row":9,"cells":{"A":"Fourth","D":"Closed","E":"2026-09-01"}},
		{"row":10,"cells":{"A":"Fifth","D":"Applied","E":""},"history":[{"kind":"done","on":"2026-10-30"}]},
		{"row":11,"cells":{"A":"","D":"Verify","E":"2026-09-01"}},
		{"row":12,"cells":{"A":"No stage","E":"2026-09-01"}}
	],"changes":[[2,6,"A","Private market"]]}`
)

var testTrackerFile = privateworkspace.File{
	ID: testFileID, Path: "Private tracker.xlsx", Role: "tracker", Size: 12, SHA256: strings.Repeat("b", 64),
}

func trackerBody(revision int, state string) string {
	return fmt.Sprintf(`{"fileId":"%s","sha256":"%s","revision":%d,"state":%s}`, testFileID, testTrackerFile.SHA256, revision, state)
}

func installTracker(t *testing.T, archive *workspaceStore, files ...privateworkspace.File) {
	t.Helper()
	data, err := json.Marshal(map[string]any{"version": 1, "files": files})
	if err != nil {
		t.Fatal(err)
	}
	archive.objects[testManifestKey] = archive.seal(t, testManifestKey, data)
}

type trackerMemory struct {
	revision int64
	sealed   []byte
	reads    int
	block    bool
}

func (store *trackerMemory) Load(context.Context, string) (int64, []byte, error) {
	store.reads++
	return store.revision, store.sealed, nil
}

func (store *trackerMemory) Replace(_ context.Context, _ string, revision int64, sealed []byte) (bool, error) {
	if store.block || store.revision != revision {
		return false, nil
	}
	store.revision++
	store.sealed = sealed
	return true, nil
}

func trackerMux(t *testing.T, auth fakeAuth, archive *workspaceStore, store *trackerMemory) *http.ServeMux {
	t.Helper()
	hub := New(Deps{Auth: &auth, PrivateWorkspace: archive.cfg}, Config{})
	hub.workspace.SetTracker(store)
	mux := http.NewServeMux()
	hub.Register(mux)
	return mux
}

func trackerRequest(t *testing.T, mux *http.ServeMux, profile, url, body string, want int) string {
	t.Helper()
	return trackerRequestWithHeaders(t, mux, profile, url, body, nil, want)
}

func trackerRequestWithHeaders(t *testing.T, mux *http.ServeMux, profile, url, body string, headers http.Header, want int) string {
	t.Helper()
	method := http.MethodGet
	if body != "" {
		method = http.MethodPost
	}
	req := httptest.NewRequest(method, url, strings.NewReader(body))
	req.Header.Set("X-Jobs-Profile", profile)
	req.Header.Set("Content-Type", "application/json")
	for k, v := range headers {
		req.Header[k] = v
	}
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, req)
	if res.Code != want || res.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatalf("%s %s status=%d, cache=%q, want %d private, no-store", method, url, res.Code, res.Header().Get("Cache-Control"), want)
	}
	if want >= 400 && (strings.Contains(res.Body.String(), "Private") || strings.Contains(res.Body.String(), testFileID)) {
		t.Fatal("private data in error")
	}
	return strings.TrimSpace(res.Body.String())
}

func TestPrivateTrackerRemindersAndRevision(t *testing.T) {
	archive := configureWorkspace()
	installTracker(t, archive, testTrackerFile)
	store := new(trackerMemory)
	mux := trackerMux(t, fakeAuth{p: verifiedWorkspaceProfile(admin)}, archive, store)
	do := func(url, body string, want int) string {
		t.Helper()
		return trackerRequest(t, mux, admin.ID, url, body, want)
	}
	if got := do(privateReminderURL, "", 200); got != `{"due":0,"initialized":false,"overdue":0,"revision":0}` {
		t.Fatalf("unexpected initial reminders %s", got)
	}
	if got := do(privateQueueURL, "", 200); !strings.Contains(got, `"revision":0,"state":null`) || !strings.Contains(got, testFileID) {
		t.Fatal("initial read requires the authorized source")
	}
	if got := do(privateQueueURL, trackerBody(0, testTrackerState), 200); got != `{"revision":1}` {
		t.Fatal("write must acknowledge revision only")
	}
	if len(store.sealed) <= 28 || bytes.Contains(store.sealed, []byte("Private")) || bytes.Contains(store.sealed, []byte("2026-11")) {
		t.Fatal("unencrypted storage")
	}
	do(privateQueueURL, trackerBody(0, testTrackerState), 409)
	if got := do(privateReminderURL, "", 200); got != `{"due":2,"initialized":true,"overdue":1,"revision":1}` {
		t.Fatalf("reminders must return counts only, got %s", got)
	}
	if got := do(workspaceURL+"/reminders?today=2026-11-02", "", 200); got != `{"due":3,"initialized":true,"overdue":2,"revision":1}` {
		t.Fatalf("day rollover %s", got)
	}
	one := store.sealed
	changed := strings.Replace(testTrackerState, "2026-10-31", "2026-11-04", 1)
	store.block = true
	do(privateQueueURL, trackerBody(1, changed), 409)
	if store.revision != 1 || !bytes.Equal(one, store.sealed) {
		t.Fatal("lost a concurrent edit")
	}
	store.block = false
	do(privateQueueURL, trackerBody(1, changed), 200)
	if bytes.Equal(one, store.sealed) || store.revision != 2 {
		t.Fatal("failed to advance tracker")
	}
	if got := do(privateReminderURL, "", 200); got != `{"due":1,"initialized":true,"overdue":0,"revision":2}` {
		t.Fatalf("unexpected count after snoozing %s", got)
	}
	got := do(privateQueueURL, "", 200)
	for _, want := range []string{`"ZZ":"keep"`, `"kind":"outreach"`, `"revision":2`, "2026-11-04", "Private market"} {
		if !strings.Contains(got, want) {
			t.Fatalf("tracker lost %q", want)
		}
	}
	for _, key := range archive.reads {
		if key != testManifestKey {
			t.Fatal("unexpected access to the archived file")
		}
	}
	store.sealed = one
	do(privateQueueURL, "", 503)
	do(privateReminderURL, "", 503)
	do(privateQueueURL, trackerBody(2, testTrackerState), 503)
}

func TestPrivateTrackerBindsProfileAndArchive(t *testing.T) {
	archive := configureWorkspace()
	installTracker(t, archive, testTrackerFile)
	store := new(trackerMemory)
	mux := trackerMux(t, fakeAuth{p: verifiedWorkspaceProfile(owner)}, archive, store)
	for _, id := range []string{"", admin.ID} {
		trackerRequest(t, mux, id, privateQueueURL, "", 404)
		trackerRequest(t, mux, id, privateReminderURL, "", 404)
		trackerRequest(t, mux, id, privateQueueURL, trackerBody(0, testTrackerState), 404)
	}
	if store.reads != 0 || len(archive.reads) != 0 {
		t.Fatal("stale profile caused storage read")
	}
	trackerRequest(t, mux, owner.ID, privateQueueURL, trackerBody(0, testTrackerState), 200)
	// Simulate a repository returning the wrong account's valid ciphertext.
	other := trackerMux(t, fakeAuth{p: verifiedWorkspaceProfile(admin)}, archive, store)
	trackerRequest(t, other, admin.ID, privateQueueURL, "", 503)
	trackerRequest(t, other, admin.ID, privateQueueURL, trackerBody(1, testTrackerState), 503)
	replaced := testTrackerFile
	replaced.SHA256 = strings.Repeat("d", 64)
	installTracker(t, archive, replaced)
	trackerRequest(t, mux, owner.ID, privateQueueURL, "", 503)
	trackerRequest(t, mux, owner.ID, privateQueueURL, trackerBody(1, testTrackerState), 409)
	trackerRequest(t, mux, owner.ID, privateQueueURL, strings.Replace(trackerBody(1, testTrackerState), testTrackerFile.SHA256, replaced.SHA256, 1), 503)
	replaced.ID = strings.Repeat("f", 32)
	installTracker(t, archive, testTrackerFile, replaced)
	trackerRequest(t, mux, owner.ID, privateQueueURL, "", 503)
	replaced.Role = "guide"
	installTracker(t, archive, replaced)
	trackerRequest(t, mux, owner.ID, privateQueueURL, "", 404)
	installTracker(t, archive, testTrackerFile)
	store.sealed[0] ^= 1
	trackerRequest(t, mux, owner.ID, privateQueueURL, "", 503)
	trackerRequest(t, mux, owner.ID, privateQueueURL, trackerBody(1, testTrackerState), 503)
	if store.revision != 1 {
		t.Fatal("invalid data overwritten")
	}
}

func TestPrivateTrackerRejectsMalformedInput(t *testing.T) {
	archive := configureWorkspace()
	store := new(trackerMemory)
	mux := trackerMux(t, fakeAuth{p: verifiedWorkspaceProfile(owner)}, archive, store)
	valid := trackerBody(0, testTrackerState)
	for _, replace := range [][2]string{
		{`"revision":0,`, ""}, {`"revision":0`, `"revision":-1`},
		{`"version":1`, `"version":2`}, {`"row":6`, `"row":7`},
		{`"row":6`, `"row":5`}, {"2026-10-31", "2026-02-30"},
		{`"A":"Private company"`, `"A":null`},
		{"2026-10-27", "bad"}, {"outreach", "invented"},
		{`"ZZ"`, `"UPS"`}, {"Private company", strings.Repeat("a", 32768)},
		{`[2,6,"A"`, `[2.5,6,"A"`}, {`[2,6,"A"`, `[2,6,"A",null`},
		{`"changes"`, `"ignored"`}, {"Private market", strings.Repeat("x", privateworkspace.MaxTrackerLimit)},
	} {
		trackerRequest(t, mux, owner.ID, privateQueueURL, strings.Replace(valid, replace[0], replace[1], 1), 400)
	}
	trackerRequest(t, mux, owner.ID, privateQueueURL, valid+"{}", 400)
	trackerRequest(t, mux, owner.ID, workspaceURL+"/reminders?today=2025-02-29", "", 400)
	if store.reads != 0 || len(archive.reads) != 0 {
		t.Fatal("invalid input reached storage")
	}
}

func TestPrivateTrackerSkipsTerminalClosedStage(t *testing.T) {
	if !privateworkspace.IsTerminalStage("Closed") || !privateworkspace.IsTerminalStage(" rejected ") || !privateworkspace.IsTerminalStage("withdrawn") {
		t.Fatal("expected Closed/Rejected/Withdrawn to be terminal private stages")
	}
	if privateworkspace.IsTerminalStage("Waiting") {
		t.Fatal("Waiting must not be terminal")
	}
	archive := configureWorkspace()
	installTracker(t, archive, testTrackerFile)
	store := new(trackerMemory)
	mux := trackerMux(t, fakeAuth{p: verifiedWorkspaceProfile(owner)}, archive, store)
	closedPast := testTrackerState
	for _, stage := range [][2]string{
		{`"D":"Applied"`, `"D":"Closed"`},
		{`"D":"Waiting"`, `"D":"Rejected"`},
		{`"D":"Interview"`, `"D":"Withdrawn"`},
	} {
		closedPast = strings.ReplaceAll(closedPast, stage[0], stage[1])
	}
	trackerRequest(t, mux, owner.ID, privateQueueURL, trackerBody(0, closedPast), 200)
	if got := trackerRequest(t, mux, owner.ID, privateReminderURL, "", 200); got != `{"due":0,"initialized":true,"overdue":0,"revision":1}` {
		t.Fatalf("closed terminal stage leaked into reminders: %s", got)
	}
}
