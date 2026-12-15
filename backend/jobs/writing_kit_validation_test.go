package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

type writingKitStore struct {
	Store
	stored  *ApplicantProfile
	saved   *ApplicantProfile
	answers int
	letters int
}

func (s *writingKitStore) GetApplicantProfile(context.Context, string) (*ApplicantProfile, error) {
	return s.stored, nil
}

func (s *writingKitStore) UpsertApplicantProfile(_ context.Context, _ string, in ApplicantProfile) (ApplicantProfile, error) {
	s.saved = &in
	return in, nil
}

func (s *writingKitStore) CreateAnswer(_ context.Context, _ string, category, question, answer string, isDefault bool) (Answer, error) {
	s.answers++
	return Answer{ID: "a1", Category: category, Question: question, Answer: answer, IsDefault: isDefault}, nil
}

func (s *writingKitStore) CreateCoverLetter(_ context.Context, _ string, _ *string, title, jobTitle, jobCompany, body, tone, source, _ string) (CoverLetter, error) {
	s.letters++
	return CoverLetter{ID: "c1", Title: title, JobTitle: jobTitle, JobCompany: jobCompany, Body: body, Tone: tone, Source: source}, nil
}

func writingKitMux(store *writingKitStore) *http.ServeMux {
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	return mux
}

func sendJSON(mux *http.ServeMux, method, path string, body any) *httptest.ResponseRecorder {
	raw, _ := json.Marshal(body)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(method, path, bytes.NewReader(raw)))
	return res
}

func errorText(t *testing.T, res *httptest.ResponseRecorder) string {
	t.Helper()
	var body struct {
		Error string `json:"error"`
	}
	_ = json.Unmarshal(res.Body.Bytes(), &body)
	return body.Error
}

func TestAnswersRefuseOverlongTextAndNameTheUnfilledSlot(t *testing.T) {
	store := &writingKitStore{}
	mux := writingKitMux(store)
	for _, tc := range []struct {
		name, question, answer, want string
	}{
		{"blank answer", "Why us?", "   ", "Enter an answer."},
		{"blank question", " ", "Because.", "Enter the question."},
		{"over 2,000 characters", "Why us?", strings.Repeat("a", maxLongFieldLen+1), "Keep the answer under 2,000 characters."},
		{"single-bracket slot", "Why us?", "I admire [Company Name] for its work.", "Replace [Company Name] with your own words before saving."},
		{"double-bracket slot", "Why us?", "I led [[project]].", "Fill in every [[detail]] with your own words before saving."},
	} {
		res := sendJSON(mux, http.MethodPost, "/api/jobs/answers", map[string]any{"question": tc.question, "answer": tc.answer})
		if res.Code != http.StatusBadRequest || errorText(t, res) != tc.want {
			t.Fatalf("%s: status %d error %q, want 400 %q", tc.name, res.Code, errorText(t, res), tc.want)
		}
	}
	if store.answers != 0 {
		t.Fatalf("refused answers were saved: %d", store.answers)
	}
	// 2,000 multi-byte characters fit: the limit counts characters, not bytes.
	res := sendJSON(mux, http.MethodPost, "/api/jobs/answers", map[string]any{"question": "Why us?", "answer": strings.Repeat("é", maxLongFieldLen)})
	if res.Code != http.StatusCreated || store.answers != 1 {
		t.Fatalf("2,000-character unicode answer: status %d %s", res.Code, res.Body.String())
	}
}

func TestCoverLettersRefuseOverlongBodiesInsteadOfCuttingThem(t *testing.T) {
	store := &writingKitStore{}
	mux := writingKitMux(store)
	long := strings.Repeat("word ", maxCoverLetterLen/5) + "Sincerely, Ada"
	res := sendJSON(mux, http.MethodPost, "/api/jobs/cover-letters", map[string]any{"body": long})
	if res.Code != http.StatusBadRequest || errorText(t, res) != "Keep the letter under 20,000 characters." {
		t.Fatalf("overlong letter: status %d %q", res.Code, errorText(t, res))
	}
	res = sendJSON(mux, http.MethodPost, "/api/jobs/cover-letters", map[string]any{"body": "Dear [Hiring Manager], hello."})
	if res.Code != http.StatusBadRequest || errorText(t, res) != "Replace [Hiring Manager] with your own words before saving." {
		t.Fatalf("placeholder letter: status %d %q", res.Code, errorText(t, res))
	}
	res = sendJSON(mux, http.MethodPost, "/api/jobs/cover-letters", map[string]any{"body": "  "})
	if res.Code != http.StatusBadRequest || errorText(t, res) != "Write the letter before saving." {
		t.Fatalf("blank letter: status %d %q", res.Code, errorText(t, res))
	}
	if store.letters != 0 {
		t.Fatalf("refused letters were saved: %d", store.letters)
	}
}

