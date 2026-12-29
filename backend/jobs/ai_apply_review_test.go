package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// reviewStore is the runner and session harness with run answers, the review
// hold and approval.
type reviewStore struct {
	*possibleSubmitFinishStore
	answers      []RunAnswer
	reviewed     []string
	reviewSet    []ReviewedAnswer
	approved     []ReviewedAnswer
	approveMiss  bool
	appended     []string
	requeues     int
	recordedRuns [][]RunAnswer
	recordErr    error
}

func (s *reviewStore) RecordRunAnswers(_ context.Context, _, _ string, answers []RunAnswer) error {
	if s.recordErr != nil {
		return s.recordErr
	}
	s.recordedRuns = append(s.recordedRuns, answers)
	return nil
}
func (s *reviewStore) ListRunAnswers(context.Context, string, string) ([]RunAnswer, error) {
	return s.answers, nil
}
func (s *reviewStore) ReviewRunAnswers(_ context.Context, _, _, key, review, corrected string) (int64, error) {
	s.reviewed = append(s.reviewed, key+"="+review+":"+corrected)
	return 1, nil
}
func (s *reviewStore) RecordAnswerRequests(context.Context, string, string, string, string, []aiQuestion) error {
	return nil
}
func (s *reviewStore) ListAnswerRequests(context.Context, string, int, ...string) ([]AnswerRequest, error) {
	return nil, nil
}
func (s *reviewStore) DismissAnswerRequest(context.Context, string, string) (bool, error) {
	return false, nil
}
func (s *reviewStore) ListRejectionPatterns(context.Context, string) ([]RejectionPattern, error) {
	return nil, nil
}
func (s *reviewStore) ReplaceRejectionHits(context.Context, string, string, []rejectionHit) error {
	return nil
}
func (s *reviewStore) UpsertManualRejectionPattern(context.Context, string, string, string, string) (RejectionPattern, error) {
	return RejectionPattern{}, nil
}
func (s *reviewStore) RemoveRejectionPattern(context.Context, string, string, string) (bool, error) {
	return false, nil
}
func (s *reviewStore) CountAIApplyWaitingForReview(context.Context, string) (int, error) {
	return 0, nil
}
func (s *reviewStore) SetAIApplyReviewAnswers(_ context.Context, _, _, _ string, answers []ReviewedAnswer) (bool, error) {
	s.reviewSet = answers
	return true, nil
}
func (s *reviewStore) ApproveAIApplyRun(_ context.Context, _, _ string, answers []ReviewedAnswer) (bool, error) {
	if s.approveMiss {
		return false, nil
	}
	s.approved = answers
	return true, nil
}
func (s *reviewStore) AppendAIApplyStep(_ context.Context, _, _, _ string, step AIApplyStep, _ time.Duration) (*AIApplyRun, error) {
	s.appended = append(s.appended, step.Step)
	cp := *s.run
	return &cp, nil
}
func (s *reviewStore) RequeueAIApplyRun(context.Context, string, string, bool) (*AIApplyRun, error) {
	s.requeues++
	cp := *s.run
	cp.Status = aiRunQueued
	return &cp, nil
}

func newReviewStore(token string, reviewOn bool, answers ...RunAnswer) *reviewStore {
	s := &reviewStore{possibleSubmitFinishStore: newPossibleSubmitFinishStore(token, "open", "fill"), answers: answers}
	s.run.Channel = "browser"
	s.aiSettings = AIApplySettings{
		Enabled: true, Mode: "manual", ReviewBeforeSubmit: reviewOn,
		Consent: &AIApplyConsent{Version: aiApplyTermsVersion, Actor: aiApplyConsentSelf, At: time.Now()},
	}
	return s
}

func postRunnerEvent(t *testing.T, store Store, token, runID, step string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/ai-apply/runs/"+runID+"/events",
		strings.NewReader(`{"runnerId":"runner-1","step":"`+step+`"}`))
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	possibleSubmitMux(t, store).ServeHTTP(rec, req)
	return rec
}

