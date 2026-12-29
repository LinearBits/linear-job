package jobs

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

// recoveryFinishStore adds the interrupted requeue and late submit to the
// finish harness.
type recoveryFinishStore struct {
	*possibleSubmitFinishStore
	requeueInterrupted bool
	interruptRequeues  int
	liveSubmits        int
	lateSubmits        int
	// liveMiss and lateMiss are the database refusing that path: its clock
	// put the lease on the other side of expiry.
	liveMiss, lateMiss bool
}

func (s *recoveryFinishStore) RequeueInterruptedAIApplyRun(context.Context, string, string, string) (*AIApplyRun, error) {
	s.interruptRequeues++
	if !s.requeueInterrupted {
		return nil, nil
	}
	cp := *s.run
	cp.Status, cp.runnerID, cp.LeaseExpiresAt = aiRunQueued, "", nil
	return &cp, nil
}

func (s *recoveryFinishStore) submitted() *AIApplyRun {
	cp := *s.run
	cp.Status, cp.CreditCharged = aiRunSubmitted, true
	return &cp
}

func (s *recoveryFinishStore) SubmitRunnerAIApplyRun(context.Context, string, string, string, string) (*AIApplyRun, bool, error) {
	s.liveSubmits++
	if s.liveMiss {
		return nil, false, nil
	}
	return s.submitted(), true, nil
}

func (s *recoveryFinishStore) SubmitLateRunnerAIApplyRun(context.Context, string, string, string, string) (*AIApplyRun, bool, error) {
	s.lateSubmits++
	if s.lateMiss {
		return nil, false, nil
	}
	return s.submitted(), true, nil
}

func postRunnerFinish(t *testing.T, store Store, token, runID, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/ai-apply/runs/"+runID+"/finish", strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	possibleSubmitMux(t, store).ServeHTTP(rec, req)
	return rec
}

func TestRunnerInterruptedBeforeSubmitRequeues(t *testing.T) {
	const token = "ljx_interrupted_requeue"
	store := &recoveryFinishStore{possibleSubmitFinishStore: newPossibleSubmitFinishStore(token, "open", "fill"), requeueInterrupted: true}
	rec := postRunnerFinish(t, store, token, store.run.ID, `{"runnerId":"runner-1","outcome":"failed","reason":"interrupted"}`)
	var out struct {
		Run AIApplyRun `json:"run"`
	}
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &out) != nil || out.Run.Status != aiRunQueued {
		t.Fatalf("finish = %d: %s, want the run back in the queue", rec.Code, rec.Body.String())
	}
	if store.interruptRequeues != 1 || len(store.finished) != 0 || len(store.notifications) != 0 || store.requeued != 0 {
		t.Fatalf("requeues=%d finished=%v notes=%v blocked=%d", store.interruptRequeues, store.finished, store.notifications, store.requeued)
	}
}

func TestRunnerInterruptedOutOfAttemptsFails(t *testing.T) {
	const token = "ljx_interrupted_spent"
	store := &recoveryFinishStore{possibleSubmitFinishStore: newPossibleSubmitFinishStore(token, "open", "fill")}
	rec := postRunnerFinish(t, store, token, store.run.ID, `{"runnerId":"runner-1","outcome":"failed","reason":"interrupted"}`)
	if rec.Code != http.StatusOK || store.interruptRequeues != 1 || len(store.finished) != 1 || store.finished[0] != "failed interrupted" {
		t.Fatalf("finish = %d requeues=%d finished=%v", rec.Code, store.interruptRequeues, store.finished)
	}
}

func TestRunnerInterruptedAfterSubmitWaitsForCandidate(t *testing.T) {
	const token = "ljx_interrupted_after_submit"
	store := &recoveryFinishStore{possibleSubmitFinishStore: newPossibleSubmitFinishStore(token, "open", "fill", "submit"), requeueInterrupted: true}
	rec := postRunnerFinish(t, store, token, store.run.ID, `{"runnerId":"runner-1","outcome":"failed","reason":"interrupted"}`)
	if rec.Code != http.StatusOK || store.interruptRequeues != 0 || len(store.finished) != 1 || store.finished[0] != "needs_user uncertain-submit" {
		t.Fatalf("finish = %d requeues=%d finished=%v", rec.Code, store.interruptRequeues, store.finished)
	}
}

