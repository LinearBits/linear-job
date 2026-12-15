package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"unicode/utf8"
)

// answerRequestStore records what answering a queued question writes.
type answerRequestStore struct {
	Store
	aiApplyLearningStore
	library   []Answer
	created   []Answer
	updated   []string
	dismissed []string
}

func (s *answerRequestStore) ListAnswers(context.Context, string) ([]Answer, error) {
	return s.library, nil
}

func (s *answerRequestStore) CreateAnswer(_ context.Context, _, category, question, answer string, _ bool) (Answer, error) {
	saved := Answer{ID: "new", Category: category, Question: question, Answer: answer}
	s.created = append(s.created, saved)
	return saved, nil
}

func (s *answerRequestStore) UpdateAnswer(_ context.Context, id, _ string, _, _, answer *string, _ *bool) (*Answer, error) {
	s.updated = append(s.updated, id+"="+*answer)
	return &Answer{ID: id, Answer: *answer}, nil
}

func (s *answerRequestStore) DismissAnswerRequest(_ context.Context, _, key string) (bool, error) {
	s.dismissed = append(s.dismissed, key)
	return true, nil
}

func postAnswerRequest(t *testing.T, store *answerRequestStore, body map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/api/jobs/answers/requests/answer", bytes.NewReader(raw)))
	return res
}

func TestAnswerRequestRefusesAnswersTheLibraryRefuses(t *testing.T) {
	cases := []struct {
		name   string
		answer string
		want   string
	}{
		{"blank", "   ", "Enter an answer."},
		{"over the library limit", strings.Repeat("a", maxLongFieldLen+1), "Keep the answer under 2,000 characters."},
		{"double-bracket slot", "I want to work at [[company]] because of its mission.", "Fill in every [[detail]] with your own words before saving."},
		{"token slot", "I bring {{years}} years of Go.", "Fill in every [[detail]] with your own words before saving."},
		{"single-bracket slot", "I admire [Company Name] for its open-source work.", "Replace [Company Name] with your own words before saving."},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			store := &answerRequestStore{}
			res := postAnswerRequest(t, store, map[string]string{
				"key": "why do you want to work here", "question": "Why do you want to work here?", "answer": tc.answer,
			})
			if res.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want 400: %s", res.Code, res.Body.String())
			}
			var body struct {
				Error string `json:"error"`
			}
			if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil {
				t.Fatal(err)
			}
			if body.Error != tc.want {
				t.Fatalf("error = %q, want %q", body.Error, tc.want)
			}
			// A refused answer neither reaches the library nor leaves the queue.
			if len(store.created)+len(store.updated)+len(store.dismissed) != 0 {
				t.Fatalf("refused answer wrote: created=%v updated=%v dismissed=%v", store.created, store.updated, store.dismissed)
			}
		})
	}
}