func TestAnswersAwaitingReviewIncludeOptionFields(t *testing.T) {
	got := answersAwaitingReview([]RunAnswer{
		{Key: "why us", Label: "Why us?", Answer: "Because.", Source: "ai"},
		{Key: "cover", Label: "", Answer: "Dear team", Source: "template"},
		{Key: "salary", Label: "Salary", Answer: "100k", Source: "library"},
		{Key: "visa", Label: "Visa?", Answer: "Yes", Source: "ai", Options: []string{"Yes", "No"}},
		{Key: "reviewed", Label: "Reviewed", Answer: "Ok", Source: "ai", Review: "correct"},
		{Key: "blank", Label: "Blank", Answer: "  ", Source: "ai"},
		{Key: "profile", Label: "Email", Answer: "a@b.test", Source: "profile"},
	})
	want := []ReviewedAnswer{{Question: "Why us?", Answer: "Because."}, {Question: "cover", Answer: "Dear team"}, {Question: "Visa?", Answer: "Yes"}}
	if len(got) != len(want) || got[0] != want[0] || got[1] != want[1] || got[2] != want[2] {
		t.Fatalf("awaiting review = %+v, want %+v", got, want)
	}
}

func TestSubmitEventHoldsARunWithUnapprovedAIAnswers(t *testing.T) {
	const token = "ljx_review_hold"
	pending := RunAnswer{Key: "why us", Label: "Why us?", Answer: "Because.", Source: "ai"}
	cases := []struct {
		name     string
		reviewOn bool
		approved bool
		answers  []RunAnswer
		wantHeld bool
	}{
		{name: "AI answer, review on", reviewOn: true, answers: []RunAnswer{pending}, wantHeld: true},
		{name: "review off", reviewOn: false, answers: []RunAnswer{pending}, wantHeld: true},
		{name: "changed answer", reviewOn: true, approved: true, answers: []RunAnswer{pending}, wantHeld: true},
		{name: "already approved", reviewOn: true, approved: true, answers: []RunAnswer{
			{Key: "why us", Label: "Why us?", Answer: "Mine.", Source: "ai"},
		}},
		{name: "approved, then a new question", reviewOn: true, approved: true, wantHeld: true,
			answers: []RunAnswer{{Key: "anything else", Label: "Anything else?", Answer: "No.", Source: "ai"}, {Label: "Why us?", Answer: "Mine.", Source: "ai"}}},
		{name: "nothing AI wrote", reviewOn: true, answers: []RunAnswer{{Key: "salary", Label: "Salary", Answer: "100k", Source: "library"}}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			store := newReviewStore(token, tc.reviewOn, tc.answers...)
			if tc.approved {
				store.run.Approved, store.run.ApprovedAnswers = true, []ReviewedAnswer{{Question: "why us", Answer: "Mine."}}
			}
			rec := postRunnerEvent(t, store, token, store.run.ID, "submit")
			if !tc.wantHeld {
				if rec.Code != http.StatusOK || strings.Join(store.appended, ",") != "submit" || len(store.finished) != 0 {
					t.Fatalf("event = %d (%s) appended=%v finished=%v, want the submit logged", rec.Code, rec.Body.String(), store.appended, store.finished)
				}
				return
			}
			var out struct {
				Code string `json:"code"`
			}
			if rec.Code != http.StatusConflict || json.Unmarshal(rec.Body.Bytes(), &out) != nil || out.Code != "review_required" {
				t.Fatalf("event = %d (%s), want 409 review_required", rec.Code, rec.Body.String())
			}
			if len(store.appended) != 0 || strings.Join(store.finished, ",") != aiRunNeedsUser+" "+aiApplyReviewReason {
				t.Fatalf("appended=%v finished=%v, want the run held for review", store.appended, store.finished)
			}
			if len(store.reviewSet) != 1 || store.reviewSet[0].Question != firstNonBlank(tc.answers[0].Label) || len(store.notifications) != 1 {
				t.Fatalf("review answers=%+v notes=%v", store.reviewSet, store.notifications)
			}
		})
	}
}