func TestRunnerLateSubmittedFinish(t *testing.T) {
	past := time.Now().Add(-time.Minute)
	future := time.Now().Add(time.Minute)
	cases := []struct {
		name             string
		status, reason   string
		lease            *time.Time
		runner, reporter string
		outcome          string
		liveMiss         bool
		lateMiss         bool
		wantCode         int
		wantLive         int
		wantLate         int
	}{
		{name: "live lease", status: aiRunRunning, lease: &future, runner: "runner-1", reporter: "runner-1", outcome: aiRunSubmitted, wantCode: 200, wantLive: 1},
		{name: "lapsed lease", status: aiRunRunning, lease: &past, runner: "runner-1", reporter: "runner-1", outcome: aiRunSubmitted, wantCode: 200, wantLate: 1},
		{name: "lapsed by the database's clock", status: aiRunRunning, lease: &future, runner: "runner-1", reporter: "runner-1", outcome: aiRunSubmitted, liveMiss: true, wantCode: 200, wantLive: 1, wantLate: 1},
		{name: "live by the database's clock", status: aiRunRunning, lease: &past, runner: "runner-1", reporter: "runner-1", outcome: aiRunSubmitted, lateMiss: true, wantCode: 200, wantLive: 1, wantLate: 1},
		{name: "taken over meanwhile", status: aiRunRunning, lease: &future, runner: "runner-1", reporter: "runner-1", outcome: aiRunSubmitted, liveMiss: true, lateMiss: true, wantCode: 409, wantLive: 1, wantLate: 1},
		{name: "released to queue", status: aiRunQueued, runner: "runner-1", reporter: "runner-1", outcome: aiRunSubmitted, wantCode: 200, wantLate: 1},
		{name: "released as uncertain", status: aiRunNeedsUser, reason: "uncertain-submit", runner: "runner-1", reporter: "runner-1", outcome: aiRunSubmitted, wantCode: 200, wantLate: 1},
		{name: "timed out", status: aiRunFailed, reason: "timeout", runner: "runner-1", reporter: "runner-1", outcome: aiRunSubmitted, wantCode: 200, wantLate: 1},
		{name: "another runner", status: aiRunRunning, lease: &past, runner: "runner-2", reporter: "runner-1", outcome: aiRunSubmitted, wantCode: 409},
		{name: "late failure is not accepted", status: aiRunRunning, lease: &past, runner: "runner-1", reporter: "runner-1", outcome: aiRunFailed, wantCode: 409},
		{name: "canceled by candidate", status: aiRunCanceled, runner: "runner-1", reporter: "runner-1", outcome: aiRunSubmitted, wantCode: 409},
		{name: "already submitted", status: aiRunSubmitted, runner: "runner-1", reporter: "runner-1", outcome: aiRunSubmitted, wantCode: 409},
		{name: "waiting on captcha", status: aiRunNeedsUser, reason: "captcha", lease: &past, runner: "runner-1", reporter: "runner-1", outcome: aiRunSubmitted, wantCode: 409},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			const token = "ljx_late_submit"
			store := &recoveryFinishStore{possibleSubmitFinishStore: newPossibleSubmitFinishStore(token, "open", "fill", "submit")}
			store.run.Status, store.run.Reason, store.run.LeaseExpiresAt = tc.status, tc.reason, tc.lease
			store.run.runnerID, store.run.Channel = tc.runner, "browser"
			store.liveMiss, store.lateMiss = tc.liveMiss, tc.lateMiss
			rec := postRunnerFinish(t, store, token, store.run.ID, `{"runnerId":"`+tc.reporter+`","outcome":"`+tc.outcome+`","confirmation":"Thanks"}`)
			if rec.Code != tc.wantCode || store.liveSubmits != tc.wantLive || store.lateSubmits != tc.wantLate {
				t.Fatalf("finish = %d (%s) live=%d late=%d, want %d live=%d late=%d",
					rec.Code, rec.Body.String(), store.liveSubmits, store.lateSubmits, tc.wantCode, tc.wantLive, tc.wantLate)
			}
		})
	}
}

func TestRunnerFinishRequiresApprovedSubmitAndConfirmation(t *testing.T) {
	const token = "ljx_confirmed_submit"
	for _, tc := range []struct {
		name  string
		steps []string
		body  string
		want  int
	}{
		{name: "without submit", steps: []string{"fill"}, body: `"confirmation":"Thanks"`, want: http.StatusConflict},
		{name: "previous attempt", steps: []string{"submit", "retry", "fill"}, body: `"confirmation":"Thanks"`, want: http.StatusConflict},
		{name: "no evidence", steps: []string{"submit"}, body: `"confirmation":""`, want: http.StatusBadRequest},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := &recoveryFinishStore{possibleSubmitFinishStore: newPossibleSubmitFinishStore(token, tc.steps...)}
			store.run.Channel = "browser"
			rec := postRunnerFinish(t, store, token, store.run.ID, `{"runnerId":"runner-1","outcome":"submitted",`+tc.body+"}")
			if rec.Code != tc.want || store.liveSubmits != 0 || store.lateSubmits != 0 {
				t.Fatalf("finish status %d, live %d, late %d", rec.Code, store.liveSubmits, store.lateSubmits)
			}
		})
	}
}

