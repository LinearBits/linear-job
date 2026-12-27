package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/LinearBits/linear-job/internal/jobparse"
)

type cockpitTestStore struct {
	*commercialTestStore
	runs            map[string]AIApplyRun
	apps            map[string]Application
	analytics       *AIApplyAnalytics
	analyticsWindow int
	prioritized     []string
	requeued        []string
	canceled        []string
}

func newCockpitTestStore() *cockpitTestStore {
	return &cockpitTestStore{
		commercialTestStore: &commercialTestStore{
			fakeFeatureStore: &fakeFeatureStore{},
			aiSettings:       AIApplySettings{Enabled: true, Mode: "hybrid", ReviewBeforeSubmit: true},
		},
		runs: map[string]AIApplyRun{},
		apps: map[string]Application{},
	}
}

func (s *cockpitTestStore) GetAIApplyRun(_ context.Context, _, id string) (*AIApplyRun, error) {
	r, ok := s.runs[id]
	if !ok {
		return nil, nil
	}
	copyRun := r
	return &copyRun, nil
}

func (s *cockpitTestStore) GetApplication(_ context.Context, id, _ string) (*Application, error) {
	app, ok := s.apps[id]
	if !ok {
		return nil, nil
	}
	copyApp := app
	return &copyApp, nil
}

func (s *cockpitTestStore) FinishAIApplyRun(_ context.Context, _, runID, status, reason, _ string, _ bool, allowed []string, _ string) (*AIApplyRun, error) {
	r, ok := s.runs[runID]
	if !ok || !slices.Contains(allowed, r.Status) {
		return nil, nil
	}
	r.Status = status
	r.Reason = reason
	r.UpdatedAt = time.Now().UTC()
	s.runs[runID] = r
	s.canceled = append(s.canceled, runID)
	copyRun := r
	return &copyRun, nil
}

func (s *cockpitTestStore) RequeueAIApplyRun(_ context.Context, _, runID string, _ bool) (*AIApplyRun, error) {
	r, ok := s.runs[runID]
	if !ok || r.Status == aiRunQueued || r.Status == aiRunRunning || r.Status == aiRunSubmitted {
		return nil, nil
	}
	r.Status = aiRunQueued
	r.Reason = ""
	r.UpdatedAt = time.Now().UTC()
	s.runs[runID] = r
	s.requeued = append(s.requeued, runID)
	copyRun := r
	return &copyRun, nil
}

func (s *cockpitTestStore) PrioritizeAIApplyRun(_ context.Context, _, runID string) (*AIApplyRun, error) {
	r, ok := s.runs[runID]
	if !ok || r.Status != aiRunQueued {
		return nil, nil
	}
	s.prioritized = append(s.prioritized, runID)
	r.QueuedAt = r.QueuedAt.Add(-time.Second)
	r.UpdatedAt = time.Now().UTC()
	s.runs[runID] = r
	copyRun := r
	return &copyRun, nil
}

func (s *cockpitTestStore) QueryAIApplyAnalytics(_ context.Context, _ string, windowDays int) (*AIApplyAnalytics, error) {
	s.analyticsWindow = windowDays
	if s.analytics != nil {
		cp := *s.analytics
		return &cp, nil
	}
	return emptyAIApplyAnalytics("30d"), nil
}

func (s *cockpitTestStore) GrantMonthlyCredits(context.Context, string, int, string) (bool, error) {
	return false, nil
}
func (s *cockpitTestStore) GetCreditBalance(context.Context, string, int) (int, error) {
	return 12, nil
}
func (s *cockpitTestStore) ListCreditLedger(context.Context, string) ([]CreditLedgerEntry, error) {
	return nil, nil
}
func (s *cockpitTestStore) GetApplicantProfile(context.Context, string) (*ApplicantProfile, error) {
	return &ApplicantProfile{}, nil
}
func (s *cockpitTestStore) ListAnswers(context.Context, string) ([]Answer, error) {
	return nil, nil
}