func TestSubmitEventRequiresActiveCandidateConsent(t *testing.T) {
	const token = "ljx_review_consent"
	for _, tc := range []struct {
		name   string
		change func(*AIApplySettings)
	}{
		{name: "disabled", change: func(s *AIApplySettings) { s.Enabled = false }},
		{name: "missing", change: func(s *AIApplySettings) { s.Consent = nil }},
		{name: "expired terms", change: func(s *AIApplySettings) { s.Consent.Version = "old" }},
		{name: "operator", change: func(s *AIApplySettings) { s.Consent.Actor = aiApplyConsentAdmin }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := newReviewStore(token, false)
			tc.change(&store.aiSettings)
			rec := postRunnerEvent(t, store, token, store.run.ID, "submit")
			if rec.Code != http.StatusConflict || len(store.appended) != 0 {
				t.Fatalf("submit without consent = %d, recorded events %v", rec.Code, store.appended)
			}
		})
	}
}

func TestSubmitEventCannotBypassUnavailableReviewStorage(t *testing.T) {
	const token = "ljx_review_offline"
	store := newPossibleSubmitFinishStore(token, "open", "fill")
	store.aiSettings = newReviewStore(token, true).aiSettings
	rec := postRunnerEvent(t, store, token, store.run.ID, "submit")
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("submit with missing review storage = %d, want 503", rec.Code)
	}
}

func TestSubmitEventOnAnotherStepIsNeverHeld(t *testing.T) {
	const token = "ljx_review_fill"
	store := newReviewStore(token, true, RunAnswer{Key: "why us", Label: "Why us?", Answer: "Because.", Source: "ai"})
	if rec := postRunnerEvent(t, store, token, store.run.ID, "fill"); rec.Code != http.StatusOK || len(store.finished) != 0 {
		t.Fatalf("fill = %d finished=%v", rec.Code, store.finished)
	}
}

func postApprove(t *testing.T, store *reviewStore, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/runs/"+store.run.ID+"/approve", strings.NewReader(body))
	rec := httptest.NewRecorder()
	possibleSubmitMux(t, store).ServeHTTP(rec, req)
	return rec
}

func heldForReview(token string) *reviewStore {
	store := newReviewStore(token, true,
		RunAnswer{Key: "why us", Label: "Why us?", Answer: "Because.", Source: "ai"},
		RunAnswer{Key: "tell us more", Label: "Tell us more", Answer: "More.", Source: "ai"})
	store.run.Status, store.run.Reason = aiRunNeedsUser, aiApplyReviewReason
	store.run.ReviewAnswers = []ReviewedAnswer{{Question: "Why us?", Answer: "Because."}, {Question: "Tell us more", Answer: "More."}}
	return store
}

func TestApproveRequeuesWithTheCandidatesAnswers(t *testing.T) {
	store := heldForReview("ljx_approve")
	rec := postApprove(t, store, `{"answers":[{"question":"Why us?","answer":"Because."},{"question":"tell us more","answer":"Much more."}]}`)
	if rec.Code != http.StatusOK || store.requeues != 1 {
		t.Fatalf("approve = %d (%s) requeues=%d", rec.Code, rec.Body.String(), store.requeues)
	}
	if len(store.approved) != 2 || store.approved[1].Answer != "Much more." {
		t.Fatalf("approved = %+v", store.approved)
	}

	// A second hold on the same run keeps the first approval.
	again := heldForReview("ljx_approve_again")
	again.run.Approved, again.run.ApprovedAnswers = true, []ReviewedAnswer{{Question: "Earlier?", Answer: "Yes."}, {Question: "why us", Answer: "Old."}}
	if rec := postApprove(t, again, `{"answers":[{"question":"Why us?","answer":"New."},{"question":"Tell us more","answer":"More."}]}`); rec.Code != http.StatusOK {
		t.Fatalf("second approve = %d (%s)", rec.Code, rec.Body.String())
	}
	if len(again.approved) != 3 || again.approved[0].Answer != "New." || again.approved[2].Question != "Earlier?" {
		t.Fatalf("merged approval = %+v", again.approved)
	}
	if strings.Join(store.reviewed, "|") != "why us=correct:|tell us more=corrected:Much more." {
		t.Fatalf("reviewed = %v, want kept and corrected", store.reviewed)
	}
}

