package employer

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

func TestInterviewCancelScopeByTerminalStage(t *testing.T) {
	for _, tc := range []struct {
		stage                  string
		cancel, includeStarted bool
	}{
		{"rejected", true, true},
		{"withdrawn", true, true},
		{"hired", true, false},
		{"interview", false, false},
		{"screening", false, false},
	} {
		cancel, includeStarted := interviewCancelScope(tc.stage)
		if cancel != tc.cancel || includeStarted != tc.includeStarted {
			t.Fatalf("%s: cancel=%v includeStarted=%v, want %v %v",
				tc.stage, cancel, includeStarted, tc.cancel, tc.includeStarted)
		}
	}
}

func TestTerminalApplicantAllowsOnlyInterviewCloseOut(t *testing.T) {
	str := func(value string) *string { return &value }
	for _, tc := range []struct {
		name  string
		patch interviewBody
		want  bool
	}{
		{"cancel", interviewBody{Status: str("cancelled")}, true},
		{"complete with note", interviewBody{Status: str(" completed "), Notes: str("Held")}, true},
		{"reopen", interviewBody{Status: str("scheduled")}, false},
		{"notes only", interviewBody{Notes: str("x")}, false},
		{"cancel and move", interviewBody{Status: str("cancelled"), Location: str("Room 2")}, false},
	} {
		if got := terminalInterviewPatch(tc.patch); got != tc.want {
			t.Fatalf("%s: terminalInterviewPatch = %v, want %v", tc.name, got, tc.want)
		}
	}
}

func TestKnownPreferenceEventPerWorkspace(t *testing.T) {
	for _, event := range []string{"*", "reply", "interview", "stage_change", "job_match", "in_progress_reminder", "ai_apply_needs_you"} {
		if !knownPreferenceEvent("candidate", event) {
			t.Fatalf("candidate event %q rejected", event)
		}
	}
	for _, event := range []string{"*", "new_application", "candidate_reply", "interview", "stage_change"} {
		if !knownPreferenceEvent("employer", event) {
			t.Fatalf("employer event %q rejected", event)
		}
	}
	for _, tc := range []struct{ workspace, event string }{
		{"candidate", "bogus"},
		{"candidate", "candidate_reply"},
		{"candidate", "new_application"},
		{"employer", "job_match"},
		{"employer", "ai_apply_needs_you"},
		{"employer", "bogus"},
	} {
		if knownPreferenceEvent(tc.workspace, tc.event) {
			t.Fatalf("%s accepted unknown event %q", tc.workspace, tc.event)
		}
	}
}

func TestCandidatePreferencesRejectUnknownEvents(t *testing.T) {
	handler := NewHandler(nil, candidateReplyAuth{
		profile: &profile.Profile{ID: "22222222-2222-4222-8222-222222222222"},
	}, nil)
	mux := http.NewServeMux()
	handler.Register(mux)
	for _, event := range []string{"bogus", "candidate_reply"} {
		response := httptest.NewRecorder()
		mux.ServeHTTP(response, httptest.NewRequest(
			http.MethodPut, "/api/jobs/notifications/preferences",
			strings.NewReader(`{"preferences":[{"event":"`+event+`","channel":"email","cadence":"immediate","enabled":true}]}`),
		))
		if response.Code != http.StatusBadRequest {
			t.Fatalf("event %q status = %d, want 400: %s", event, response.Code, response.Body.String())
		}
	}
}

func TestInterviewChangedForCandidateIgnoresTeamNotes(t *testing.T) {
	start := time.Date(2026, 12, 1, 15, 0, 0, 0, time.UTC)
	before := EmployerInterview{StartsAt: start, EndsAt: start.Add(time.Hour), Timezone: "UTC", Location: "HQ", Status: "scheduled", Notes: "old"}
	notesOnly := before
	notesOnly.Notes = "ask about the gap year"
	if interviewChangedForCandidate(before, notesOnly) {
		t.Fatal("a team-only note edit counted as a change the candidate sees")
	}
	moved := before
	moved.Location = "Remote"
	if !interviewChangedForCandidate(before, moved) {
		t.Fatal("a location change did not count as a change the candidate sees")
	}
}
