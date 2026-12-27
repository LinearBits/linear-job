package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
)

// runAnswerStore is the runner harness with a vault, an answer library and the
// typed answer of a waiting run.
type runAnswerStore struct {
	*reviewStore
	vault     *ApplicantProfile
	library   []Answer
	saved     []Answer
	createErr error
	queued    []string
	dismissed []string
	typed     []ReviewedAnswer
	settled   bool
}

func (s *runAnswerStore) GetApplicantProfile(context.Context, string) (*ApplicantProfile, error) {
	return s.vault, nil
}
func (s *runAnswerStore) ListAnswers(context.Context, string) ([]Answer, error) {
	return s.library, nil
}
func (s *runAnswerStore) CreateAnswer(_ context.Context, _, category, question, answer string, _ bool) (Answer, error) {
	if s.createErr != nil {
		return Answer{}, s.createErr
	}
	saved := Answer{Category: category, Question: question, Answer: answer}
	s.saved = append(s.saved, saved)
	return saved, nil
}
func (s *runAnswerStore) RecordAnswerRequests(_ context.Context, _, _, _, _ string, questions []aiQuestion) error {
	for _, q := range questions {
		s.queued = append(s.queued, q.Label)
	}
	return nil
}
func (s *runAnswerStore) DismissAnswerRequest(_ context.Context, _, key string) (bool, error) {
	s.dismissed = append(s.dismissed, key)
	return true, nil
}
func (s *runAnswerStore) AnswerAIApplyRun(_ context.Context, _, _ string, answers []ReviewedAnswer) (bool, error) {
	if s.settled {
		return false, nil
	}
	s.typed = answers
	s.run.Approved, s.run.ApprovedAnswers = true, answers
	return true, nil
}

func newRunAnswerStore(rows ...RunAnswer) *runAnswerStore {
	return &runAnswerStore{reviewStore: newReviewStore("ljx_run_answer", true, rows...), vault: &ApplicantProfile{FullName: "Sam Rivera"}}
}

func waitingRun(reason string, rows ...RunAnswer) *runAnswerStore {
	s := newRunAnswerStore(rows...)
	s.run.Status, s.run.Reason = aiRunNeedsUser, reason
	s.appByID = &Application{ID: testAppID, JobID: testJobID, Status: "saved"}
	s.jobDetail = &JobDetail{JobSummary: JobSummary{ID: testJobID, Status: "active"}}
	return s
}

func postRunAnswer(t *testing.T, store *runAnswerStore, question, answer string, save bool) *httptest.ResponseRecorder {
	t.Helper()
	body, err := json.Marshal(map[string]any{"question": question, "answer": answer, "saveToLibrary": save})
	if err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	possibleSubmitMux(t, store).ServeHTTP(rec, httptest.NewRequest(http.MethodPost,
		"/api/jobs/ai-apply/runs/"+store.run.ID+"/answer", strings.NewReader(string(body))))
	return rec
}

func askRunner(t *testing.T, store *runAnswerStore, questions ...aiQuestion) []aiAnswer {
	t.Helper()
	body, err := json.Marshal(map[string]any{"runnerId": "runner-1", "questions": questions})
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/ai-apply/runs/"+store.run.ID+"/answers", strings.NewReader(string(body)))
	req.Header.Set("Authorization", "Bearer ljx_run_answer")
	rec := httptest.NewRecorder()
	possibleSubmitMux(t, store).ServeHTTP(rec, req)
	var out struct {
		Answers []aiAnswer `json:"answers"`
	}
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &out) != nil || len(out.Answers) != len(questions) {
		t.Fatalf("answers = %d (%s)", rec.Code, rec.Body.String())
	}
	return out.Answers
}

const whyUs = "Why do you want to work here?"

