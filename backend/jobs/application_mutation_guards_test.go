package jobs

import (
	"context"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

type applicationMutationStore struct {
	*extensionCompanionTestStore
	featurePipelineStore
	events    []ApplicationEventDTO
	loadErr   error
	updateErr error
	writes    int
}

func (s *applicationMutationStore) InsertApplicationEvent(_ context.Context, _, _, kind, from, to, note string, _ *time.Time) (ApplicationEventDTO, error) {
	ev := ApplicationEventDTO{Kind: kind, FromStatus: from, ToStatus: to, Note: note}
	s.events = append(s.events, ev)
	return ev, nil
}

func (s *applicationMutationStore) GetApplication(context.Context, string, string) (*Application, error) {
	return s.application, s.loadErr
}

func (s *applicationMutationStore) UpdateApplication(ctx context.Context, id, owner string, upd ApplicationUpdate) (*Application, error) {
	s.writes++
	if s.updateErr != nil {
		return nil, s.updateErr
	}
	return s.extensionCompanionTestStore.UpdateApplication(ctx, id, owner, upd)
}

func TestApplicationResumeSelectionErrorAcrossClients(t *testing.T) {
	for _, extension := range []bool{false, true} {
		store := &applicationMutationStore{extensionCompanionTestStore: &extensionCompanionTestStore{
			extensionTestStore: extensionTestStore{authTokenHash: extensionTokenHash("ljx_mutation-test")},
		}, updateErr: errApplicationResumeSelection}
		h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
		req := httptest.NewRequest("PATCH", "/applications/"+testAppID, strings.NewReader(`{"resumeId":null}`))
		req.SetPathValue("id", testAppID)
		req.Header.Set("Authorization", "Bearer ljx_mutation-test")
		req.Pattern = "PATCH /api/extension/v1/applications/{id}"
		rec := httptest.NewRecorder()
		if extension {
			h.handleExtensionPatchApplication(rec, req)
		} else {
			h.handleUpdateApplication(rec, req)
		}
		if rec.Code != 400 || !strings.Contains(rec.Body.String(), "tailored variant") {
			t.Fatalf("extension=%v status=%d body=%s", extension, rec.Code, rec.Body.String())
		}
	}
}

func TestMCPApplicationStageRejections(t *testing.T) {
	for _, tc := range []struct{ name, current, requested, message string }{
		{"missing application", "", "interviewing", "Application not found."},
		{"unreviewed import", "tentative", "interviewing", "Review the forwarded application in the Jobs UI before changing its stage."},
		{"reserved stage", "saved", "tentative", "Invalid status."},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := &applicationMutationStore{extensionCompanionTestStore: &extensionCompanionTestStore{}}
			if tc.current != "" {
				store.application = &Application{ID: testAppID, Status: tc.current}
			}
			profile := proProfile()
			h := newTestHandler(store, fakeAuth{p: profile}, nil, nil, nil, nil)
			_, err := mcpUpdateApplication(t.Context(), h, profile, map[string]any{
				"applicationId": testAppID, "status": tc.requested,
			})
			var userErr mcpUserError
			if !errors.As(err, &userErr) || userErr.Error() != tc.message {
				t.Fatalf("got %v, want MCP error %q", err, tc.message)
			}
			if store.writes != 0 || len(store.events) != 0 {
				t.Fatalf("rejected patch wrote %d times and recorded %d events", store.writes, len(store.events))
			}
		})
	}
}

func TestMCPApplicationStageEventUsesLockedPreviousStage(t *testing.T) {
	store := &applicationMutationStore{extensionCompanionTestStore: &extensionCompanionTestStore{
		updatedApp: &Application{ID: testAppID, Status: "offer", previousStatus: "interviewing"},
	}}
	store.application = &Application{ID: testAppID, Status: "applied"}
	profile := proProfile()
	h := newTestHandler(store, fakeAuth{p: profile}, nil, nil, nil, nil)
	_, err := mcpUpdateApplication(t.Context(), h, profile, map[string]any{
		"applicationId": testAppID, "status": "offer",
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(store.events) != 1 || store.events[0].FromStatus != "interviewing" || store.events[0].ToStatus != "offer" {
		t.Fatalf("unexpected timeline after a concurrent stage change: %+v", store.events)
	}
}

func TestApplicationMutationGuardsMatchAcrossWebAndCompanion(t *testing.T) {
	for _, extension := range []bool{false, true} {
		for _, tc := range []struct {
			name, current, body string
			loadErr             error
			status, writes      int
		}{
			{"ordinary stage change", "saved", `{"status":"interviewing"}`, nil, 200, 1},
			{"unreviewed import", "tentative", `{"status":"applied"}`, nil, 400, 0},
			{"invented tentative stage", "saved", `{"status":"tentative"}`, nil, 400, 0},
			{"failed stage read", "saved", `{"status":"applied"}`, errors.New("database unavailable"), 500, 0},
			{"missing application", "", `{"status":"applied"}`, nil, 404, 0},
			{"notes on import", "tentative", `{"notes":"Needs review"}`, nil, 200, 1},
			{"missing resume service", "saved", `{"resumeId":"44444444-4444-4444-4444-444444444444"}`, nil, 503, 0},
			{"missing variant service", "saved", `{"resumeVariantId":"44444444-4444-4444-4444-444444444444"}`, nil, 503, 0},
			{"unlink resume", "saved", `{"resumeId":null}`, nil, 200, 1},
		} {
			name := "web/" + tc.name
			if extension {
				name = "companion/" + tc.name
			}
			t.Run(name, func(t *testing.T) {
				store := &applicationMutationStore{extensionCompanionTestStore: &extensionCompanionTestStore{
					extensionTestStore: extensionTestStore{authTokenHash: extensionTokenHash("ljx_mutation-test")},
				}, loadErr: tc.loadErr}
				if tc.current != "" {
					store.application = &Application{ID: testAppID, Status: tc.current}
				}
				h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
				req := httptest.NewRequest("PATCH", "/applications/"+testAppID, strings.NewReader(tc.body))
				req.SetPathValue("id", testAppID)
				req.Header.Set("Authorization", "Bearer ljx_mutation-test")
				req.Pattern = "PATCH /api/extension/v1/applications/{id}"
				rec := httptest.NewRecorder()
				if extension {
					h.handleExtensionPatchApplication(rec, req)
				} else {
					h.handleUpdateApplication(rec, req)
				}
				if tc.name == "ordinary stage change" {
					if len(store.events) != 1 || store.events[0].FromStatus != "saved" || store.events[0].ToStatus != "interviewing" || store.events[0].Note != "Moved to Interviewing" {
						t.Fatalf("stage events: %+v", store.events)
					}
				} else if len(store.events) != 0 {
					t.Fatalf("unexpected stage event: %+v", store.events)
				}
				if rec.Code != tc.status || store.writes != tc.writes {
					t.Fatalf("status=%d writes=%d body=%s", rec.Code, store.writes, rec.Body.String())
				}
			})
		}
	}
}
