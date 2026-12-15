package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

type quarantineEmailStore struct {
	Store
	calls  int
	reason string
}

func (s *quarantineEmailStore) QuarantineEmailApply(_ context.Context, _ EmailApplyOperation, reason string) (bool, error) {
	s.calls++
	s.reason = reason
	return true, nil
}

func TestPreparedLegacyEmailStopsBeforeDelivery(t *testing.T) {
	for _, tc := range []struct {
		name, text string
	}{
		{"saved answers", "Hello\nScreening answers:\n- Private question\n  PRIVATE-ANSWER\n"},
		{"unfinished letter", "Hello\nDear [[hiring team]]\n"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := &quarantineEmailStore{}
			op := EmailApplyOperation{ID: "operation-id", State: "sending", BodyText: tc.text}
			err := (&Handler{repo: store}).deliverEmailApplyOperation(context.Background(), op, time.Now)
			var review *emailApplyReviewRequiredError
			if !errors.As(err, &review) || review.OperationID != op.ID {
				t.Fatalf("unsafe prepared email was not held for review: %v", err)
			}
			if store.calls != 1 || store.reason == "" {
				t.Fatalf("quarantine calls=%d reason=%q", store.calls, store.reason)
			}
		})
	}
}

func TestEmailApplyDoesNotSendUnsolicitedSavedAnswers(t *testing.T) {
	app := &Application{
		JobTitle:        "Platform Engineer",
		JobCompany:      "Acme",
		AnswersSnapshot: json.RawMessage(`[{"question":"Private question","answer":"PRIVATE-ANSWER"}]`),
	}
	_, text, html, err := buildApplyEmailContent(&ApplicantProfile{FullName: "Candidate"}, app, "A completed letter.")
	if err != nil {
		t.Fatal(err)
	}
	for _, body := range []string{text, html} {
		if strings.Contains(body, "PRIVATE-ANSWER") || strings.Contains(body, "Screening answers:") {
			t.Fatalf("saved screening answer leaked into employer email: %q", body)
		}
		if !strings.Contains(body, "A completed letter.") {
			t.Fatalf("linked cover letter omitted from employer email: %q", body)
		}
	}
}

func TestEmailApplyRejectsUnfinishedLinkedLetter(t *testing.T) {
	app := &Application{JobTitle: "Platform Engineer", JobCompany: "Acme"}
	for _, letter := range []string{"Dear [[hiring team]]", "Dear {{company}}", "Dear [[unfinished"} {
		if _, _, _, err := buildApplyEmailContent(&ApplicantProfile{}, app, letter); err == nil {
			t.Fatalf("unfinished cover letter %q was accepted for email apply", letter)
		}
	}
}

func TestUnfinishedTemplateFieldsCannotSupplyApplicationAnswers(t *testing.T) {
	for _, value := range []string{"[[project]]", "{{company}}", "[[unfinished", "unfinished]]"} {
		if !hasUnresolvedTemplateFields(value) {
			t.Fatalf("unfinished template field %q was not detected", value)
		}
	}
	if hasUnresolvedTemplateFields("I delivered a verified result.") {
		t.Fatal("ordinary answer marked as unfinished")
	}
	question := aiQuestion{Label: "Describe a project you led.", Type: "textarea"}
	library := []Answer{{Question: question.Label, Answer: "I led [[project]]."}}
	if answer, ok := exactAnswerFromLibrary(question, library); ok {
		t.Fatalf("automatic runner used an unfinished answer: %q", answer)
	}
	if answer, ok := answerFromLibrary(question, library); ok {
		t.Fatalf("manual suggestion used an unfinished answer: %q", answer)
	}
	if answer, ok := answerFromProfile(aiQuestion{Label: "Cover letter"}, &ApplicantProfile{}, "Dear team, {{role}}"); ok {
		t.Fatalf("unfinished cover letter used as a profile answer: %q", answer)
	}
}

func TestAnswerAndCoverLetterAPIsRejectUnfinishedTemplates(t *testing.T) {
	h := newTestHandler(nil, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	const id = "11111111-1111-1111-1111-111111111111"
	for _, tc := range []struct {
		name, method, path, body string
	}{
		{"create blank answer", http.MethodPost, "/api/jobs/answers", `{"question":"Describe a project","answer":"  "}`},
		{"edit blank answer", http.MethodPatch, "/api/jobs/answers/" + id, `{"answer":"  "}`},
		{"create answer", http.MethodPost, "/api/jobs/answers", `{"question":"Describe a project","answer":"I led [[project]]."}`},
		{"edit answer", http.MethodPatch, "/api/jobs/answers/" + id, `{"answer":"I led {{project}}."}`},
		{"create letter", http.MethodPost, "/api/jobs/cover-letters", `{"body":"Dear team, [[relevant skill]]"}`},
		{"edit letter", http.MethodPatch, "/api/jobs/cover-letters/" + id, `{"body":"Dear team, [[unfinished"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			request := httptest.NewRequest(tc.method, tc.path, bytes.NewBufferString(tc.body))
			response := httptest.NewRecorder()
			mux.ServeHTTP(response, request)
			if response.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want 400: %s", response.Code, response.Body.String())
			}
		})
	}
}