func TestTypedAnswerIsKeptOnTheRunAndQueuedAgain(t *testing.T) {
	store := waitingRun("unknown-field:"+whyUs,
		RunAnswer{Key: normalizeQuestion(whyUs), Label: whyUs, FieldType: "textarea", Source: "none"},
		RunAnswer{Key: "tell us more", Label: "Tell us more", Answer: "More.", Source: "ai"})
	store.run.Approved, store.run.ApprovedAnswers = true, []ReviewedAnswer{{Question: "Earlier?", Answer: "Yes."}}
	rec := postRunAnswer(t, store, whyUs, " I use the product. ", true)
	var out struct {
		Run AIApplyRun `json:"run"`
	}
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &out) != nil || out.Run.Status != aiRunQueued || store.requeues != 1 {
		t.Fatalf("answer = %d (%s) requeues=%d", rec.Code, rec.Body.String(), store.requeues)
	}
	if want := []ReviewedAnswer{{Question: whyUs, Answer: "I use the product."}, {Question: "Earlier?", Answer: "Yes."}}; !slices.Equal(store.typed, want) {
		t.Fatalf("stored = %+v, want %+v", store.typed, want)
	}
	if len(store.saved) != 0 {
		t.Fatalf("a motivation answer went to the library: %+v", store.saved)
	}
	if want := []string{normalizeQuestion(whyUs) + "=corrected:I use the product."}; !slices.Equal(store.reviewed, want) {
		t.Fatalf("reviewed = %v, want only the typed answer", store.reviewed)
	}
	if held := answersAwaitingReview(store.answers); len(held) != 1 || held[0].Question != "Tell us more" {
		t.Fatalf("still to review = %+v", held)
	}
	store.run.Status = aiRunRunning
	if got := askRunner(t, store, aiQuestion{Label: whyUs, Type: "textarea"}); got[0].Answer != "I use the product." || got[0].Source != aiAnswerSourceApproved {
		t.Fatalf("next attempt = %+v", got)
	}
}

func TestTypedAnswerIsSavedToTheLibraryWhenItFitsOtherForms(t *testing.T) {
	const label = "Which shift do you prefer?"
	store := waitingRun("unknown-field:" + label)
	if rec := postRunAnswer(t, store, label, "Evenings", true); rec.Code != http.StatusOK || store.requeues != 1 {
		t.Fatalf("answer = %d (%s)", rec.Code, rec.Body.String())
	}
	if len(store.saved) != 1 || store.saved[0].Question != label || store.saved[0].Answer != "Evenings" || len(store.dismissed) != 1 {
		t.Fatalf("library = %+v dismissed = %v", store.saved, store.dismissed)
	}

	store = waitingRun("unknown-field:" + label)
	if rec := postRunAnswer(t, store, label, "Evenings", false); rec.Code != http.StatusOK || len(store.saved) != 0 {
		t.Fatalf("answer = %d (%s), library = %+v", rec.Code, rec.Body.String(), store.saved)
	}

	store = waitingRun("unknown-field:" + label)
	store.createErr = context.DeadlineExceeded
	if rec := postRunAnswer(t, store, label, "Evenings", true); rec.Code != http.StatusInternalServerError || store.requeues != 0 || len(store.typed) != 1 {
		t.Fatalf("failed library save = %d (%s) requeues=%d typed=%v", rec.Code, rec.Body.String(), store.requeues, store.typed)
	}
}

func TestTypedAnswerIsFiledUnderTheChosenCategory(t *testing.T) {
	const label = "Which shift do you prefer?"
	post := func(store *runAnswerStore, category string) *httptest.ResponseRecorder {
		body := `{"question":"` + label + `","answer":"Evenings","saveToLibrary":true,"category":"` + category + `"}`
		rec := httptest.NewRecorder()
		possibleSubmitMux(t, store).ServeHTTP(rec, httptest.NewRequest(http.MethodPost,
			"/api/jobs/ai-apply/runs/"+store.run.ID+"/answer", strings.NewReader(body)))
		return rec
	}
	for category, want := range map[string]string{"relocation": "relocation", "": "general"} {
		store := waitingRun("unknown-field:" + label)
		if rec := post(store, category); rec.Code != http.StatusOK || len(store.saved) != 1 || store.saved[0].Category != want {
			t.Fatalf("%q: answer = %d (%s) saved = %+v, want %s", category, rec.Code, rec.Body.String(), store.saved, want)
		}
	}
	store := waitingRun("unknown-field:" + label)
	if rec := post(store, "private"); rec.Code != http.StatusBadRequest || store.requeues != 0 || store.typed != nil {
		t.Fatalf("unknown category = %d (%s) requeues=%d", rec.Code, rec.Body.String(), store.requeues)
	}
}

