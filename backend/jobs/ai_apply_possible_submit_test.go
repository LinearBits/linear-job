package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// possibleSubmitFinishStore mirrors FinishAIApplyRun's SQL: a failure or
// cancel after a possible submit waits for the candidate.
type possibleSubmitFinishStore struct {
	*commercialTestStore
	run           *AIApplyRun
	finished      []string
	requeued      int
	notifications []string
}

func (s *possibleSubmitFinishStore) GetAIApplyRun(context.Context, string, string) (*AIApplyRun, error) {
	cp := *s.run
	return &cp, nil
}

func (s *possibleSubmitFinishStore) FinishAIApplyRun(_ context.Context, _, _, status, reason, _ string, _ bool, _ []string, _ string) (*AIApplyRun, error) {
	cp := *s.run
	cp.Status, cp.Reason = status, reason
	if (status == aiRunFailed || status == aiRunCanceled) && s.run.Status != aiRunNeedsUser && aiApplyStepsHavePossibleSubmit(s.run.Steps) {
		cp.Status, cp.Reason = aiRunNeedsUser, "uncertain-submit"
	}
	s.finished = append(s.finished, cp.Status+" "+cp.Reason)
	return &cp, nil
}

func (s *possibleSubmitFinishStore) CreateNotification(_ context.Context, _, _, title, body string, _, _ *string) (Notification, error) {
	s.notifications = append(s.notifications, title+": "+body)
	return Notification{}, nil
}

func (s *possibleSubmitFinishStore) LoadAIApplyPacing(context.Context) (AIApplyPacingConfig, error) {
	return defaultAIApplyPacing(), nil
}
func (s *possibleSubmitFinishStore) ClaimPacedAIApplyRun(context.Context, string, string, time.Duration, int, *aiApplyClaimPacing) (*AIApplyRun, *AIApplyHold, error) {
	return nil, nil, nil
}
func (s *possibleSubmitFinishStore) StrikeAIApplySite(context.Context, string, string, AIApplySitePolicy) (time.Time, error) {
	return time.Now().Add(time.Hour), nil
}
func (s *possibleSubmitFinishStore) RequeueBlockedAIApplyRun(context.Context, string, string, string, AIApplyHold) (*AIApplyRun, error) {
	s.requeued++
	cp := *s.run
	cp.Status = aiRunQueued
	return &cp, nil
}
func (s *possibleSubmitFinishStore) EaseAIApplySite(context.Context, string) error { return nil }
func (s *possibleSubmitFinishStore) AIApplyUsageSummary(context.Context, string) (aiApplyUsage, error) {
	return newAIApplyUsage(), nil
}

func newPossibleSubmitFinishStore(token string, steps ...string) *possibleSubmitFinishStore {
	lease := time.Now().Add(5 * time.Minute)
	run := &AIApplyRun{
		ID: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac1", ApplicationID: testAppID, Status: aiRunRunning,
		runnerID: "runner-1", LeaseExpiresAt: &lease, JobTitle: "Staff Engineer", JobCompany: "Acme",
		SiteKey: "greenhouse:boards.greenhouse.io/acme",
	}
	for _, step := range steps {
		run.Steps = append(run.Steps, AIApplyStep{Step: step})
	}
	return &possibleSubmitFinishStore{
		commercialTestStore: &commercialTestStore{fakeFeatureStore: &fakeFeatureStore{}, extTokenHash: extensionTokenHash(token)},
		run:                 run,
	}
}

// possibleSubmitMux serves the store; its pacing must not outlive the test in
// the process-wide pacing cache.
func possibleSubmitMux(t *testing.T, store Store) *http.ServeMux {
	invalidateAIApplyPacing()
	t.Cleanup(invalidateAIApplyPacing)
	p := proProfile()
	h := newTestHandler(store, fakeAuth{p: p}, nil, aiApplyProfiles{p: p}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	return mux
}

func TestRunnerFailureAfterSubmitWaitsForCandidate(t *testing.T) {
	const token = "ljx_failure_after_submit"
	for _, reason := range []string{"timeout", "closed", "error", "stuck", "blocked", "rate-limited", "canceled", ""} {
		store := newPossibleSubmitFinishStore(token, "open", "fill", "submit")
		req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/ai-apply/runs/"+store.run.ID+"/finish",
			strings.NewReader(`{"runnerId":"runner-1","outcome":"failed","reason":"`+reason+`"}`))
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		possibleSubmitMux(t, store).ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("%q: finish = %d: %s", reason, rec.Code, rec.Body.String())
		}
		if len(store.finished) != 1 || store.finished[0] != "needs_user uncertain-submit" || store.requeued != 0 {
			t.Fatalf("%q: finished=%v requeued=%d, want needs_user/uncertain-submit and no requeue", reason, store.finished, store.requeued)
		}
		for _, note := range store.notifications {
			if strings.Contains(note, "apply yourself") {
				t.Fatalf("%q: told the candidate to apply again after a possible submit: %s", reason, note)
			}
		}
	}
}