// claimPriorStore answers the claim-time duplicate check per run.
type claimPriorStore struct {
	*jobBoardClaimStore
	priors map[string][]priorSubmittedRow
	err    error
}

func (s *claimPriorStore) ListAIApplyClaimPriors(_ context.Context, _, runID string, _ time.Time) ([]priorSubmittedRow, error) {
	return s.priors[runID], s.err
}

func TestRunnerClaimCancelsDuplicateRunsAndContinues(t *testing.T) {
	t.Setenv("SECRETS_ENCRYPTION_KEY", base64.StdEncoding.EncodeToString(make([]byte, 32)))
	const (
		token   = "ljx_claim_duplicate"
		sentRun = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaad1"
		busyRun = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaad2"
		nextRun = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaad3"
	)
	p := proProfile()
	recent := time.Now().Add(-time.Hour)
	run := func(id string) *AIApplyRun {
		return &AIApplyRun{ID: id, ApplicationID: testAppID, Status: aiRunRunning, JobTitle: "Engineer",
			ApplyURL: "https://boards.greenhouse.io/acme/jobs/1", ATSProvider: "greenhouse", SiteKey: "greenhouse:boards.greenhouse.io/acme"}
	}
	store := &claimPriorStore{
		jobBoardClaimStore: &jobBoardClaimStore{
			commercialTestStore: &commercialTestStore{
				fakeFeatureStore: &fakeFeatureStore{appByID: &Application{ID: testAppID, Status: "saved", JobTitle: "Engineer", JobCompany: "Acme"}},
				extTokenHash:     extensionTokenHash(token),
				aiSettings:       AIApplySettings{Enabled: true, Mode: "manual", ReapplyCooldownDays: 30},
			},
			claims: []*AIApplyRun{run(sentRun), run(busyRun), run(nextRun)},
		},
		priors: map[string][]priorSubmittedRow{
			sentRun: {{ID: "prior-sent", Company: "Acme", Title: "Engineer", Status: "applied", AppliedAt: recent}},
			busyRun: {{ID: "prior-busy", Company: "Acme", Title: "Engineer", Status: aiApplyClaimPriorInProgress, AppliedAt: recent}},
		},
	}
	h := newTestHandler(store, fakeAuth{p: p}, nil, aiApplyProfiles{p: p}, nil, nil)
	configureHealthyApplyInbox(h)
	mux := http.NewServeMux()
	h.Register(mux)
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/ai-apply/claim", strings.NewReader(`{"runnerId":"runner-1"}`))
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	var out struct {
		Run AIApplyRun `json:"run"`
	}
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &out) != nil || out.Run.ID != nextRun {
		t.Fatalf("claim = %d: %s, want %s handed out", rec.Code, rec.Body.String(), nextRun)
	}
	want := []string{sentRun + " canceled " + aiApplyDuplicateSentReason, busyRun + " canceled " + aiApplyDuplicateRunningReason}
	if strings.Join(store.finished, "|") != strings.Join(want, "|") {
		t.Fatalf("finished = %v, want %v", store.finished, want)
	}
}

