package jobs

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

type reopenEventStore struct {
	Store
	reopened []string
	result   *InterviewEvent
}

func (s *reopenEventStore) ReopenInterviewEvent(_ context.Context, id, profileID string) (*InterviewEvent, error) {
	s.reopened = append(s.reopened, id+"|"+profileID)
	return s.result, nil
}

func TestInterviewEventReopenIsTheUndoForHandledAndDismissed(t *testing.T) {
	const id = "11111111-1111-4111-8111-111111111111"
	store := &reopenEventStore{result: &InterviewEvent{ID: id, Status: "scheduled", Title: "Final round"}}
	h := &Handler{repo: store, auth: featureTestAuth{p: &profile.Profile{ID: "profile-1"}}}

	run := func(action string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/jobs/interview-events/"+id+"/"+action, nil)
		req.SetPathValue("id", id)
		req.SetPathValue("action", action)
		res := httptest.NewRecorder()
		h.handleInterviewEventAction(res, req)
		return res
	}

	res := run("reopen")
	if res.Code != http.StatusOK || !strings.Contains(res.Body.String(), `"status":"scheduled"`) {
		t.Fatalf("reopen = %d %s", res.Code, res.Body.String())
	}
	if len(store.reopened) != 1 || store.reopened[0] != id+"|profile-1" {
		t.Fatalf("reopened = %v", store.reopened)
	}

	store.result = nil
	if res := run("reopen"); res.Code != http.StatusNotFound {
		t.Fatalf("missing event reopen = %d, want 404", res.Code)
	}
	if res := run("archive"); res.Code != http.StatusNotFound {
		t.Fatalf("unknown action = %d, want 404", res.Code)
	}
}
