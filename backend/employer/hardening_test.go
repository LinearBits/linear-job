package employer

import (
	"encoding/json"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestCanonicalScreeningQuestionIDsAvoidReservedSuffixCollisions(t *testing.T) {
	raw, err := canonicalScreeningQuestions(json.RawMessage(`[
		{"id":"foo","prompt":"First"},
		{"id":"foo-2","prompt":"Second"},
		{"id":"foo","prompt":"Third"}
	]`))
	if err != nil {
		t.Fatal(err)
	}
	var questions []ScreeningQuestion
	if err := json.Unmarshal(raw, &questions); err != nil {
		t.Fatal(err)
	}
	for index, want := range []string{"foo", "foo-2", "foo-3"} {
		if questions[index].ID != want {
			t.Fatalf("question %d id = %q, want %q", index, questions[index].ID, want)
		}
	}
}

func TestValidateScreeningAnswersUsesLockedSchema(t *testing.T) {
	questions := json.RawMessage(`[
		{"id":"summary","prompt":"Summary","type":"text","required":true,"options":[]},
		{"id":"authorized","prompt":"Authorized","type":"boolean","required":true,"options":[]},
		{"id":"location","prompt":"Location","type":"select","required":true,"options":["Chicago","Remote"]},
		{"id":"skills","prompt":"Skills","type":"multiselect","required":false,"options":["Go","SQL"]}
	]`)
	valid := json.RawMessage(`{
		"summary":"Platform engineer",
		"authorized":false,
		"location":"Remote",
		"skills":["Go","SQL"]
	}`)
	if missing, err := validateScreeningAnswers(questions, valid); err != nil || len(missing) != 0 {
		t.Fatalf("valid answers: missing=%v err=%v", missing, err)
	}
	missing, err := validateScreeningAnswers(
		questions,
		json.RawMessage(`{"summary":" ","authorized":true,"location":"Chicago"}`),
	)
	if err != nil || len(missing) != 1 || missing[0] != "summary" {
		t.Fatalf("required answer result: missing=%v err=%v", missing, err)
	}
	for name, answers := range map[string]json.RawMessage{
		"unknown question":      json.RawMessage(`{"summary":"ok","authorized":true,"location":"Chicago","other":"x"}`),
		"wrong boolean type":    json.RawMessage(`{"summary":"ok","authorized":"true","location":"Chicago"}`),
		"invalid option":        json.RawMessage(`{"summary":"ok","authorized":true,"location":"Anywhere"}`),
		"duplicate multiselect": json.RawMessage(`{"summary":"ok","authorized":true,"location":"Chicago","skills":["Go","Go"]}`),
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := validateScreeningAnswers(questions, answers); !errors.Is(err, ErrInvalidAnswers) {
				t.Fatalf("error = %v, want %v", err, ErrInvalidAnswers)
			}
		})
	}
}

func TestOwnerRoleMutationsRequireOwner(t *testing.T) {
	for _, test := range []struct {
		oldRole string
		newRole string
		want    bool
	}{
		{RoleAdmin, RoleRecruiter, false},
		{RoleOwner, RoleAdmin, true},
		{RoleAdmin, RoleOwner, true},
		{RoleOwner, RoleOwner, true},
	} {
		if got := ownerRoleMutationRequiresOwner(test.oldRole, test.newRole); got != test.want {
			t.Fatalf("ownerRoleMutationRequiresOwner(%q, %q) = %v, want %v", test.oldRole, test.newRole, got, test.want)
		}
	}
	if canAssignMembershipRole(RoleAdmin, RoleOwner) {
		t.Fatal("admin was allowed to add an owner")
	}
	if !canAssignMembershipRole(RoleOwner, RoleOwner) {
		t.Fatal("owner was prevented from adding an owner")
	}
}

func TestTerminalApplicantStagesCannotReopen(t *testing.T) {
	for _, stage := range []string{"hired", "rejected", "withdrawn"} {
		if validStageTransition(stage, "screening") {
			t.Fatalf("%s applicant was allowed to reopen", stage)
		}
		if !validStageTransition(stage, stage) {
			t.Fatalf("%s idempotent transition was rejected", stage)
		}
	}
	if !validStageTransition("screening", "interview") {
		t.Fatal("active pipeline transition was rejected")
	}
}