func TestApplicantProfileChecksContactLinksAndEmail(t *testing.T) {
	store := &writingKitStore{}
	mux := writingKitMux(store)
	for _, tc := range []struct {
		name string
		body map[string]any
		want string
	}{
		{"malformed email", map[string]any{"email": "ada-at-example"}, "Enter an email like name@example.com."},
		{"script link", map[string]any{"portfolioUrl": "javascript:alert(1)"}, "Enter your portfolio link as a web address like https://example.com/you."},
		{"no host", map[string]any{"linkedinUrl": "my profile"}, "Enter your LinkedIn link as a web address like https://example.com/you."},
	} {
		res := sendJSON(mux, http.MethodPut, "/api/jobs/applicant-profile", tc.body)
		if res.Code != http.StatusBadRequest || errorText(t, res) != tc.want {
			t.Fatalf("%s: status %d %q, want %q", tc.name, res.Code, errorText(t, res), tc.want)
		}
	}
	if store.saved != nil {
		t.Fatal("a refused profile was saved")
	}

	res := sendJSON(mux, http.MethodPut, "/api/jobs/applicant-profile", map[string]any{
		"email": "ada@example.com", "linkedinUrl": "linkedin.com/in/ada", "githubUrl": "https://github.com/ada",
	})
	if res.Code != http.StatusOK || store.saved == nil {
		t.Fatalf("valid profile: status %d %s", res.Code, res.Body.String())
	}
	if store.saved.LinkedInURL != "https://linkedin.com/in/ada" || store.saved.GitHubURL != "https://github.com/ada" {
		t.Fatalf("links not normalized: %q %q", store.saved.LinkedInURL, store.saved.GitHubURL)
	}

	// An entry saved before these checks never blocks saving another field.
	store.stored = &ApplicantProfile{Email: "legacy-at-example", PortfolioURL: "my site"}
	store.saved = nil
	res = sendJSON(mux, http.MethodPut, "/api/jobs/applicant-profile", map[string]any{
		"email": "legacy-at-example", "portfolioUrl": "my site", "fullName": "Ada Lovelace",
	})
	if res.Code != http.StatusOK || store.saved == nil || store.saved.FullName != "Ada Lovelace" {
		t.Fatalf("unchanged legacy values blocked the save: status %d %s", res.Code, res.Body.String())
	}
}

func TestProfileFieldErrorsReadAsSentences(t *testing.T) {
	gpa, scale := 5.0, 4.0
	for _, p := range []ApplicantProfile{
		{EmploymentStatus: "astronaut"},
		{StartMode: "date", StartDate: "soon"},
		{DateOfBirth: "2025-01-01"},
		{CompCurrency: "XYZ"},
		{GPA: &gpa, GPAScale: &scale},
	} {
		err := normalizeProfileFields(&p, time.Date(2026, 11, 18, 0, 0, 0, 0, time.UTC))
		if err == nil {
			t.Fatalf("%+v was accepted", p)
		}
		msg := err.Error()
		if msg == "" || msg[0] < 'A' || msg[0] > 'Z' || !strings.HasSuffix(msg, ".") {
			t.Fatalf("message %q is not a sentence", msg)
		}
	}
}

func TestNormalizeProfileURL(t *testing.T) {
	for in, want := range map[string]string{
		"":                       "",
		"github.com/ada":         "https://github.com/ada",
		"http://ada.dev":         "http://ada.dev",
		"https://ada.dev/work?x": "https://ada.dev/work?x",
	} {
		if got, ok := normalizeProfileURL(in); !ok || got != want {
			t.Fatalf("normalizeProfileURL(%q) = %q, %v; want %q", in, got, ok, want)
		}
	}
	for _, bad := range []string{"javascript:alert(1)", "mailto:ada@example.com", "ada dev", "localhost", "ftp://ada.dev"} {
		if _, ok := normalizeProfileURL(bad); ok {
			t.Fatalf("normalizeProfileURL(%q) was accepted", bad)
		}
	}
}