func TestRunnerFailureBeforeSubmitStaysFailed(t *testing.T) {
	const token = "ljx_failure_before_submit"
	store := newPossibleSubmitFinishStore(token, "open", "fill", "submit", "retry", "fill")
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/ai-apply/runs/"+store.run.ID+"/finish",
		strings.NewReader(`{"runnerId":"runner-1","outcome":"failed","reason":"timeout"}`))
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	possibleSubmitMux(t, store).ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || len(store.finished) != 1 || store.finished[0] != "failed timeout" {
		t.Fatalf("finish = %d finished=%v", rec.Code, store.finished)
	}
	if len(store.notifications) != 1 || !strings.Contains(store.notifications[0], "apply yourself") {
		t.Fatalf("notifications = %v", store.notifications)
	}
}

func TestRunnerJobBoardHandBackNeedsUser(t *testing.T) {
	const token = "ljx_job_board_finish"
	store := newPossibleSubmitFinishStore(token, "open", "apply-button")
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/ai-apply/runs/"+store.run.ID+"/finish",
		strings.NewReader(`{"runnerId":"runner-1","outcome":"needs_user","reason":"job-board"}`))
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	possibleSubmitMux(t, store).ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || len(store.finished) != 1 || store.finished[0] != "needs_user job-board" {
		t.Fatalf("finish = %d finished=%v", rec.Code, store.finished)
	}
	if len(store.notifications) != 1 || !strings.Contains(store.notifications[0], "job board") {
		t.Fatalf("notifications = %v", store.notifications)
	}
}

func TestCancelAfterSubmitWaitsForCandidate(t *testing.T) {
	store := newPossibleSubmitFinishStore("ljx_unused", "fill", "submit")
	mux := possibleSubmitMux(t, store)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/runs/"+store.run.ID+"/cancel", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"status":"needs_user"`) || !strings.Contains(rec.Body.String(), "uncertain-submit") {
		t.Fatalf("cancel running run after submit = %d: %s", rec.Code, rec.Body.String())
	}
	store.run.Status, store.run.Reason = aiRunNeedsUser, "uncertain-submit"
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/runs/"+store.run.ID+"/cancel", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"status":"canceled"`) {
		t.Fatalf("cancel of a run already waiting on the candidate = %d: %s", rec.Code, rec.Body.String())
	}
}

func TestFailedRunCopyNeverSaysApplyYourselfAfterSubmit(t *testing.T) {
	for _, reason := range []string{"", "timeout", "closed", "error", "interrupted", "no-form"} {
		if got := failedRunBody(true, reason); strings.Contains(got, "apply yourself") || !strings.Contains(got, "employer site") {
			t.Fatalf("failedRunBody(true, %q) = %q", reason, got)
		}
		if got := failedRunBody(false, reason); !strings.Contains(got, "apply yourself") {
			t.Fatalf("failedRunBody(false, %q) = %q", reason, got)
		}
	}
	if got := needsUserCopy(aiApplySkipJobBoard); got == aiApplySkipJobBoard || !strings.Contains(got, " ") {
		t.Fatalf("needsUserCopy(job-board) = %q; want plain words", got)
	}
}

// possibleSubmitQueueStore refuses a reservation the way ReserveAIApplyRun
// does while an earlier run may have submitted.
type possibleSubmitQueueStore struct {
	*jobBoardQueueStore
	reserveSaysPossible bool
}

func (s *possibleSubmitQueueStore) ReserveAIApplyRun(ctx context.Context, in AIApplyRunInput, grant, queueMax int) (AIApplyRun, bool, error) {
	if s.reserveSaysPossible && !in.ConfirmNotSubmitted {
		return AIApplyRun{}, false, errAIApplyPossibleSubmit
	}
	return s.jobBoardQueueStore.ReserveAIApplyRun(ctx, in, grant, queueMax)
}