func TestAIApplyAnalyticsHandler(t *testing.T) {
	store := newCockpitTestStore()
	avg := 42.5
	store.analytics = &AIApplyAnalytics{
		Funnel: AIApplyFunnel{
			TotalRuns: 10, Submitted: 8, Failed: 2, Replies: 3, Interviews: 2, Offers: 1,
		},
		Rates:                 AIApplyRates{SubmitRate: 80, ReplyRate: 37.5, InterviewRate: 25, OfferRate: 12.5},
		AvgSubmitSeconds:      &avg,
		EstimatedMinutesSaved: 64,
		DailyVelocity:         []AIApplyDailyPoint{{Date: "2026-12-16", Submitted: 4}},
		ByATS:                 []AIApplyATSBreakdown{{ATSProvider: "greenhouse", Label: "Greenhouse", Total: 6, Submitted: 6, SuccessRate: 100}},
		TopBlockers:           []AIApplyBlockerCount{{Reason: "captcha", Label: needsUserCopy("captcha"), Count: 2}},
	}
	p := proProfile()
	h := newTestHandler(store, fakeAuth{p: p}, nil, aiApplyProfiles{p: p}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/jobs/ai-apply/analytics?window=7d", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	if store.analyticsWindow != 7 {
		t.Fatalf("windowDays = %d, want 7", store.analyticsWindow)
	}
	var out AIApplyAnalytics
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if out.Window != "7d" || out.Funnel.Submitted != 8 || out.Funnel.Interviews != 2 || out.EstimatedMinutesSaved != 64 {
		t.Fatalf("unexpected analytics: %+v", out)
	}

	badRec := httptest.NewRecorder()
	mux.ServeHTTP(badRec, httptest.NewRequest(http.MethodGet, "/api/jobs/ai-apply/analytics?window=99d", nil))
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("bad window status = %d, want 400", badRec.Code)
	}
}

func TestAIApplyBatchActions(t *testing.T) {
	store := newCockpitTestStore()
	runQ1 := "11111111-1111-4111-8111-111111111111"
	runQ2 := "22222222-2222-4222-8222-222222222222"
	runFail := "33333333-3333-4333-8333-333333333333"
	runUncertain := "44444444-4444-4444-8444-444444444444"
	runReview := "55555555-5555-4555-8555-555555555555"
	runDone := "66666666-6666-4666-8666-666666666666"

	now := time.Now().UTC()
	store.runs[runQ1] = AIApplyRun{ID: runQ1, ApplicationID: "app-1", Channel: "browser", Status: aiRunQueued, QueuedAt: now}
	store.runs[runQ2] = AIApplyRun{ID: runQ2, ApplicationID: "app-2", Channel: "browser", Status: aiRunQueued, QueuedAt: now}
	store.runs[runFail] = AIApplyRun{ID: runFail, ApplicationID: "app-3", Channel: "browser", Status: aiRunFailed, Reason: "timeout"}
	store.runs[runUncertain] = AIApplyRun{
		ID: runUncertain, ApplicationID: "app-4", Channel: "browser", Status: aiRunNeedsUser,
		Reason: "uncertain-submit", Steps: []AIApplyStep{{Step: "submit"}},
	}
	store.runs[runReview] = AIApplyRun{
		ID: runReview, ApplicationID: "app-5", Channel: "browser", Status: aiRunNeedsUser,
		Reason: aiApplyReviewReason,
	}
	store.runs[runDone] = AIApplyRun{ID: runDone, ApplicationID: "app-6", Channel: "browser", Status: aiRunSubmitted}
	for _, id := range []string{"app-1", "app-2", "app-3", "app-4", "app-5", "app-6"} {
		store.apps[id] = Application{ID: id, Status: "saved"}
	}

	p := proProfile()
	bus := NewApplicationEventBus()
	events, _, stop, ok := bus.Subscribe(p.ID, 0)
	if !ok {
		t.Fatal("subscribe failed")
	}
	defer stop()

	h := newTestHandler(store, fakeAuth{p: p}, nil, aiApplyProfiles{p: p}, nil, nil)
	h.SetApplicationEventBus(bus)
	mux := http.NewServeMux()
	h.Register(mux)

	// 1. Prioritize two queued runs: second is bumped first so runQ1 ends up on top.
	rec := httptest.NewRecorder()
	body := `{"action":"prioritize","runIds":["` + runQ1 + `","` + runQ2 + `","` + runDone + `"]}`
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/runs/batch", strings.NewReader(body)))
	if rec.Code != http.StatusOK {
		t.Fatalf("prioritize status = %d body=%s", rec.Code, rec.Body.String())
	}
	var pResp AIApplyBatchResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &pResp); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if len(pResp.Succeeded) != 2 || len(pResp.Failed) != 1 || pResp.Failed[0].ID != runDone {
		t.Fatalf("unexpected prioritize response: %+v", pResp)
	}
	if !slices.Equal(store.prioritized, []string{runQ2, runQ1}) {
		t.Fatalf("prioritized order = %v, want [%s %s]", store.prioritized, runQ2, runQ1)
	}

	// Verify live SSE event was published for the batch update.
	select {
	case ev := <-events:
		if ev.Change.Source != ApplicationChangeSourceAIApply {
			t.Fatalf("sse source = %q, want %q", ev.Change.Source, ApplicationChangeSourceAIApply)
		}
	case <-time.After(time.Second):
		t.Fatal("expected SSE event from batch prioritize")
	}

	// 2. Batch retry: retries failed run, refuses uncertain-submit and review-before-submit.
	rec = httptest.NewRecorder()
	body = `{"action":"retry","runIds":["` + runFail + `","` + runUncertain + `","` + runReview + `"]}`
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/runs/batch", strings.NewReader(body)))
	if rec.Code != http.StatusOK {
		t.Fatalf("retry status = %d body=%s", rec.Code, rec.Body.String())
	}
	var rResp AIApplyBatchResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &rResp); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if !slices.Equal(rResp.Succeeded, []string{runFail}) || len(rResp.Failed) != 2 {
		t.Fatalf("unexpected retry response: %+v", rResp)
	}

	// 3. Batch cancel: cancels queued runs, rejects submitted run.
	rec = httptest.NewRecorder()
	body = `{"action":"cancel","runIds":["` + runQ1 + `","` + runDone + `"]}`
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/runs/batch", strings.NewReader(body)))
	if rec.Code != http.StatusOK {
		t.Fatalf("cancel status = %d body=%s", rec.Code, rec.Body.String())
	}
	var cResp AIApplyBatchResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &cResp); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if !slices.Equal(cResp.Succeeded, []string{runQ1}) || len(cResp.Failed) != 1 || cResp.Failed[0].ID != runDone {
		t.Fatalf("unexpected cancel response: %+v", cResp)
	}
}