func TestClaimDuplicateReasonFailsClosedAndAlwaysChecksInFlightRuns(t *testing.T) {
	store := &claimPriorStore{jobBoardClaimStore: &jobBoardClaimStore{commercialTestStore: &commercialTestStore{fakeFeatureStore: &fakeFeatureStore{}}}, err: errors.New("db down")}
	h := newTestHandler(store, nil, nil, nil, nil, nil)
	app := &Application{ID: testAppID, JobTitle: "Engineer", JobCompany: "Acme"}
	run := &AIApplyRun{ID: "run"}
	if reason, err := h.claimDuplicateReason(context.Background(), "owner", 30, run, app); reason != aiApplyDuplicateCheckFailed || err == nil {
		t.Fatalf("failed check = %q, %v; want %q and the error", reason, err, aiApplyDuplicateCheckFailed)
	}
	if reason, err := h.claimDuplicateReason(context.Background(), "owner", 0, run, app); reason != aiApplyDuplicateCheckFailed || err == nil {
		t.Fatalf("cooldown off, failed check = %q, %v; want the in-flight check to fail closed", reason, err)
	}

	recent := time.Now().Add(-time.Hour)
	store.err = nil
	store.priors = map[string][]priorSubmittedRow{
		"sent": {{ID: "prior-sent", Company: "Acme", Title: "Engineer", Status: "applied", AppliedAt: recent}},
		"busy": {{ID: "prior-busy", Company: "Acme", Title: "Engineer", Status: aiApplyClaimPriorInProgress, AppliedAt: recent}},
	}
	if reason, err := h.claimDuplicateReason(context.Background(), "owner", 0, &AIApplyRun{ID: "sent"}, app); reason != "" || err != nil {
		t.Fatalf("cooldown off, role sent before = %q, %v; want it allowed", reason, err)
	}
	if reason, err := h.claimDuplicateReason(context.Background(), "owner", 0, &AIApplyRun{ID: "busy"}, app); reason != aiApplyDuplicateRunningReason || err != nil {
		t.Fatalf("cooldown off, role in flight = %q, %v; want %q", reason, err, aiApplyDuplicateRunningReason)
	}
}

type sweepTestStore struct {
	*possibleSubmitFinishStore
	released, expired []aiApplySweptRun
}

func (s *sweepTestStore) ReleaseAllExpiredAIApplyRuns(context.Context) ([]aiApplySweptRun, error) {
	return s.released, nil
}

func (s *sweepTestStore) ExpireWaitingAIApplyRuns(context.Context) ([]aiApplySweptRun, error) {
	return s.expired, errors.New("expiry failed after a partial pass")
}

func TestAIApplySweepNotifiesWhatItMoved(t *testing.T) {
	store := &sweepTestStore{
		possibleSubmitFinishStore: newPossibleSubmitFinishStore("ljx_sweep"),
		released: []aiApplySweptRun{
			{ProfileID: "p1", RunID: "r1", Status: aiRunQueued, JobTitle: "Requeued"},
			{ProfileID: "p1", RunID: "r2", Status: aiRunNeedsUser, Reason: "uncertain-submit", JobTitle: "Maybe sent", JobCompany: "Acme"},
			{ProfileID: "p2", RunID: "r3", Status: aiRunFailed, Reason: "timeout", JobTitle: "Timed out"},
		},
		expired: []aiApplySweptRun{{ProfileID: "p3", RunID: "r4", Status: aiRunFailed, Reason: aiApplyNeedsUserExpiredReason, JobTitle: "Waited"}},
	}
	h := newTestHandler(store, nil, nil, nil, nil, nil)
	h.sweepAIApplyRuns(context.Background(), store)
	notes := strings.Join(store.notifications, "\n")
	if len(store.notifications) != 3 || strings.Contains(notes, "Requeued") {
		t.Fatalf("notifications = %v, want one each for the uncertain, timed-out and expired runs", store.notifications)
	}
	for _, want := range []string{"AI Apply needs you: Maybe sent", "AI Apply could not apply: Timed out", "AI Apply stopped waiting: Waited", "14 days"} {
		if !strings.Contains(notes, want) {
			t.Fatalf("notifications missing %q: %v", want, store.notifications)
		}
	}
	if strings.Contains(notes, "tab AI Apply left open") {
		t.Fatalf("a swept run has no open tab: %v", store.notifications)
	}
}

func TestAIApplyExpirySQLMatchesItsDays(t *testing.T) {
	if !strings.Contains(aiApplyNeedsUserExpirySQL, "'"+strconv.Itoa(aiApplyNeedsUserExpiryDays)+" days'") {
		t.Fatalf("expiry SQL %s does not say %d days", aiApplyNeedsUserExpirySQL, aiApplyNeedsUserExpiryDays)
	}
	if !strings.Contains(aiApplyNeedsUserExpiredReason, strconv.Itoa(aiApplyNeedsUserExpiryDays)+" days") {
		t.Fatalf("expired reason %q", aiApplyNeedsUserExpiredReason)
	}
	if strings.Contains(expireWaitingRunsSQL, "profile_id = $") || strings.Contains(releaseAllExpiredRunsSQL, "profile_id = $") {
		t.Fatal("the sweep must cover every profile")
	}
	if !strings.HasPrefix(releaseExpiredRunsSQL, releaseExpiredRunsUpdateSQL) || !strings.Contains(releaseAllExpiredRunsSQL, releaseExpiredRunsUpdateSQL) {
		t.Fatal("the per-profile release and the sweep must share one update")
	}
}