func TestApproveRefusesAnIncompleteOrInvalidApproval(t *testing.T) {
	cases := []struct {
		name, body string
		wantCode   int
		wantBody   string
	}{
		{name: "an answer left out", body: `{"answers":[{"question":"Why us?","answer":"Because."}]}`, wantCode: 422, wantBody: `"answers_incomplete"`},
		{name: "a placeholder left in", body: `{"answers":[{"question":"Why us?","answer":"Because {{company}}."},{"question":"Tell us more","answer":"x"}]}`, wantCode: 400},
		{name: "an empty answer", body: `{"answers":[{"question":"Why us?","answer":" "},{"question":"Tell us more","answer":"x"}]}`, wantCode: 400},
		{name: "no answers", body: `{"answers":[]}`, wantCode: 400},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			store := heldForReview("ljx_approve_bad")
			rec := postApprove(t, store, tc.body)
			if rec.Code != tc.wantCode || !strings.Contains(rec.Body.String(), tc.wantBody) || store.requeues != 0 || store.approved != nil {
				t.Fatalf("approve = %d (%s) requeues=%d approved=%v, want %d", rec.Code, rec.Body.String(), store.requeues, store.approved, tc.wantCode)
			}
		})
	}
}

func TestApproveIsRefusedWhileImpersonating(t *testing.T) {
	store := heldForReview("ljx_approve_impersonated")
	p := proProfile()
	h := newTestHandler(store, impersonatingConnectionAuth{fakeAuth{p: p}}, nil, aiApplyProfiles{p: p}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	req := httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/runs/"+store.run.ID+"/approve",
		strings.NewReader(`{"answers":[{"question":"Why us?","answer":"a"},{"question":"Tell us more","answer":"b"}]}`))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden || store.requeues != 0 || store.approved != nil || store.reviewed != nil {
		t.Fatalf("approve while impersonating = %d (%s) requeues=%d approved=%v reviewed=%v", rec.Code, rec.Body.String(), store.requeues, store.approved, store.reviewed)
	}
}

func TestApproveNeedsARunWaitingOnReview(t *testing.T) {
	waiting := heldForReview("ljx_approve_other")
	waiting.run.Reason = "captcha"
	raced := heldForReview("ljx_approve_raced")
	raced.approveMiss = true
	for name, store := range map[string]*reviewStore{"another reason": waiting, "settled meanwhile": raced} {
		rec := postApprove(t, store, `{"answers":[{"question":"Why us?","answer":"a"},{"question":"Tell us more","answer":"b"}]}`)
		if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), `"not_awaiting_review"`) || store.requeues != 0 {
			t.Fatalf("%s: approve = %d (%s) requeues=%d", name, rec.Code, rec.Body.String(), store.requeues)
		}
	}
}

func TestClaimPacketCarriesApprovedAnswersOnlyForAnApprovedRun(t *testing.T) {
	approved := []ReviewedAnswer{{Question: "Why us?", Answer: "Mine."}}
	if got := packetApprovedAnswers(&AIApplyRun{Approved: true, ApprovedAnswers: approved}); len(got) != 1 || got[0].Answer != "Mine." {
		t.Fatalf("approved run packet = %+v", got)
	}
	if got := packetApprovedAnswers(&AIApplyRun{ApprovedAnswers: approved}); got == nil || len(got) != 0 {
		t.Fatalf("unapproved run packet = %+v, want an empty list", got)
	}
	index := approvedAnswerIndex(&AIApplyRun{Approved: true, ApprovedAnswers: approved})
	if index[normalizeQuestion("why us")] != "Mine." {
		t.Fatalf("index = %v", index)
	}
}