func TestTypedAnswerFindsTheQuestionACutLabelNames(t *testing.T) {
	label := "How many years have you worked with distributed systems in production, and in which roles did you lead that work?"
	cut := strings.TrimSpace(label[:80])
	store := waitingRun("unknown-field:"+cut, RunAnswer{Key: normalizeQuestion(label), Label: label, FieldType: "text", Source: "none"})
	if rec := postRunAnswer(t, store, cut, "Six", true); rec.Code != http.StatusOK {
		t.Fatalf("answer = %d (%s)", rec.Code, rec.Body.String())
	}
	if len(store.typed) != 1 || store.typed[0].Question != label || len(store.saved) != 1 || store.saved[0].Question != label {
		t.Fatalf("typed = %+v saved = %+v, want the whole label", store.typed, store.saved)
	}
	rows := []RunAnswer{{Label: label, Source: "none"}, {Label: label + " Please explain.", Source: "none"}}
	if got := askedQuestion(rows, cut); got != nil {
		t.Fatalf("a cut label that two questions start with named %q", got.Label)
	}
	if got := askedQuestion(rows, "How many years"); got != nil {
		t.Fatalf("a short whole label named %q", got.Label)
	}
}

func TestTypedAnswerMustFitTheField(t *testing.T) {
	cases := []struct {
		name, answer, want, stored string
		row                        RunAnswer
	}{
		{"option", "yes", "", "Yes", RunAnswer{FieldType: "radio", Options: []string{"Yes", "No"}}},
		{"not an option", "Maybe", "Use the form's own choices: Yes, No.", "", RunAnswer{FieldType: "radio", Options: []string{"Yes", "No"}}},
		{"several options", "Go and Python", "", "Go\nPython", RunAnswer{FieldType: "checkbox", Options: []string{"Go", "Python", "Rust"}}},
		{"unlisted select value", "Springfield", "", "Springfield", RunAnswer{FieldType: "select", Options: []string{"Aachen", "Aalen"}}},
		{"date", "February 1, 2027", "", "2027-02-01", RunAnswer{FieldType: "date"}},
		{"not a date", "Soon", "Enter the full date", "", RunAnswer{FieldType: "date"}},
		{"number", "120,000 USD", "", "120000", RunAnswer{FieldType: "number"}},
		{"not one number", "100-120", "Enter one number", "", RunAnswer{FieldType: "number"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			tc.row.Label, tc.row.Key, tc.row.Source = "Your pick", "your pick", "none"
			store := waitingRun("unknown-field:Your pick", tc.row)
			rec := postRunAnswer(t, store, "Your pick", tc.answer, false)
			if tc.want != "" {
				if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), tc.want) || store.requeues != 0 || store.typed != nil {
					t.Fatalf("answer = %d (%s), want 400 %q", rec.Code, rec.Body.String(), tc.want)
				}
				return
			}
			if rec.Code != http.StatusOK || len(store.typed) != 1 || store.typed[0].Answer != tc.stored {
				t.Fatalf("answer = %d (%s) stored = %+v, want %q", rec.Code, rec.Body.String(), store.typed, tc.stored)
			}
		})
	}
}

