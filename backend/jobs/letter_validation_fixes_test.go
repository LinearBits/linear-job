package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
)

func TestSingleBracketPlaceholdersAreUnfinished(t *testing.T) {
	for _, value := range []string{
		"Dear [Company Name] team,",
		"I bring experience in [specific field or industry].",
		"Sincerely,\n[Your Name]",
		"I cut latency by [X%] last year.",
		"See [Portfolio](https://example.com) and apply at [Company].",
	} {
		if !hasUnresolvedTemplateFields(value) {
			t.Fatalf("placeholder in %q was not detected", value)
		}
	}
	for _, value := range []string{
		"I delivered a verified result.",
		"As shown in prior work [1], and later [2-3].",
		"See my [Portfolio](https://example.com/me) for details.",
		"Loop over items[i] and match a[href] selectors.",
		"[x] Ships weekly",
		"The memo said \"recieve\" [sic] twice.", //nolint:misspell // intentional [sic] misspelling fixture
		"I trimmed the intro [...] to fit.",
		`<!--[if mso]><table><tr><td><![endif]--><p class="lb-p">Plain letter.</p><!--[if mso]></td></tr></table><![endif]-->`,
		`<style>[data-ogsc] .lb-p{color:#fff}</style><p>Plain letter.</p>`,
	} {
		if hasUnresolvedTemplateFields(value) {
			t.Fatalf("finished text %q was flagged as a placeholder (%q)", value, firstBracketPlaceholder(value))
		}
	}
}

func TestEmailApplyHTMLWithFinishedLetterIsNotFlagged(t *testing.T) {
	app := &Application{JobTitle: "Platform Engineer", JobCompany: "Acme"}
	_, text, html, err := buildApplyEmailContent(&ApplicantProfile{FullName: "Candidate"}, app, "A completed letter citing [1].")
	if err != nil {
		t.Fatal(err)
	}
	if reason := emailApplyContentReviewReason(EmailApplyOperation{BodyText: text, BodyHTML: html}); reason != "" {
		t.Fatalf("finished email held for review: %s (%q)", reason, firstBracketPlaceholder(html))
	}
	if _, _, _, err := buildApplyEmailContent(&ApplicantProfile{}, app, "Dear [Company Name] team,"); err == nil {
		t.Fatal("letter with a single-bracket placeholder was accepted for email apply")
	}
}

func TestCoverLetterRefineReportsPlaceholders(t *testing.T) {
	reply := "Dear [Company Name] team, I am excited to apply."
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []map[string]any{{"message": map[string]string{"content": reply}}},
		})
	}))
	defer server.Close()
	t.Setenv("OPENAI_BASE_URL", server.URL)
	// Platform AI (routed to the fake through OPENAI_BASE_URL) is staff-only.
	staff := proProfile()
	staff.IsAdmin = true
	h := newTestHandler(nil, fakeAuth{p: staff}, nil, &companionPlanProfiles{profile: staff},
		resumeopenai.NewClientWithKey("platform-test"), nil)
	mux := http.NewServeMux()
	h.Register(mux)
	refine := func() map[string]any {
		t.Helper()
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/api/jobs/cover-letters/refine",
			bytes.NewBufferString(`{"text":"Dear Acme team, I am excited.","instruction":"shorter"}`)))
		if res.Code != http.StatusOK {
			t.Fatalf("refine status = %d: %s", res.Code, res.Body.String())
		}
		var body map[string]any
		_ = json.Unmarshal(res.Body.Bytes(), &body)
		return body
	}
	if got := refine(); got["hasPlaceholders"] != true {
		t.Fatalf("refine with a placeholder: %v", got)
	}
	reply = "Dear Acme team, I am excited to apply."
	if got := refine(); got["hasPlaceholders"] != false {
		t.Fatalf("refine without a placeholder: %v", got)
	}
}

// Store is nil, so a save would panic: a generated letter with a placeholder
// comes back unsaved, with the reason.
func TestGenerateAndSaveReturnsAnUnfinishedDraft(t *testing.T) {
	const draft = "Dear [Company Name] team, I am excited to apply."
	calls := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls++
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []map[string]any{{"message": map[string]string{"content": draft}}},
		})
	}))
	defer server.Close()
	t.Setenv("OPENAI_BASE_URL", server.URL)
	staff := proProfile()
	staff.IsAdmin = true
	h := newTestHandler(nil, fakeAuth{p: staff}, ownedResumeSource{id: testResumeID}, &companionPlanProfiles{profile: staff},
		resumeopenai.NewClientWithKey("platform-test"), nil)
	mux := http.NewServeMux()
	h.Register(mux)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/api/jobs/cover-letters/generate", bytes.NewBufferString(
		`{"resumeId":"`+testResumeID+`","jobTitle":"Engineer","company":"Acme","jobDescription":"Build and run Go services for our payments team in Toronto, from design to on-call.","save":true}`)))
	var body map[string]any
	if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil || res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	if body["body"] != draft || body["hasPlaceholders"] != true || body["coverLetter"] != nil ||
		body["unsavedReason"] != "Replace [Company Name] with your own words before saving." {
		t.Fatalf("draft = %v", body)
	}
	if calls != 1 {
		t.Fatalf("AI calls = %d, want 1", calls)
	}
}

type brokenLetterStore struct{ Store }

func (brokenLetterStore) CreateCoverLetter(context.Context, string, *string, string, string, string, string, string, string, string) (CoverLetter, error) {
	return CoverLetter{}, errors.New("database is down")
}