func TestAnswerRequestKeepsLongEmployerQuestionsAndTheirQueueKey(t *testing.T) {
	// An employer's label can run past the library's question limit; it was
	// stored clamped when AI Apply met it, and answering must clear that row.
	question := "Describe a project you led. " + strings.Repeat("Include the team size, stack and outcome. ", 80)
	answer := strings.Repeat("é", maxLongFieldLen) // exactly at the limit, counted in characters

	store := &answerRequestStore{}
	res := postAnswerRequest(t, store, map[string]string{"question": question, "answer": answer})
	if res.Code != http.StatusNoContent {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	if len(store.created) != 1 {
		t.Fatalf("created = %#v", store.created)
	}
	saved := store.created[0]
	if utf8.RuneCountInString(saved.Question) != maxLongFieldLen || saved.Answer != answer {
		t.Fatalf("saved question %d runes, answer kept = %v", utf8.RuneCountInString(saved.Question), saved.Answer == answer)
	}
	// Without a key, the row cleared is the one RecordAnswerRequests keyed.
	recorded := answerRequestKey(question)
	prefix := strings.Repeat("Long screening prompt ", 25)
	if !strings.HasPrefix(recorded, "sha256:") || answerRequestKey(prefix+" first ending") == answerRequestKey(prefix+" second ending") {
		t.Fatalf("long question key lost its distinct ending: %q", recorded)
	}
	if len(store.dismissed) != 1 || store.dismissed[0] != recorded {
		t.Fatalf("dismissed = %#v, want the recorded key", store.dismissed)
	}

	// With the queue's own key, that key is cleared as sent.
	store = &answerRequestStore{library: []Answer{{ID: "a1", Question: "What is your GPA?", Answer: "3.6"}}}
	res = postAnswerRequest(t, store, map[string]string{"key": "what is your gpa", "question": "What is your GPA?", "answer": " 3.8 "})
	if res.Code != http.StatusNoContent {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	if len(store.updated) != 1 || store.updated[0] != "a1=3.8" || len(store.created) != 0 {
		t.Fatalf("updated = %#v created = %#v", store.updated, store.created)
	}
	if len(store.dismissed) != 1 || store.dismissed[0] != "what is your gpa" {
		t.Fatalf("dismissed = %#v", store.dismissed)
	}
}

func TestAnswerRequestNeedsQuestionText(t *testing.T) {
	store := &answerRequestStore{}
	res := postAnswerRequest(t, store, map[string]string{"key": "x", "question": "  ", "answer": "Yes"})
	if res.Code != http.StatusBadRequest || !strings.Contains(res.Body.String(), "not relevant") {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	if len(store.created)+len(store.dismissed) != 0 {
		t.Fatalf("wrote for a blank question: %#v %#v", store.created, store.dismissed)
	}
}

// runReviewStore holds one run's proposed answers and records what a review writes.
type runReviewStore struct {
	answerRequestStore
	aiApplyStore
	runAnswers []RunAnswer
	reviews    []string
}

func (s *runReviewStore) GetAIApplyRun(_ context.Context, _, id string) (*AIApplyRun, error) {
	return &AIApplyRun{ID: id, Status: aiRunNeedsUser}, nil
}

func (s *runReviewStore) ListRunAnswers(context.Context, string, string) ([]RunAnswer, error) {
	return s.runAnswers, nil
}

func (s *runReviewStore) ReviewRunAnswers(_ context.Context, _, _, key, review, corrected string) (int64, error) {
	s.reviews = append(s.reviews, key+":"+review+":"+corrected)
	return 1, nil
}

const reviewRunID = "11111111-2222-4333-8444-555555555555"

func postRunReview(t *testing.T, store *runReviewStore, body map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/runs/"+reviewRunID+"/answers/review", bytes.NewReader(raw)))
	return res
}

func newRunReviewStore() *runReviewStore {
	return &runReviewStore{runAnswers: []RunAnswer{{
		Key: "why-here", Label: "Why do you want to work here?", Answer: "Your mission.", Source: "ai",
	}}}
}

func TestRunAnswerCorrectionFollowsTheLibraryRules(t *testing.T) {
	cases := []struct {
		name, answer, want string
	}{
		{"over the library limit", strings.Repeat("a", maxLongFieldLen+1), "Keep the answer under 2,000 characters."},
		{"double-bracket slot", "Your team builds [[detail]] tools.", "Fill in every [[detail]] with your own words before saving."},
		{"single-bracket slot", "I admire [Company Name] for its tools.", "Replace [Company Name] with your own words before saving."},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			store := newRunReviewStore()
			res := postRunReview(t, store, map[string]string{"key": "why-here", "answer": tc.answer})
			if res.Code != http.StatusBadRequest || !strings.Contains(res.Body.String(), tc.want) {
				t.Fatalf("status = %d body = %s, want 400 %q", res.Code, res.Body.String(), tc.want)
			}
			// Refused: the run's answer keeps its review state and the library is untouched.
			if len(store.reviews)+len(store.created)+len(store.updated) != 0 {
				t.Fatalf("refused correction wrote: reviews=%v created=%v updated=%v", store.reviews, store.created, store.updated)
			}
		})
	}
}

func TestRunAnswerCorrectionAtTheLimitIsSavedWhole(t *testing.T) {
	store := newRunReviewStore()
	answer := strings.Repeat("é", maxLongFieldLen)
	res := postRunReview(t, store, map[string]string{"key": "why-here", "answer": "  " + answer + "  "})
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	if len(store.reviews) != 1 || store.reviews[0] != "why-here:corrected:"+answer {
		t.Fatalf("review = %.80q", store.reviews)
	}
	if len(store.created) != 1 || store.created[0].Answer != answer {
		t.Fatalf("library save = %d entries", len(store.created))
	}

	// Confirming a proposal sends no text and is not checked as one.
	store = newRunReviewStore()
	if res := postRunReview(t, store, map[string]string{"key": "why-here"}); res.Code != http.StatusOK {
		t.Fatalf("confirm status = %d: %s", res.Code, res.Body.String())
	}
	if len(store.reviews) != 1 || store.reviews[0] != "why-here:correct:" {
		t.Fatalf("confirm review = %q", store.reviews)
	}
}
