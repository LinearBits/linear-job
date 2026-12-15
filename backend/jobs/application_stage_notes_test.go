package jobs

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestApplicationStatusLabelNamesEveryStage(t *testing.T) {
	for status := range applicationStatuses {
		label := applicationStatusLabel(status)
		if label == "" || label == status || strings.Contains(label, "_") {
			t.Fatalf("status %q has no readable label (got %q)", status, label)
		}
	}
	if got := applicationStatusLabel("no_response"); got != "No response" {
		t.Fatalf("no_response label = %q", got)
	}
}

// Stage notes are read in the timeline: they name the stage, not the stored
// key, and a client cannot log a fake stage move.
func TestApplicationStageEventsUseReadableNotes(t *testing.T) {
	appID := "99999999-9999-9999-9999-999999999999"
	jobID := "11111111-1111-1111-1111-111111111111"
	store := &fakeFeatureStore{
		jobDetail: &JobDetail{JobSummary: JobSummary{
			ID: jobID, Title: "Backend Engineer", CompanyName: "Acme", Status: "active",
			FirstSeenAt: time.Now().UTC(), LastSeenAt: time.Now().UTC(),
		}},
		appByID: &Application{ID: appID, JobID: jobID, Status: "applied"},
	}
	mux := featureMux(store, false)

	if rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/applications", `{"jobId":"`+jobID+`","status":"no_response"}`); rec.Code != http.StatusCreated {
		t.Fatalf("create app: %d %s", rec.Code, rec.Body.String())
	}
	if len(store.insertedEvents) == 0 {
		t.Fatal("expected a stage event")
	}
	if note := store.insertedEvents[0].Note; note != "Tracked as No response" {
		t.Fatalf("tracked note = %q", note)
	}

	rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/applications/"+appID+"/timeline", `{"kind":"stage_change","note":"Offer!"}`)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("client stage_change: want 400, got %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/applications/"+appID+"/timeline", `{"kind":"note","note":"Called the recruiter"}`); rec.Code != http.StatusCreated {
		t.Fatalf("note: %d %s", rec.Code, rec.Body.String())
	}
}

// eventRecordingExtensionStore adds the timeline store to the extension fake so
// a capture's stage note can be read back.
type eventRecordingExtensionStore struct {
	*extensionTestStore
	events []ApplicationEventDTO
}

func (s *eventRecordingExtensionStore) InsertApplicationEvent(_ context.Context, appID, _, kind, fromStatus, toStatus, note string, _ *time.Time) (ApplicationEventDTO, error) {
	ev := ApplicationEventDTO{ApplicationID: appID, Kind: kind, FromStatus: fromStatus, ToStatus: toStatus, Note: note}
	s.events = append(s.events, ev)
	return ev, nil
}
func (s *eventRecordingExtensionStore) QuerySalaryBenchmarks(context.Context, string, string, string, string, int) (CompBenchmarkDTO, error) {
	return CompBenchmarkDTO{}, nil
}
func (s *eventRecordingExtensionStore) ListApplicationEvents(context.Context, string, string) ([]ApplicationEventDTO, error) {
	return s.events, nil
}
func (s *eventRecordingExtensionStore) CompleteApplicationReminder(context.Context, string, string) (bool, error) {
	return false, nil
}
func (s *eventRecordingExtensionStore) ListDueApplicationReminders(context.Context, string) ([]DueReminderDTO, error) {
	return nil, nil
}
func (s *eventRecordingExtensionStore) ListStaleApplications(context.Context, string) ([]StaleApplicationNudgeDTO, error) {
	return nil, nil
}