func TestGenerateAndSaveReturnsTheLetterWhenItCannotBeSaved(t *testing.T) {
	const draft = "Dear Acme team, I am excited to apply."
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []map[string]any{{"message": map[string]string{"content": draft}}},
		})
	}))
	defer server.Close()
	t.Setenv("OPENAI_BASE_URL", server.URL)
	staff := proProfile()
	staff.IsAdmin = true
	h := newTestHandler(brokenLetterStore{}, fakeAuth{p: staff}, ownedResumeSource{id: testResumeID}, &companionPlanProfiles{profile: staff},
		resumeopenai.NewClientWithKey("platform-test"), nil)
	mux := http.NewServeMux()
	h.Register(mux)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/api/jobs/cover-letters/generate", bytes.NewBufferString(
		`{"resumeId":"`+testResumeID+`","jobTitle":"Engineer","company":"Acme","jobDescription":"Build and run Go services for our payments team in Toronto, from design to on-call.","save":true}`)))
	var body map[string]any
	if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil || res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	if body["body"] != draft || body["coverLetter"] != nil || body["unsavedReason"] == nil {
		t.Fatalf("draft = %v", body)
	}
}

// coverLetterJobStore answers the job visibility check; nothing else is called
// before the handler decides.
type coverLetterJobStore struct {
	Store
	visible bool
}

func (s coverLetterJobStore) JobVisibleTo(context.Context, string, string) (bool, error) {
	return s.visible, nil
}

func TestCreateCoverLetterForUnknownJobIs404(t *testing.T) {
	h := newTestHandler(coverLetterJobStore{}, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/api/jobs/cover-letters",
		bytes.NewBufferString(`{"body":"x","jobId":"00000000-0000-0000-0000-000000000000"}`)))
	if res.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want 404: %s", res.Code, res.Body.String())
	}
}

func TestUpdateRoutesKeepCreateValidation(t *testing.T) {
	h := newTestHandler(nil, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	const id = "11111111-1111-1111-1111-111111111111"
	for _, tc := range []struct{ name, method, path, body string }{
		{"blank question", http.MethodPatch, "/api/jobs/answers/" + id, `{"question":"  "}`},
		{"unknown category", http.MethodPatch, "/api/jobs/answers/" + id, `{"category":"bogus"}`},
		{"blank letter body", http.MethodPatch, "/api/jobs/cover-letters/" + id, `{"body":""}`},
		{"letter placeholder", http.MethodPatch, "/api/jobs/cover-letters/" + id, `{"body":"Dear [Company Name] team"}`},
		{"string extra", http.MethodPut, "/api/jobs/applicant-profile", `{"extra":"str"}`},
		{"array extra", http.MethodPut, "/api/jobs/applicant-profile", `{"extra":[1,2]}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			res := httptest.NewRecorder()
			mux.ServeHTTP(res, httptest.NewRequest(tc.method, tc.path, bytes.NewBufferString(tc.body)))
			if res.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want 400: %s", res.Code, res.Body.String())
			}
		})
	}
}

func TestValidProfileExtra(t *testing.T) {
	for raw, want := range map[string]bool{
		``: true, `null`: true, ` {} `: true, `{"activeResumeId":"x"}`: true,
		`"str"`: false, `[1]`: false, `3`: false, `true`: false,
	} {
		if got := validProfileExtra(json.RawMessage(raw)); got != want {
			t.Fatalf("validProfileExtra(%q) = %v, want %v", raw, got, want)
		}
	}
}

func TestProofCountsOnlyAnsweredFields(t *testing.T) {
	answers := []RunAnswer{
		{Key: "a", Answer: "Yes", Source: "profile"},
		{Key: "b", Answer: "Jane", Source: "profile"},
		{Key: "c", Answer: "", Source: "none"},
		{Key: "d", Answer: "  ", Source: "none"},
		{Key: "e", Answer: "Go", Source: "library"},
		{Key: "f", Answer: "Remote", Source: "ai"},
	}
	if got := countAnsweredRunAnswers(answers); got != 4 {
		t.Fatalf("answered = %d, want 4", got)
	}
}

func TestSubmissionEvidence(t *testing.T) {
	for _, tc := range []struct {
		name string
		run  AIApplyRun
		want string
	}{
		{"runner captured confirmation", AIApplyRun{Channel: "browser", ConfirmationSnippet: "Thanks for applying"}, "employer_confirmation"},
		{"runner captured code", AIApplyRun{Channel: "browser", Confirmation: "APP-123"}, "employer_confirmation"},
		{"nothing captured", AIApplyRun{Channel: "browser"}, "none"},
		{"email relay", AIApplyRun{Channel: "email", Confirmation: "Emailed Acme"}, "email_sent"},
		{"finished by hand", AIApplyRun{Channel: "browser", Reason: "finished by you", ConfirmationSnippet: "Candidate-confirmed submission"}, "self_reported"},
	} {
		if got := submissionEvidence(&tc.run); got != tc.want {
			t.Fatalf("%s: evidence = %q, want %q", tc.name, got, tc.want)
		}
	}
}

func TestRunDocumentsReportTheLatestResumeTheRunnerAttaches(t *testing.T) {
	h := &Handler{resumes: &fakeExtensionResumeLookup{resumeID: "44444444-4444-4444-4444-444444444444"}}
	docs := h.runResumeDocuments(context.Background(), testProfileID, &Application{ID: testAppID})
	if docs["resumeId"] != "44444444-4444-4444-4444-444444444444" || docs["resumeSource"] != "latest" ||
		docs["resumeAttached"] != true || docs["tailored"] != false || docs["resumeFilename"] != "alex_resume.pdf" {
		t.Fatalf("documents = %v", docs)
	}
	none := (&Handler{resumes: &fakeExtensionResumeLookup{}}).runResumeDocuments(context.Background(), testProfileID, &Application{ID: testAppID})
	if none["resumeAttached"] != false || none["resumeId"] != nil {
		t.Fatalf("no résumé: documents = %v", none)
	}
}