func TestTypedAnswerIsRefusedWhenTheRunCannotUseIt(t *testing.T) {
	question := "unknown-field:Which shift do you prefer?"
	other := waitingRun("captcha")
	settled := waitingRun(question)
	settled.settled = true
	file := waitingRun("unknown-field:Transcript")
	file.run.Steps = append(file.run.Steps, AIApplyStep{Step: "upload"})
	sent := waitingRun(question)
	sent.run.Steps = append(sent.run.Steps, AIApplyStep{Step: "submit"})
	for _, tc := range []struct {
		name, want string
		store      *runAnswerStore
	}{
		{"another reason", `"not_awaiting_answer"`, other},
		{"settled meanwhile", `"not_awaiting_answer"`, settled},
		{"a file is missing", `"file_required"`, file},
		{"may have been sent", "check the employer site", sent},
	} {
		rec := postRunAnswer(t, tc.store, "Which shift do you prefer?", "Evenings", true)
		if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), tc.want) || tc.store.requeues != 0 || tc.store.typed != nil || tc.store.saved != nil {
			t.Fatalf("%s: %d (%s) requeues=%d typed=%v", tc.name, rec.Code, rec.Body.String(), tc.store.requeues, tc.store.typed)
		}
	}
	for _, bad := range [][2]string{{"  ", "Evenings"}, {"Your signature", "Sam"}, {"Which shift do you prefer?", " "}} {
		store := waitingRun(question)
		if rec := postRunAnswer(t, store, bad[0], bad[1], false); rec.Code != http.StatusBadRequest || store.typed != nil {
			t.Fatalf("%q = %d (%s)", bad, rec.Code, rec.Body.String())
		}
	}
}

func getRunAnswers(t *testing.T, store *runAnswerStore) (out struct {
	Answers     []RunAnswer `json:"answers"`
	MissingFile *string     `json:"missingFile"`
}) {
	t.Helper()
	rec := httptest.NewRecorder()
	possibleSubmitMux(t, store).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/jobs/ai-apply/runs/"+store.run.ID+"/answers", nil))
	if err := json.Unmarshal(rec.Body.Bytes(), &out); rec.Code != http.StatusOK || err != nil || !strings.Contains(rec.Body.String(), `"reusable"`) {
		t.Fatalf("run answers = %d (%s): %v", rec.Code, rec.Body.String(), err)
	}
	return out
}

func TestRunAnswersSayWhichOnesTheLibraryReuses(t *testing.T) {
	store := waitingRun("unknown-field:x",
		RunAnswer{Key: "a", Label: "Which shift do you prefer?"},
		RunAnswer{Key: "b", Label: whyUs},
		RunAnswer{Key: "c", Label: whyUs, Options: []string{"Mission", "Pay"}},
		RunAnswer{Key: "d", Label: "I certify that this is true", Options: []string{"Yes", "No"}},
		RunAnswer{Key: "e", Label: "Are you authorized to work in the country where this job is located?"})
	store.vault.AuthorizedCountries = []string{"United States"}
	store.jobDetail = &JobDetail{JobSummary: JobSummary{ID: testJobID, Country: "Germany"}}
	store.run.JobID = testJobID
	out := getRunAnswers(t, store)
	for i, want := range []bool{true, false, true, false, false} {
		if out.Answers[i].Reusable != want {
			t.Errorf("%q reusable = %v, want %v", out.Answers[i].Label, out.Answers[i].Reusable, want)
		}
	}
	if out.MissingFile != nil {
		t.Fatalf("missing file = %q for a question", *out.MissingFile)
	}
}

func TestMissingFileIsToldApartFromAQuestion(t *testing.T) {
	store := newRunAnswerStore(RunAnswer{Key: "a", Label: "Which shift do you prefer?"})
	store.run.Steps = append(store.run.Steps, AIApplyStep{Step: "upload"})
	rec := postRunnerFinish(t, store, "ljx_run_answer", store.run.ID, `{"runnerId":"runner-1","outcome":"needs_user","reason":"unknown-field:Transcript","missingFile":"Transcript"}`)
	if rec.Code != http.StatusOK || len(store.finished) != 1 || store.finished[0] != "needs_user unknown-field:Transcript" {
		t.Fatalf("finish = %d (%s) finished=%v", rec.Code, rec.Body.String(), store.finished)
	}
	if len(store.notifications) != 1 || !strings.Contains(store.notifications[0], "needs a file for “Transcript”") || strings.Contains(store.notifications[0], "your answer") {
		t.Fatalf("notifications = %v", store.notifications)
	}
	store.run.Status, store.run.Reason = aiRunNeedsUser, "unknown-field:Transcript"
	if out := getRunAnswers(t, store); out.MissingFile == nil || *out.MissingFile != "Transcript" {
		t.Fatalf("missing file = %v", out.MissingFile)
	}
}