// A capture from the extension or a pasted link names the stage the way the
// tracker does, both when it starts tracking a job and when it moves one.
func TestCaptureStageNotesUseStageNames(t *testing.T) {
	t.Parallel()
	const appID = "33333333-3333-3333-3333-333333333333"
	store := &eventRecordingExtensionStore{extensionTestStore: &extensionTestStore{
		application: &Application{ID: appID, Status: "saved", JobTitle: "SRE", JobCompany: "Acme"},
	}}
	capture := func(status string) {
		t.Helper()
		res := httptest.NewRecorder()
		extensionTestMux(store).ServeHTTP(res, httptest.NewRequest(http.MethodPut, "/api/jobs/applications/by-url",
			strings.NewReader(`{"url":"https://boards.example.com/acme/jobs/7","title":"SRE","company":"Acme","status":"`+status+`"}`)))
		if res.Code != http.StatusOK {
			t.Fatalf("capture %s: %d %s", status, res.Code, res.Body.String())
		}
	}

	capture("saved")
	if len(store.events) != 1 || store.events[0].Note != "Tracked as Saved" {
		t.Fatalf("new capture events = %+v", store.events)
	}

	// The same posting captured again after applying: the fake now reports an
	// existing capture whose application was saved, then applied.
	store.captureRecord = &ExtensionCaptureRecord{ApplicationID: appID}
	moved := &movedCaptureStore{eventRecordingExtensionStore: store, after: &Application{ID: appID, Status: "applied"}}
	res := httptest.NewRecorder()
	extensionTestMux(moved).ServeHTTP(res, httptest.NewRequest(http.MethodPut, "/api/jobs/applications/by-url",
		strings.NewReader(`{"url":"https://boards.example.com/acme/jobs/7","status":"applied"}`)))
	if res.Code != http.StatusOK {
		t.Fatalf("re-capture: %d %s", res.Code, res.Body.String())
	}
	if len(store.events) != 2 || store.events[1].Note != "Moved to Applied" || store.events[1].FromStatus != "saved" {
		t.Fatalf("moved capture events = %+v", store.events)
	}
	for _, ev := range store.events {
		if strings.Contains(ev.Note, "(") || strings.Contains(ev.Note, "_") {
			t.Fatalf("note leaks a stored key: %q", ev.Note)
		}
	}
}

// movedCaptureStore answers the stage before the capture first, then the stage
// after it, like the real repository once the upsert has run.
type movedCaptureStore struct {
	*eventRecordingExtensionStore
	after *Application
	reads int
}

func (s *movedCaptureStore) UpsertExtensionCapture(ctx context.Context, profileID string, input ExtensionCaptureInput) (ExtensionCaptureRecord, bool, error) {
	rec, _, err := s.eventRecordingExtensionStore.UpsertExtensionCapture(ctx, profileID, input)
	return rec, false, err
}

func (s *movedCaptureStore) GetApplication(ctx context.Context, appID, profileID string) (*Application, error) {
	s.reads++
	if s.reads == 1 {
		return s.eventRecordingExtensionStore.GetApplication(ctx, appID, profileID)
	}
	return s.after, nil
}

type reviewDecisionStore struct {
	*fakeFeatureStore
	decisions []string
}

func (s *reviewDecisionStore) RecordReviewDecision(_ context.Context, _, jobID, decision, _ string) error {
	s.decisions = append(s.decisions, jobID+":"+decision)
	return nil
}

// Approving a match in the review deck tracks it with a readable note that
// still says where it came from.
func TestReviewApproveStageNoteNamesTheStage(t *testing.T) {
	t.Parallel()
	const jobID = "11111111-1111-4111-8111-111111111111"
	store := &reviewDecisionStore{fakeFeatureStore: &fakeFeatureStore{}}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	res := httptest.NewRecorder()
	h.handleReviewDecision(res, httptest.NewRequest(http.MethodPost, "/api/jobs/review/decision",
		strings.NewReader(`{"jobId":"`+jobID+`","decision":"apply"}`)))
	if res.Code != http.StatusOK {
		t.Fatalf("decision: %d %s", res.Code, res.Body.String())
	}
	events := store.insertedEvents
	if len(events) != 1 || events[0].Note != "Tracked as Saved from review" || events[0].ToStatus != "saved" {
		t.Fatalf("review events = %+v", events)
	}
	if len(store.decisions) != 1 {
		t.Fatalf("decision not recorded: %v", store.decisions)
	}
}