type claimRetryStore struct {
	*claimPriorStore
	attemptsLeft bool
	requeued     []string
}

func (s *claimRetryStore) RequeueInterruptedAIApplyRun(_ context.Context, _, runID, _ string) (*AIApplyRun, error) {
	if !s.attemptsLeft {
		return nil, nil
	}
	s.requeued = append(s.requeued, runID)
	return &AIApplyRun{ID: runID, Status: aiRunQueued}, nil
}

func TestRunnerClaimRequeuesARunItCannotCheck(t *testing.T) {
	t.Setenv("SECRETS_ENCRYPTION_KEY", base64.StdEncoding.EncodeToString(make([]byte, 32)))
	const token = "ljx_claim_unchecked"
	p := proProfile()
	for _, attemptsLeft := range []bool{true, false} {
		run := func(id string) *AIApplyRun {
			return &AIApplyRun{ID: id, ApplicationID: testAppID, Status: aiRunRunning, JobTitle: "Engineer",
				ApplyURL: "https://boards.greenhouse.io/acme/jobs/1", ATSProvider: "greenhouse", SiteKey: "greenhouse:boards.greenhouse.io/acme"}
		}
		store := &claimRetryStore{attemptsLeft: attemptsLeft, claimPriorStore: &claimPriorStore{
			jobBoardClaimStore: &jobBoardClaimStore{
				commercialTestStore: &commercialTestStore{
					fakeFeatureStore: &fakeFeatureStore{appByID: &Application{ID: testAppID, Status: "saved", JobTitle: "Engineer", JobCompany: "Acme"}},
					extTokenHash:     extensionTokenHash(token),
					aiSettings:       AIApplySettings{Enabled: true, Mode: "manual", ReapplyCooldownDays: 30},
				},
				claims: []*AIApplyRun{run("first"), run("second")},
			},
			err: errors.New("db down"),
		}}
		h := newTestHandler(store, fakeAuth{p: p}, nil, aiApplyProfiles{p: p}, nil, nil)
		configureHealthyApplyInbox(h)
		mux := http.NewServeMux()
		h.Register(mux)
		req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/ai-apply/claim", strings.NewReader(`{"runnerId":"runner-1"}`))
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code != http.StatusServiceUnavailable || len(store.claims) != 1 {
			t.Fatalf("claim = %d: %s with %d runs left, want 503 and the second run untouched", rec.Code, rec.Body.String(), len(store.claims))
		}
		if attemptsLeft && (strings.Join(store.requeued, "|") != "first" || len(store.finished) != 0) {
			t.Fatalf("requeued = %v, finished = %v; want the run back in the queue", store.requeued, store.finished)
		}
		if attemptsLeft && len(store.notifications) != 0 {
			t.Fatalf("unexpected alerts for a retry: %v", store.notifications)
		}
		if !attemptsLeft && (len(store.notifications) != 1 || !strings.Contains(store.notifications[0], "ai-apply-run:first") || strings.Contains(store.notifications[0], "db down")) {
			t.Fatalf("failed check alerts = %v", store.notifications)
		}
		if !attemptsLeft && strings.Join(store.finished, "|") != "first failed "+aiApplyDuplicateCheckFailed {
			t.Fatalf("finished = %v; want a run out of attempts failed", store.finished)
		}
	}
}

type contextSweepStore struct {
	*sweepTestStore
	ctxErr error
}

func (s *contextSweepStore) CreateNotification(ctx context.Context, _, _, title, _ string, _, _ *string) (Notification, error) {
	s.notifications = append(s.notifications, title)
	s.ctxErr = errors.Join(s.ctxErr, ctx.Err())
	return Notification{}, ctx.Err()
}

func TestAIApplySweepNotifiesDuringShutdown(t *testing.T) {
	store := &contextSweepStore{sweepTestStore: &sweepTestStore{
		possibleSubmitFinishStore: newPossibleSubmitFinishStore("ljx_sweep_shutdown"),
		released:                  []aiApplySweptRun{{ProfileID: "p2", RunID: "r3", Status: aiRunFailed, Reason: "timeout", JobTitle: "Timed out"}},
	}}
	h := newTestHandler(store, nil, nil, nil, nil, nil)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	h.sweepAIApplyRuns(ctx, store)
	if len(store.notifications) != 1 || store.ctxErr != nil {
		t.Fatalf("notifications = %v, context error = %v; want the moved run announced", store.notifications, store.ctxErr)
	}
}