func TestInterviewUpdateTerminalAndScheduleRules(t *testing.T) {
	now := time.Date(2026, 7, 28, 12, 0, 0, 0, time.UTC)
	current := EmployerInterview{
		StartsAt: now.Add(time.Hour), EndsAt: now.Add(2 * time.Hour),
		Timezone: "UTC", Status: "scheduled",
	}
	completed := current
	completed.Status = "completed"
	completedStatus := "completed"
	if err := validateInterviewUpdate(
		current, completed, interviewBody{Status: &completedStatus}, now,
	); err != nil {
		t.Fatalf("complete scheduled interview: %v", err)
	}
	notes := "Candidate demonstrated strong systems thinking."
	if err := validateInterviewUpdate(
		completed, completed, interviewBody{Notes: &notes}, now,
	); err != nil {
		t.Fatalf("add terminal notes: %v", err)
	}
	rescheduled := completed
	rescheduledStart := now.Add(3 * time.Hour)
	rescheduledEnd := now.Add(4 * time.Hour)
	rescheduled.StartsAt = rescheduledStart
	rescheduled.EndsAt = rescheduledEnd
	if err := validateInterviewUpdate(
		completed, rescheduled, interviewBody{StartsAt: &rescheduledStart, EndsAt: &rescheduledEnd}, now,
	); !errors.Is(err, ErrInvalidTransition) {
		t.Fatalf("terminal reschedule error = %v, want %v", err, ErrInvalidTransition)
	}
	past := current
	pastStart := now.Add(-time.Hour)
	pastEnd := now.Add(time.Hour)
	past.StartsAt, past.EndsAt = pastStart, pastEnd
	if err := validateInterviewUpdate(
		current, past, interviewBody{StartsAt: &pastStart, EndsAt: &pastEnd}, now,
	); !errors.Is(err, ErrInvalidInterview) {
		t.Fatalf("past reschedule error = %v, want %v", err, ErrInvalidInterview)
	}
	unsafeURL := current
	unsafeURL.MeetingURL = "javascript:alert(1)"
	if validInterviewFields(unsafeURL) {
		t.Fatal("unsafe meeting URL was accepted")
	}
}

func TestPostingIdempotencyMatchesFullInput(t *testing.T) {
	posting := Posting{
		Title: "Platform Engineer", Department: "Engineering", Location: "Remote",
		WorkMode: "remote", EmploymentType: "full_time", Seniority: "senior",
		Industry: "Software", CompanySize: "51-200", SalaryCurrency: "USD",
		Sponsorship: true, Skills: []string{"Go", "SQL"}, Benefits: []string{"Health"},
		Description:        "Build reliable systems.",
		ScreeningQuestions: json.RawMessage(`[{"id":"authorized","type":"boolean","required":true,"options":[]}]`),
		ApplicationRoute:   "internal",
	}
	input := postingToInput(posting)
	if !postingMatchesInput(posting, input) {
		t.Fatal("exact idempotent replay did not match")
	}
	input.Benefits = append([]string{}, input.Benefits...)
	input.Benefits = append(input.Benefits, "Learning")
	if postingMatchesInput(posting, input) {
		t.Fatal("changed idempotent replay matched")
	}
}

func TestDecodeJSONRejectsTrailingValues(t *testing.T) {
	response := httptest.NewRecorder()
	request := httptest.NewRequest(
		"POST", "/", strings.NewReader(`{"name":"first"} {"name":"second"}`),
	)
	var target struct {
		Name string `json:"name"`
	}
	if decodeJSON(response, request, &target) {
		t.Fatal("trailing JSON value was accepted")
	}
	if response.Code != 400 {
		t.Fatalf("status = %d, want 400", response.Code)
	}
}

func TestParseOptionalBool(t *testing.T) {
	for _, value := range []string{"", "false", " FALSE "} {
		if got, err := parseOptionalBool(value); err != nil || got {
			t.Fatalf("parseOptionalBool(%q) = %v, %v", value, got, err)
		}
	}
	for _, value := range []string{"true", " TRUE "} {
		if got, err := parseOptionalBool(value); err != nil || !got {
			t.Fatalf("parseOptionalBool(%q) = %v, %v", value, got, err)
		}
	}
	if _, err := parseOptionalBool("1"); !errors.Is(err, ErrInvalidMessage) {
		t.Fatalf("invalid boolean error = %v, want %v", err, ErrInvalidMessage)
	}
}

func TestCandidateMessageJSONExcludesInternalProviderFields(t *testing.T) {
	message := candidateMessageFrom(Message{
		ID: 42, ThreadID: "thread-1", SenderProfileID: "internal-profile",
		Direction: "outbound", Body: "Hello", DeliveryStatus: "sent",
		ProviderID: "provider-secret", CreatedAt: time.Now(),
	})
	body, err := json.Marshal(message)
	if err != nil {
		t.Fatal(err)
	}
	for _, forbidden := range []string{"senderProfileId", "providerId", "internal-profile", "provider-secret"} {
		if strings.Contains(string(body), forbidden) {
			t.Fatalf("candidate message exposed %q: %s", forbidden, body)
		}
	}
}