func TestFinishRestoresTheQuestionAnOlderExtensionCut(t *testing.T) {
	label := "How many years have you worked with distributed systems in production, and in which roles did you lead that work?"
	store := newRunAnswerStore(RunAnswer{Key: normalizeQuestion(label), Label: label, Source: "none"})
	rec := postRunnerFinish(t, store, "ljx_run_answer", store.run.ID, `{"runnerId":"runner-1","outcome":"needs_user","reason":"unknown-field:`+label[:80]+`"}`)
	if rec.Code != http.StatusOK || len(store.finished) != 1 || store.finished[0] != "needs_user unknown-field:"+label {
		t.Fatalf("finish = %d (%s) finished=%v", rec.Code, rec.Body.String(), store.finished)
	}
}

func TestRunnerReusesASavedChoiceForAMotivationQuestion(t *testing.T) {
	const label = "What interests you about this role?"
	store := newRunAnswerStore()
	store.library = []Answer{{Question: label, Answer: "Mission"}}
	got := askRunner(t, store,
		aiQuestion{Key: "select", Label: label, Type: "select", Options: []string{"Mission", "Pay"}})
	if got[0].Answer != "Mission" || got[0].Source != "library" {
		t.Fatalf("select = %+v, want the saved choice", got[0])
	}
	if got := askRunner(t, store, aiQuestion{Label: label, Type: "textarea"}); got[0].Source == "library" {
		t.Fatalf("free text = %+v, reused another employer's motivation", got[0])
	}
	store.library = nil
	askRunner(t, store, aiQuestion{Label: label, Type: "select", Options: []string{"Mission", "Pay"}})
	if !slices.Equal(store.queued, []string{label}) {
		t.Fatalf("queued questions = %v", store.queued)
	}
}

func TestEveryDraftOfARunIsRecordedForReviewOrWithheld(t *testing.T) {
	long := strings.Repeat("Tell us about a project you led ", 20)
	questions := []aiQuestion{
		{Label: "志望動機 (200字以内)"}, {Label: "自己PR (200字以内)"}, {Label: "لماذا تريد العمل معنا؟"},
		{Label: "志望動機 (200字以内)"}, {Label: "???"}, {Label: long + "at work"}, {Label: long + "at school"},
	}
	answers := make([]aiAnswer, len(questions))
	for i := range answers {
		answers[i] = aiAnswer{Key: string(rune('a' + i)), Answer: "Draft " + string(rune('a'+i)), Source: "ai", Provider: "platform"}
	}
	store := newRunAnswerStore()
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, aiApplyProfiles{p: proProfile()}, nil, nil)
	if !h.recordRunnerAnswers(context.Background(), testProfileID, store.run, questions, answers) {
		t.Fatal("answers were not recorded")
	}
	var recorded []string
	for _, row := range store.recordedRuns[0] {
		recorded = append(recorded, row.Answer)
	}
	if want := []string{"Draft a", "Draft b", "Draft c", "Draft f"}; !slices.Equal(recorded, want) {
		t.Fatalf("recorded = %q, want %q", recorded, want)
	}
	for i, want := range []string{"Draft a", "Draft b", "Draft c", "Draft a", "", "Draft f", ""} {
		if a := answers[i]; a.Answer != want || (want == "") != (a.Source == "none") || a.Key != string(rune('a'+i)) {
			t.Errorf("answer %d = %+v, want %q", i, a, want)
		}
	}
}