func TestFreshQueueRefusesPossiblePreviousSubmitUnlessConfirmed(t *testing.T) {
	app := &Application{ID: testAppID, Status: "saved", KitReady: true, JobTitle: "Engineer", SourceURL: "https://boards.greenhouse.io/acme/jobs/1"}
	p := proProfile()
	for _, tc := range []struct {
		name                     string
		guardSays, reserveSays   bool
		confirm, wantReservation bool
	}{
		{name: "earlier run may have submitted", guardSays: true},
		{name: "a submit lands while queueing", reserveSays: true},
		{name: "candidate confirms", guardSays: true, reserveSays: true, confirm: true, wantReservation: true},
		{name: "no earlier submit", wantReservation: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := &possibleSubmitQueueStore{jobBoardQueueStore: newJobBoardQueueStore(app, nil), reserveSaysPossible: tc.reserveSays}
			store.possible = tc.guardSays
			h := newTestHandler(store, fakeAuth{p: p}, nil, nil, nil, nil)
			_, _, skip, err := h.queueAIApplyForApplicationWithOptions(context.Background(), store, p, app.ID, "manual", nil,
				aiApplyQueueOptions{ConfirmNotSubmitted: tc.confirm})
			if err != nil {
				t.Fatal(err)
			}
			if !tc.wantReservation {
				if skip == nil || skip.Reason != aiApplySkipPossibleSubmit {
					t.Fatalf("skip = %+v, want %s", skip, aiApplySkipPossibleSubmit)
				}
				return
			}
			if skip != nil || len(store.reservedRuns) != 1 || store.reservedRuns[0].ConfirmNotSubmitted != tc.confirm {
				t.Fatalf("skip=%+v reserved=%+v", skip, store.reservedRuns)
			}
		})
	}
}

func TestQueueHandlerThreadsConfirmNotSubmitted(t *testing.T) {
	app := &Application{ID: testAppID, Status: "saved", KitReady: true, JobTitle: "Engineer", SourceURL: "https://jobs.lever.co/acme/1"}
	store := newJobBoardQueueStore(app, nil)
	store.possible = true
	mux := possibleSubmitMux(t, store)
	for _, tc := range []struct {
		body      string
		wantQueue bool
	}{
		{body: `{"applicationIds":["` + testAppID + `"]}`},
		{body: `{"applicationIds":["` + testAppID + `"],"confirmNotSubmitted":true}`, wantQueue: true},
	} {
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/runs", strings.NewReader(tc.body)))
		if rec.Code != http.StatusOK {
			t.Fatalf("queue %s = %d: %s", tc.body, rec.Code, rec.Body.String())
		}
		queued := !strings.Contains(rec.Body.String(), `"reason":"possible-previous-submit"`)
		if queued != tc.wantQueue {
			t.Fatalf("queue %s = %s", tc.body, rec.Body.String())
		}
	}
	if len(store.queueNotifications) != 1 || !strings.Contains(store.queueNotifications[0], "may already have submitted") {
		t.Fatalf("possible submission alerts = %v", store.queueNotifications)
	}
	if len(store.reservedRuns) != 1 || !store.reservedRuns[0].ConfirmNotSubmitted {
		t.Fatalf("reserved = %+v, want one confirmed reservation", store.reservedRuns)
	}
	if got := aiApplySkipCopy(aiApplySkipPossibleSubmit); got == aiApplySkipPossibleSubmit || strings.Contains(got, "apply yourself") {
		t.Fatalf("chat copy = %q", got)
	}
}

func TestBatchCancelAfterSubmitIsNotReportedAsCanceled(t *testing.T) {
	store := newPossibleSubmitFinishStore("ljx_unused", "fill", "submit")
	rec := httptest.NewRecorder()
	possibleSubmitMux(t, store).ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/runs/batch",
		strings.NewReader(`{"action":"cancel","runIds":["`+store.run.ID+`"]}`)))
	var out AIApplyBatchResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || rec.Code != http.StatusOK {
		t.Fatalf("batch cancel = %d: %s", rec.Code, rec.Body.String())
	}
	if len(out.Succeeded) != 0 || len(out.Failed) != 1 || !strings.Contains(out.Failed[0].Error, "may already have been submitted") {
		t.Fatalf("batch cancel = %+v, want the run listed as failed", out)
	}
	if len(out.Runs) != 1 || out.Runs[0].Status != aiRunNeedsUser || out.Runs[0].Reason != "uncertain-submit" {
		t.Fatalf("runs = %+v, want the changed run", out.Runs)
	}
}