func TestAIApplyReadinessSummary(t *testing.T) {
	store := newCockpitTestStore()
	p := proProfile()
	h := newTestHandler(store, fakeAuth{p: p}, nil, aiApplyProfiles{p: p}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/jobs/ai-apply/readiness", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	var out AIApplyReadiness
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if len(out.Items) < 5 {
		t.Fatalf("expected >=5 readiness items, got %d (%+v)", len(out.Items), out.Items)
	}
	if out.Ready {
		t.Fatalf("expected empty profile to report blockers, got ready=true (%+v)", out)
	}
}

func TestAIApplyActivityFormattingHelpers(t *testing.T) {
	if got := analyticsVelocityDays(7); got != 7 {
		t.Fatalf("analyticsVelocityDays(7) = %d, want 7", got)
	}
	if got := analyticsVelocityDays(30); got != 30 {
		t.Fatalf("analyticsVelocityDays(30) = %d, want 30", got)
	}
	if got := analyticsVelocityDays(0); got != 30 {
		t.Fatalf("analyticsVelocityDays(0) = %d, want 30", got)
	}

	blockerCases := map[string]string{
		aiApplyNeedsUserExpiredReason:          "Expired after 14d",
		"expired after waiting 7 days for you": "Expired after 7d",
		"error":                                "Page error",
		"failed":                               "Did not finish",
		"email-pending":                        "Email delivering",
		"email-review":                         "Email review",
		"max-pages":                            "Too many pages",
		"no-form":                              "No form found",
		"interrupted":                          "Extension restarted",
		"invalid-url":                          "Invalid link",
		"invalid-packet":                       "Incomplete details",
		aiApplySkipPossibleSubmit:              "Verify submission",
	}
	for reason, want := range blockerCases {
		if got := aiApplyBlockerLabel(reason); got != want {
			t.Fatalf("aiApplyBlockerLabel(%q) = %q, want %q", reason, got, want)
		}
	}

	companyCases := []struct {
		company  string
		applyURL string
		want     string
	}{
		{"job-boards.greenhouse.io", "https://job-boards.greenhouse.io/northbeam/jobs/12345", "Northbeam"},
		{"job-boards.eu.greenhouse.io", "https://job-boards.eu.greenhouse.io/acme-eu/jobs/42", "Acme Eu"},
		{"boards.greenhouse.io", "https://boards.greenhouse.io/embed/job_app?for=northbeam&token=9", "Northbeam"},
		{"job-boards.greenhouse.io", "", ""},
		{"", "https://jobs.lever.co/stripe/abc", "Stripe"},
		{"Programmers.io", "https://apply.j-vers.com/job/1", "Programmers.io"},
		{"Northbeam", "https://tryremotely.com/jobs/123", "Northbeam"},
		{"Workday", "https://workday.wd5.myworkdayjobs.com/Workday/job/1", "Workday"},
	}
	for _, tc := range companyCases {
		if got := normalizeRunCompany(tc.company, tc.applyURL); got != tc.want {
			t.Fatalf("normalizeRunCompany(%q, %q) = %q, want %q", tc.company, tc.applyURL, got, tc.want)
		}
	}

	if ref, ok := jobparse.ParseATSBoardURL("https://job-boards.eu.greenhouse.io/northbeam/jobs/123"); !ok || ref.NameHint != "Northbeam" {
		t.Fatalf("ParseATSBoardURL(EU greenhouse) = (%+v, %v), want Northbeam", ref, ok)
	}

	merged := mergeAIApplyBlockers([]AIApplyBlockerCount{
		{Reason: "closed", Label: "Stopped / closed", Count: 1},
		{Reason: "stopped", Label: "Stopped / closed", Count: 2},
		{Reason: "captcha", Label: "CAPTCHA", Count: 2},
		{Reason: "stuck", Label: "Form navigation", Count: 1},
		{Reason: "changed-page", Label: "Form navigation", Count: 1},
	}, 5)
	if len(merged) != 3 || merged[0].Label != "Stopped / closed" || merged[0].Count != 3 || merged[0].Reason != "stopped" ||
		merged[1].Label != "CAPTCHA" || merged[1].Count != 2 ||
		merged[2].Label != "Form navigation" || merged[2].Count != 2 {
		t.Fatalf("mergeAIApplyBlockers = %+v", merged)
	}
}

type emailCancelStore struct {
	*cockpitTestStore
	result *AIApplyRun
	err    error
}

func (s *emailCancelStore) CancelEmailAIApplyRun(context.Context, string, string, string) (*AIApplyRun, error) {
	return s.result, s.err
}

func TestCancelEmailRunReportsWhatHappenedToTheDelivery(t *testing.T) {
	const runID = "77777777-7777-4777-8777-777777777777"
	run := AIApplyRun{ID: runID, ApplicationID: testAppID, Channel: "email", Status: aiRunNeedsUser, Reason: "email-pending"}
	held, canceled := run, run
	held.Reason = "email-review"
	canceled.Status, canceled.Reason = aiRunCanceled, "canceled by you"
	for _, tc := range []struct {
		name       string
		result     *AIApplyRun
		err        error
		code       int
		body       string
		failed     string
		wantEvents int
	}{
		{"delivery stopped", &held, nil, http.StatusOK, `"reason":"email-review"`, "Email reviews", 2},
		{"already sending", nil, errEmailApplyDelivering, http.StatusConflict, "This email is already being delivered", "This email is already being delivered", 0},
		{"not started", &canceled, nil, http.StatusOK, `"status":"canceled"`, "", 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := &emailCancelStore{cockpitTestStore: newCockpitTestStore(), result: tc.result, err: tc.err}
			store.runs[runID] = run
			store.apps[testAppID] = Application{ID: testAppID, Status: "applied"}
			p := proProfile()
			bus := NewApplicationEventBus()
			events, _, stop, _ := bus.Subscribe(p.ID, 0)
			defer stop()
			h := newTestHandler(store, fakeAuth{p: p}, nil, aiApplyProfiles{p: p}, nil, nil)
			h.SetApplicationEventBus(bus)
			mux := http.NewServeMux()
			h.Register(mux)

			single := httptest.NewRecorder()
			mux.ServeHTTP(single, httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/runs/"+runID+"/cancel", nil))
			if single.Code != tc.code || !strings.Contains(single.Body.String(), tc.body) {
				t.Fatalf("cancel = %d: %s, want %d with %s", single.Code, single.Body.String(), tc.code, tc.body)
			}
			batch := httptest.NewRecorder()
			mux.ServeHTTP(batch, httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/runs/batch", strings.NewReader(`{"action":"cancel","runIds":["`+runID+`"]}`)))
			var out AIApplyBatchResponse
			if err := json.Unmarshal(batch.Body.Bytes(), &out); err != nil {
				t.Fatalf("batch cancel = %d: %s", batch.Code, batch.Body.String())
			}
			if tc.failed == "" {
				if !slices.Equal(out.Succeeded, []string{runID}) || len(out.Failed) != 0 {
					t.Fatalf("batch cancel = %+v, want it canceled", out)
				}
			} else if len(out.Succeeded) != 0 || len(out.Failed) != 1 || !strings.Contains(out.Failed[0].Error, tc.failed) {
				t.Fatalf("batch cancel = %+v, want it listed as failed with %q", out, tc.failed)
			}
			if len(events) != tc.wantEvents {
				t.Fatalf("application events = %d, want %d", len(events), tc.wantEvents)
			}
		})
	}
}

func TestBatchPrioritizeRefusesEmailRuns(t *testing.T) {
	const runID = "77777777-7777-4777-8777-777777777777"
	store := newCockpitTestStore()
	store.runs[runID] = AIApplyRun{ID: runID, ApplicationID: "app-1", Channel: "email", Status: aiRunQueued}
	p := proProfile()
	h := newTestHandler(store, fakeAuth{p: p}, nil, aiApplyProfiles{p: p}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/runs/batch", strings.NewReader(`{"action":"prioritize","runIds":["`+runID+`"]}`)))
	var out AIApplyBatchResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || len(out.Failed) != 1 || !strings.Contains(out.Failed[0].Error, "cannot be moved") || len(store.prioritized) != 0 {
		t.Fatalf("prioritize = %d: %s", rec.Code, rec.Body.String())
	}
}