func TestRunnerAnswersFillApprovedAnswersVerbatim(t *testing.T) {
	const token = "ljx_approved_answers"
	store := newReviewStore(token, true)
	store.run.Approved = true
	store.run.ApprovedAnswers = []ReviewedAnswer{{Question: "Why us?", Answer: "My own words."}}
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/ai-apply/runs/"+store.run.ID+"/answers",
		strings.NewReader(`{"runnerId":"runner-1","questions":[{"key":"q1","label":"Why us?","type":"textarea"}]}`))
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	possibleSubmitMux(t, store).ServeHTTP(rec, req)
	var out struct {
		Answers []aiAnswer `json:"answers"`
	}
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &out) != nil || len(out.Answers) != 1 {
		t.Fatalf("answers = %d (%s)", rec.Code, rec.Body.String())
	}
	if out.Answers[0].Answer != "My own words." || out.Answers[0].Source != aiAnswerSourceApproved {
		t.Fatalf("answer = %+v, want the approved text", out.Answers[0])
	}
	for _, batch := range store.recordedRuns {
		for _, a := range batch {
			if a.Source == aiAnswerSourceApproved {
				t.Fatalf("recorded an approved answer again: %+v", a)
			}
		}
	}
}

// The hold at Submit reviews only saved answers, so a draft that could not be
// saved is never handed to the runner while review before submit is on.
func TestRunnerAnswersWithholdDraftsThatCouldNotBeSavedForReview(t *testing.T) {
	const token = "ljx_unsaved_drafts"
	for _, tc := range []struct {
		name      string
		reviewOn  bool
		recordErr error
		want      string
	}{
		{"saved", true, nil, "template"},
		{"save failed", true, errors.New("db down"), "none"},
		{"save failed, review off", false, errors.New("db down"), "none"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := newReviewStore(token, tc.reviewOn)
			store.recordErr = tc.recordErr
			req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/ai-apply/runs/"+store.run.ID+"/answers",
				strings.NewReader(`{"runnerId":"runner-1","questions":[{"key":"q1","label":"Why do you want to work here?","type":"textarea"},{"key":"q2","label":"Pick one","type":"select","options":["Yes","No"]}]}`))
			req.Header.Set("Authorization", "Bearer "+token)
			rec := httptest.NewRecorder()
			possibleSubmitMux(t, store).ServeHTTP(rec, req)
			var out struct {
				Answers []aiAnswer `json:"answers"`
			}
			if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &out) != nil || len(out.Answers) != 2 {
				t.Fatalf("answers = %d (%s)", rec.Code, rec.Body.String())
			}
			if got := out.Answers[0]; got.Source != tc.want || (tc.want == "none") != (got.Answer == "") {
				t.Fatalf("drafted answer = %+v, want source %s", got, tc.want)
			}
		})
	}
}

// The runner answers a 409 review_required by finishing the run as
// needs_user/review-before-submit; the server already holds it there.
func TestRunnerFinishAfterAReviewHoldIsAcknowledged(t *testing.T) {
	const token = "ljx_review_finish"
	store := heldForReview(token)
	rec := postRunnerFinish(t, store, token, store.run.ID, `{"runnerId":"runner-1","outcome":"needs_user","reason":"review-before-submit"}`)
	if rec.Code != http.StatusOK || len(store.finished) != 0 || len(store.notifications) != 0 {
		t.Fatalf("finish = %d (%s) finished=%v notes=%v", rec.Code, rec.Body.String(), store.finished, store.notifications)
	}
	if rec := postRunnerFinish(t, store, token, store.run.ID, `{"runnerId":"runner-2","outcome":"needs_user","reason":"review-before-submit"}`); rec.Code != http.StatusConflict {
		t.Fatalf("another runner's finish = %d", rec.Code)
	}
}