func TestRunnerLeavesWorkAuthorizationAbroadToTheCandidate(t *testing.T) {
	const here, sponsor = "Are you authorized to work in the country where this job is located?", "Will you require visa sponsorship?"
	yes, no := true, false
	for _, tc := range []struct {
		name, country string
		listed        []string
		workMode      string
		location      string
		want          string
	}{
		{name: "abroad", country: "Germany", listed: []string{"United States"}, want: "none"},
		{name: "at home", country: "United States", listed: []string{"United States"}, want: "profile"},
		{name: "country unknown", listed: []string{"United States"}, want: "profile"},
		{name: "no countries listed", country: "Germany", want: "profile"},
		{name: "remote anywhere", country: "Germany", listed: []string{"United States"}, workMode: "remote", location: "Remote, worldwide", want: "profile"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := newRunAnswerStore()
			store.vault.WorkAuthorized, store.vault.NeedsSponsorship, store.vault.AuthorizedCountries = &yes, &no, tc.listed
			store.run.JobID = testJobID
			store.jobDetail = &JobDetail{JobSummary: JobSummary{ID: testJobID, Country: tc.country, WorkMode: tc.workMode, Location: tc.location}}
			got := askRunner(t, store, aiQuestion{Label: here, Type: "text"}, aiQuestion{Label: sponsor, Type: "text"})
			if got[0].Source != tc.want || got[1].Source != tc.want {
				t.Fatalf("answers = %+v, want source %s", got, tc.want)
			}
			store.library = []Answer{{Question: here, Answer: "Yes"}}
			wantSaved := map[string]string{"none": "none", "profile": "library"}[tc.want]
			if got := askRunner(t, store, aiQuestion{Label: here, Type: "text"}); got[0].Source != wantSaved {
				t.Fatalf("saved general answer = %+v, want %s", got[0], wantSaved)
			}
			store.vault.NeedsSponsorship = &yes
			if got := askRunner(t, store, aiQuestion{Label: sponsor, Type: "text"}); got[0].Answer != "Yes" {
				t.Fatalf("needs sponsorship = %+v", got[0])
			}
		})
	}
}

func TestRunnerAnswersFitDateNumberAndMultipleChoiceFields(t *testing.T) {
	store := newRunAnswerStore()
	store.library = []Answer{
		{Question: "Earliest start", Answer: "February 1, 2027"}, {Question: "Graduation day", Answer: "03/04/2020"},
		{Question: "Target pay", Answer: "$120,000"}, {Question: "Pay range", Answer: "100k-120k"},
		{Question: "Languages used", Answer: "Python; Go"}, {Question: "Teams", Answer: "Research and Development, Sales"},
		{Question: "Tools", Answer: "Python, Cobol"},
	}
	languages := []string{"Go", "Python", "Rust"}
	got := askRunner(t, store,
		aiQuestion{Label: "Earliest start", Type: "date"}, aiQuestion{Label: "Graduation day", Type: "date"},
		aiQuestion{Label: "Target pay", Type: "number"}, aiQuestion{Label: "Pay range", Type: "number"},
		aiQuestion{Label: "Languages used", Type: "checkbox", Options: languages, Multiple: true},
		aiQuestion{Label: "Teams", Type: "select", Options: []string{"Sales", "Research and Development"}, Multiple: true},
		aiQuestion{Label: "Tools", Type: "checkbox", Options: languages},
		aiQuestion{Label: "Describe a hard week", Type: "date"})
	want := []string{"2027-02-01", "", "120000", "", "Python\nGo", "Research and Development\nSales", "", ""}
	for i, text := range want {
		if got[i].Answer != text || (text == "") != (got[i].Source == "none") {
			t.Errorf("answer %d = %+v, want %q", i, got[i], text)
		}
	}
}

func TestRunnerFillsTheConfirmEmailField(t *testing.T) {
	store := newRunAnswerStore()
	store.vault.ApplyInboxAddress = "sam@apply.example"
	got := askRunner(t, store, aiQuestion{Label: "Confirm your email", Type: "text"}, aiQuestion{Label: "Confirm Email", Type: "text"},
		aiQuestion{Label: "Re-enter email address *", Type: "text"}, aiQuestion{Label: "Do you confirm you read our email policy?", Type: "text"})
	for i, a := range got {
		if (a.Answer == "sam@apply.example" && a.Source == "profile") != (i < 3) {
			t.Errorf("answer %d = %+v", i, a)
		}
	}
}

func TestTypedDemographicAnswerReachesTheRunnerAsSaved(t *testing.T) {
	store := newRunAnswerStore()
	store.run.Approved, store.run.ApprovedAnswers = true, []ReviewedAnswer{{Question: "Gender", Answer: "Decline"}}
	if got := askRunner(t, store, aiQuestion{Label: "Gender", Type: "select", Options: []string{"Woman", "Man", "Decline"}}); got[0].Answer != "Decline" || got[0].Source != "library" {
		t.Fatalf("answer = %+v", got[0])
	}
}
