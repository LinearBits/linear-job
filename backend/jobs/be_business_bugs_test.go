package jobs

import (
	"context"
	"encoding/base64"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mail"

	"github.com/LinearBits/linear-job/access/accesstest"
)

type reschedulingEmailGuardStore struct {
	Store
	jobErr        error
	guardErr      error
	rescheduled   int
	lastReschedTo time.Time
}

func (s *reschedulingEmailGuardStore) GetJob(context.Context, string) (*JobDetail, error) {
	if s.jobErr != nil {
		return nil, s.jobErr
	}
	return &JobDetail{JobSummary: JobSummary{ID: testJobID, Status: "active"}}, nil
}

func (s *reschedulingEmailGuardStore) EmailApplySendReviewReason(context.Context, EmailApplyOperation) (string, error) {
	return "", s.guardErr
}

func (s *reschedulingEmailGuardStore) RescheduleEmailApply(_ context.Context, _ EmailApplyOperation, next time.Time, _ string) (bool, error) {
	s.rescheduled++
	s.lastReschedTo = next
	return true, nil
}

func TestDeliverEmailApplyReschedulesOnPreSendErrors(t *testing.T) {
	now := func() time.Time { return time.Date(2026, 12, 31, 12, 0, 0, 0, time.UTC) }
	for _, tc := range []struct {
		name  string
		store *reschedulingEmailGuardStore
	}{
		{"eligibility error", &reschedulingEmailGuardStore{jobErr: errors.New("db down")}},
		{"guard error", &reschedulingEmailGuardStore{guardErr: errors.New("db timeout")}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := &Handler{repo: tc.store}
			err := h.deliverEmailApplyOperation(context.Background(), EmailApplyOperation{
				ID: "op-1", State: "sending", JobID: testJobID, ProfileID: testProfileID,
				Attempts: 1, Subject: "Application", BodyText: "Please find my application attached.",
			}, now)
			if !errors.Is(err, errEmailApplyPending) || tc.store.rescheduled != 1 || !tc.store.lastReschedTo.After(now()) {
				t.Fatalf("err=%v rescheduled=%d next=%v", err, tc.store.rescheduled, tc.store.lastReschedTo)
			}
		})
	}
}

func TestAnswersAwaitingReviewSkipsCorrectedAndPrefersCorrectedText(t *testing.T) {
	got := answersAwaitingReview([]RunAnswer{
		{Key: "q1", Label: "Corrected?", Answer: "Stale", CorrectedAnswer: "Fresh", Source: "ai", Review: "corrected"},
		{Key: "q2", Label: "Kept with override?", Answer: "Stale", CorrectedAnswer: "Fresh", Source: "ai", Review: "correct"},
		{Key: "q3", Label: "Unreviewed", Answer: "Draft", Source: "template"},
	})
	want := []ReviewedAnswer{
		{Question: "Kept with override?", Answer: "Fresh"},
		{Question: "Unreviewed", Answer: "Draft"},
	}
	if len(got) != len(want) || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("got=%+v want=%+v", got, want)
	}
}

type failingRequeueReviewStore struct {
	*reviewStore
	requeueErr error
	atomicUsed bool
	requeueOut *AIApplyRun
}

func (s *failingRequeueReviewStore) RequeueAIApplyRun(context.Context, string, string, bool) (*AIApplyRun, error) {
	s.requeues++
	if s.requeueErr != nil {
		return nil, s.requeueErr
	}
	return s.requeueOut, nil
}

func TestApproveDoesNotLearnWhenRequeueFails(t *testing.T) {
	base := heldForReview("ljx_approve_fail_requeue")
	store := &failingRequeueReviewStore{reviewStore: base, requeueErr: errAIApplyQueueCapacity}
	p := proProfile()
	h := newTestHandler(store, fakeAuth{p: p}, nil, aiApplyProfiles{p: p}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	req := httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/runs/"+base.run.ID+"/approve",
		strings.NewReader(`{"answers":[{"question":"Why us?","answer":"Because."},{"question":"Tell us more","answer":"Much more."}]}`))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusConflict || len(base.reviewed) != 0 {
		t.Fatalf("code=%d body=%s reviewed=%v", rec.Code, rec.Body.String(), base.reviewed)
	}
}

type atomicApproveStore struct {
	*reviewStore
	atomicCalls int
}

func (s *atomicApproveStore) ApproveAndRequeueAIApplyRun(_ context.Context, _, _ string, answers []ReviewedAnswer) (*AIApplyRun, bool, error) {
	s.atomicCalls++
	s.approved = answers
	cp := *s.run
	cp.Status = aiRunQueued
	return &cp, true, nil
}

func TestApproveUsesAtomicStoreWhenAvailable(t *testing.T) {
	base := heldForReview("ljx_approve_atomic")
	store := &atomicApproveStore{reviewStore: base}
	p := proProfile()
	h := newTestHandler(store, fakeAuth{p: p}, nil, aiApplyProfiles{p: p}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	req := httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/runs/"+base.run.ID+"/approve",
		strings.NewReader(`{"answers":[{"question":"Why us?","answer":"Because."},{"question":"Tell us more","answer":"Much more."}]}`))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || store.atomicCalls != 1 || base.requeues != 0 || len(base.reviewed) != 2 {
		t.Fatalf("code=%d body=%s atomic=%d requeues=%d reviewed=%v", rec.Code, rec.Body.String(), store.atomicCalls, base.requeues, base.reviewed)
	}
}

func TestTypedAnswerRechecksSignatureAndCertificationOnFullLabel(t *testing.T) {
	prefix := "Please confirm that you have reviewed the entire candidate privacy policy for "
	for _, tc := range []struct {
		name string
		full string
	}{
		{"signature", prefix + "this role and enter your legal signature"},
		{"certification", prefix + "this role and certify that all statements are true"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cut := strings.TrimSpace(tc.full[:80])
			store := waitingRun("unknown-field:"+cut, RunAnswer{Key: normalizeQuestion(tc.full), Label: tc.full, FieldType: "text", Source: "none"})
			rec := postRunAnswer(t, store, cut, "Ada Lovelace", false)
			if rec.Code != http.StatusBadRequest || len(store.typed) != 0 {
				t.Fatalf("code=%d body=%s typed=%+v", rec.Code, rec.Body.String(), store.typed)
			}
		})
	}
}

func TestAnswerRequestRejectsNonReusableQuestions(t *testing.T) {
	for _, q := range []string{
		"Type your full name to sign",
		"I certify that all statements are true",
		"Why do you want to work at Acme?",
	} {
		t.Run(q, func(t *testing.T) {
			store := &answerRequestStore{}
			res := postAnswerRequest(t, store, map[string]string{"question": q, "answer": "Valid answer."})
			if res.Code != http.StatusBadRequest || len(store.created) != 0 {
				t.Fatalf("code=%d body=%s created=%+v", res.Code, res.Body.String(), store.created)
			}
		})
	}
}

type coverLetterErrStore struct {
	*commercialTestStore
	letter *CoverLetter
	err    error
}

func (s *coverLetterErrStore) GetCoverLetter(context.Context, string, string) (*CoverLetter, error) {
	return s.letter, s.err
}

func TestBuildRunnerPacketPropagatesLetterErrAndHoldsUnresolvedLetter(t *testing.T) {
	t.Setenv("SECRETS_ENCRYPTION_KEY", base64.StdEncoding.EncodeToString(make([]byte, 32)))
	letterID := "letter-1"
	app := &Application{ID: testAppID, CoverLetterID: &letterID}
	run := &AIApplyRun{ID: "run-1"}
	p := proProfile()
	settings := defaultAIApplySettings()

	errStore := &coverLetterErrStore{
		commercialTestStore: &commercialTestStore{
			fakeFeatureStore: &fakeFeatureStore{},
			applicantProfile: enabledVault(),
		},
		err: errors.New("cover letter read failed"),
	}
	h := newTestHandler(errStore, fakeAuth{p: p}, nil, nil, nil, nil)
	if _, err := h.buildRunnerPacket(context.Background(), errStore, p, settings, run, app); err == nil {
		t.Fatal("expected cover letter error to propagate")
	}

	heldStore := &coverLetterErrStore{
		commercialTestStore: &commercialTestStore{
			fakeFeatureStore: &fakeFeatureStore{},
			applicantProfile: enabledVault(),
		},
		letter: &CoverLetter{ID: letterID, Source: "manual", Body: "Dear [Company Name], hello."},
	}
	h2 := newTestHandler(heldStore, fakeAuth{p: p}, nil, nil, nil, nil)
	packet, err := h2.buildRunnerPacket(context.Background(), heldStore, p, settings, run, app)
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if packet.CoverLetter != "" || packet.Policy["coverLetterHeld"] != true {
		t.Fatalf("expected unresolved cover letter to be held, got letter=%q policy=%v", packet.CoverLetter, packet.Policy)
	}
}

type getAppErrStore struct {
	*fakeStore
	getAppErr error
}

func (s *getAppErrStore) GetApplication(context.Context, string, string) (*Application, error) {
	if s.getAppErr != nil {
		return nil, s.getAppErr
	}
	return s.fakeStore.app, nil
}

func TestHandleApplyByEmailFailsClosedOnGetErrAndUsesTypedErrors(t *testing.T) {
	p := proProfile()
	errStore := &getAppErrStore{fakeStore: &fakeStore{app: savedKitApp(), vault: enabledVault()}, getAppErr: errors.New("db down")}
	h := emailHandler(errStore, &fakeDeliverer{})
	h.auth = fakeAuth{p: p}
	mux := http.NewServeMux()
	h.Register(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/applications/"+testAppID+"/apply-by-email", nil))
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("getApp err status=%d body=%s, want 500", rec.Code, rec.Body.String())
	}

	// An unexpected DB error containing "not found" / "credits" must stay 500, not map to 404/402.
	sneakyStore := &fakeStore{
		app: savedKitApp(), vault: enabledVault(), employerStored: "jobs@employer.com",
		prepareErr: errors.New("credits table not found in inbox schema"),
	}
	h2 := emailHandler(sneakyStore, &fakeDeliverer{})
	h2.auth = fakeAuth{p: p}
	mux2 := http.NewServeMux()
	h2.Register(mux2)
	rec2 := httptest.NewRecorder()
	mux2.ServeHTTP(rec2, httptest.NewRequest(http.MethodPost, "/api/jobs/applications/"+testAppID+"/apply-by-email", nil))
	if rec2.Code != http.StatusInternalServerError {
		t.Fatalf("sneaky db err status=%d body=%s, want 500", rec2.Code, rec2.Body.String())
	}
}

type withdrawGuardStore struct {
	*withdrawStore
	delivering bool
	suppressed bool
	cancelErr  error
	canceled   []string
}

func (s *withdrawGuardStore) HasDeliveringEmailApply(context.Context, string, string) (bool, error) {
	return s.delivering, nil
}
func (s *withdrawGuardStore) IsSuppressedBounceRecipient(context.Context, string, string) (bool, error) {
	return s.suppressed, nil
}
func (s *withdrawGuardStore) CancelEmailAIApplyRun(_ context.Context, _, runID, reason string) (*AIApplyRun, error) {
	s.canceled = append(s.canceled, runID+"|"+reason)
	if s.cancelErr != nil {
		return nil, s.cancelErr
	}
	return &AIApplyRun{ID: runID, Status: aiRunCanceled}, nil
}

func TestWithdrawByEmailGuardsSavedDeliveringAndSuppressed(t *testing.T) {
	saved := newWithdrawStore(withdrawalContact{Address: "jobs@acme.example"})
	saved.appByID.Status = "saved"
	if rec, sent := postWithdraw(t, saved, ""); rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "not_submitted") || len(sent.sentFrom) != 0 {
		t.Fatalf("saved withdraw = %d (%s) sends=%d", rec.Code, rec.Body.String(), len(sent.sentFrom))
	}

	deliv := &withdrawGuardStore{withdrawStore: newWithdrawStore(withdrawalContact{Address: "jobs@acme.example"}), delivering: true}
	if rec, sent := postWithdraw(t, deliv, ""); rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "email_apply_delivering") || len(sent.sentFrom) != 0 {
		t.Fatalf("delivering withdraw = %d (%s) sends=%d", rec.Code, rec.Body.String(), len(sent.sentFrom))
	}

	bounced := &withdrawGuardStore{withdrawStore: newWithdrawStore(withdrawalContact{Address: "jobs@acme.example"}), suppressed: true}
	if rec, sent := postWithdraw(t, bounced, ""); rec.Code != http.StatusConflict || len(sent.sentFrom) != 0 {
		t.Fatalf("suppressed withdraw = %d (%s) sends=%d", rec.Code, rec.Body.String(), len(sent.sentFrom))
	}

	emailCancel := &withdrawGuardStore{withdrawStore: newWithdrawStore(withdrawalContact{Address: "jobs@acme.example"}), cancelErr: errEmailApplyDelivering}
	emailCancel.openRun = &AIApplyRun{ID: "email-run", Channel: "email"}
	rec, sent := postWithdraw(t, emailCancel, "")
	if rec.Code != http.StatusOK || len(sent.sentFrom) != 1 || len(emailCancel.canceled) != 1 || !strings.Contains(rec.Body.String(), "warnings") {
		t.Fatalf("email cancel warning withdraw = %d (%s) canceled=%v", rec.Code, rec.Body.String(), emailCancel.canceled)
	}
}

func TestHandleOAuthRevokeReturnsErrorsForMissingStoreAndBadForm(t *testing.T) {
	h := &Handler{}
	req := httptest.NewRequest(http.MethodPost, "/api/oauth/revoke", strings.NewReader("token=abc"))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.RemoteAddr = "198.51.100.21:1234"
	rec := httptest.NewRecorder()
	h.handleOAuthRevoke(rec, req)
	if rec.Code != http.StatusServiceUnavailable || !strings.Contains(rec.Body.String(), "temporarily_unavailable") {
		t.Fatalf("missing store: code=%d body=%s", rec.Code, rec.Body.String())
	}

	store := &fakeOAuthStore{}
	h2 := &Handler{repo: store}
	req2 := httptest.NewRequest(http.MethodPost, "/api/oauth/revoke", strings.NewReader("%zz"))
	req2.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req2.RemoteAddr = "198.51.100.22:1234"
	rec2 := httptest.NewRecorder()
	h2.handleOAuthRevoke(rec2, req2)
	if rec2.Code != http.StatusBadRequest || !strings.Contains(rec2.Body.String(), "invalid_request") {
		t.Fatalf("bad form: code=%d body=%s", rec2.Code, rec2.Body.String())
	}
}

func TestDecideMatchRequiresExistingSelfConsent(t *testing.T) {
	p := proProfile()
	app := &Application{ID: testAppID, JobID: testJobID, Status: "saved", CreatedAt: time.Now()}
	for _, tc := range []struct {
		name     string
		settings AIApplySettings
	}{
		{"disabled", AIApplySettings{Enabled: false}},
		{"no consent", AIApplySettings{Enabled: true}},
		{"admin consent", AIApplySettings{Enabled: true, Consent: &AIApplyConsent{Version: aiApplyTermsVersion, Actor: aiApplyConsentAdmin, At: time.Now()}}},
		{"old terms", AIApplySettings{Enabled: true, Consent: &AIApplyConsent{Version: "old", Actor: aiApplyConsentSelf, At: time.Now()}}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := &settingsConsentStore{commercialTestStore: &commercialTestStore{fakeFeatureStore: &fakeFeatureStore{}, aiSettings: tc.settings}}
			h := newTestHandler(store, fakeAuth{p: p}, nil, nil, nil, nil)
			if _, err := h.decideMatch(context.Background(), p, app, "approve", "", "mcp"); err == nil {
				t.Fatal("expected approve without valid self consent to fail")
			}
			if len(store.consents) != 0 {
				t.Fatalf("decideMatch must not record consent, got %v", store.consents)
			}
		})
	}
}

func TestMailSendAndReplyRejectOversizedBody(t *testing.T) {
	p := proProfile()
	deliverer := &testMailDeliverer{}
	svc := mail.NewService(deliverer, mail.Config{ApplyMailDomain: "careers.linearbits.com"})
	h := newTestHandler(&fakeStore{vault: enabledVault()}, fakeAuth{p: p}, nil, nil, nil, svc)
	mux := http.NewServeMux()
	h.Register(mux)
	oversized := strings.Repeat("x", maxCoverLetterLen+1)

	rec1 := httptest.NewRecorder()
	mux.ServeHTTP(rec1, httptest.NewRequest(http.MethodPost, "/api/jobs/mail/send",
		strings.NewReader(`{"to":"hr@acme.example","subject":"Hi","body":"`+oversized+`"}`)))
	if rec1.Code != http.StatusBadRequest || len(deliverer.sentFrom) != 0 {
		t.Fatalf("send oversized = %d (%s) sends=%d", rec1.Code, rec1.Body.String(), len(deliverer.sentFrom))
	}

	rec2 := httptest.NewRecorder()
	mux.ServeHTTP(rec2, httptest.NewRequest(http.MethodPost, "/api/jobs/mail/threads/"+testAppID+"/reply",
		strings.NewReader(`{"body":"`+oversized+`"}`)))
	if rec2.Code != http.StatusBadRequest || len(deliverer.sentFrom) != 0 {
		t.Fatalf("reply oversized = %d (%s) sends=%d", rec2.Code, rec2.Body.String(), len(deliverer.sentFrom))
	}
}

type siteAccountTestStore struct {
	*commercialTestStore
	account *SiteAccount
}

func (s *siteAccountTestStore) GetSiteAccount(context.Context, string, string) (*SiteAccount, error) {
	return s.account, nil
}

func (s *siteAccountTestStore) UpsertSiteAccount(_ context.Context, _ string, in SiteAccountInput) (SiteAccount, error) {
	return SiteAccount{ID: s.account.ID, SiteKey: in.SiteKey, LoginURL: in.LoginURL, Username: in.Username}, nil
}

func TestUpdateSiteAccountRejectsUnsafeNonEmptyLoginURL(t *testing.T) {
	p := proProfile()
	store := &siteAccountTestStore{
		commercialTestStore: &commercialTestStore{fakeFeatureStore: &fakeFeatureStore{}},
		account:             &SiteAccount{ID: testAppID, SiteKey: "greenhouse:acme", Username: "ada", LoginURL: "https://boards.greenhouse.io/acme"},
	}
	h := newTestHandler(store, fakeAuth{p: p}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPatch, "/api/jobs/ai-apply/accounts/"+testAppID,
		strings.NewReader(`{"loginUrl":"javascript:alert(1)"}`)))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("unsafe loginUrl = %d (%s), want 400", rec.Code, rec.Body.String())
	}
}

type atomicSettingsConsentStore struct {
	*commercialTestStore
	calls        int
	lastConsFlag bool
}

func (s *atomicSettingsConsentStore) SaveAIApplySettingsWithConsent(_ context.Context, _ string, in AIApplySettings, recordConsent bool, version, actor string) (AIApplySettings, error) {
	s.calls++
	s.lastConsFlag = recordConsent
	if recordConsent {
		in.Consent = &AIApplyConsent{Version: version, Actor: actor, At: time.Now()}
	}
	return in, nil
}

func TestPutAIApplySettingsUsesAtomicConsentStore(t *testing.T) {
	p := proProfile()
	store := &atomicSettingsConsentStore{commercialTestStore: &commercialTestStore{
		fakeFeatureStore: &fakeFeatureStore{},
		aiSettings:       AIApplySettings{Enabled: false, Mode: "manual"},
	}}
	h := newTestHandler(store, fakeAuth{p: p}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPut, "/api/jobs/ai-apply/settings",
		strings.NewReader(`{"enabled":true}`)))
	if rec.Code != http.StatusOK || store.calls != 1 || !store.lastConsFlag {
		t.Fatalf("code=%d body=%s calls=%d flag=%v", rec.Code, rec.Body.String(), store.calls, store.lastConsFlag)
	}
}

func TestRunnerMayAttachScreenshotClampsRunnerID(t *testing.T) {
	longID := strings.Repeat("r", 150)
	run := &AIApplyRun{
		Status:         aiRunRunning,
		runnerID:       clampLen(longID, 100),
		LeaseExpiresAt: ptrTime(time.Now().Add(time.Minute)),
	}
	if !runnerMayAttachScreenshot(run, longID, time.Now()) {
		t.Fatal("expected clamped runnerID to match run.runnerID")
	}
}

func ptrTime(t time.Time) *time.Time { return &t }

type undoPatchStore struct {
	*fakeStore
	updateErr error
	updateNil bool
}

func (s *undoPatchStore) UpdateApplication(context.Context, string, string, ApplicationUpdate) (*Application, error) {
	if s.updateErr != nil {
		return nil, s.updateErr
	}
	if s.updateNil {
		return nil, nil
	}
	return s.fakeStore.app, nil
}

func TestPatchApplicationRefundsDailyApplyOnUpdateFailure(t *testing.T) {
	p := &jobcontract.Profile{ID: testProfileID, PlanID: "free"}
	eng := accesstest.Engine()
	eng.SetTrackedJobsLimit("free", 1)
	oldApp := &Application{ID: testAppID, Status: "saved", CreatedAt: time.Now().Add(-48 * time.Hour)}
	store := &undoPatchStore{fakeStore: &fakeStore{app: oldApp}, updateErr: errors.New("db write failed")}
	h := newTestHandler(store, fakeAuth{p: p}, nil, aiApplyProfiles{p: p}, nil, nil)
	h.SetEntitlementEngine(eng)
	applied := "applied"
	if _, err := h.patchApplication(context.Background(), applicationWriter{ProfileID: p.ID, Source: ApplicationChangeSourceWeb}, testAppID, ApplicationUpdate{Status: &applied}); err == nil {
		t.Fatal("expected update error")
	}
	if _, err := h.takeDailyJob(context.Background(), p, "other-job"); err != nil {
		t.Fatalf("expected failed patch to refund daily slot, got %v", err)
	}
}

type prepareExtErrStore struct {
	*extensionTestStore
	app    *Application
	appErr error
	edErr  error
}

func (s *prepareExtErrStore) GetApplication(context.Context, string, string) (*Application, error) {
	return s.app, s.appErr
}
func (s *prepareExtErrStore) FindExtensionCapture(context.Context, string, ExtensionCaptureLookup) (*ExtensionCaptureRecord, error) {
	return &ExtensionCaptureRecord{ApplicationID: testAppID}, nil
}
func (s *prepareExtErrStore) ApplyExtensionCaptureEdits(context.Context, string, string, ApplicationUpdate, string, *time.Time) (extensionEditResult, error) {
	return extensionEditsApplied, s.edErr
}

func TestPrepareExtensionCaptureFailsClosedAndRefundsOnEditError(t *testing.T) {
	p := &jobcontract.Profile{ID: testProfileID, PlanID: "free"}
	getErr := errors.New("app lookup failed")
	store1 := &prepareExtErrStore{extensionTestStore: &extensionTestStore{}, appErr: getErr}
	h1 := newTestHandler(store1, fakeAuth{p: p}, nil, aiApplyProfiles{p: p}, nil, nil)
	if _, _, err := h1.prepareExtensionCapture(context.Background(), store1, p.ID, ExtensionCaptureLookup{}, "", extensionUpsertRequest{Status: "saved"}); !errors.Is(err, getErr) {
		t.Fatalf("expected getErr, got %v", err)
	}

	eng := accesstest.Engine()
	eng.SetTrackedJobsLimit("free", 1)
	editErr := errors.New("edit write failed")
	notes := "hello"
	store2 := &prepareExtErrStore{
		extensionTestStore: &extensionTestStore{},
		app:                &Application{ID: testAppID, Status: "saved", CreatedAt: time.Now().Add(-48 * time.Hour)},
		edErr:              editErr,
	}
	h2 := newTestHandler(store2, fakeAuth{p: p}, nil, aiApplyProfiles{p: p}, nil, nil)
	h2.SetEntitlementEngine(eng)
	if _, _, err := h2.prepareExtensionCapture(context.Background(), store2, p.ID, ExtensionCaptureLookup{}, "", extensionUpsertRequest{Status: "applied", Notes: &notes}); !errors.Is(err, editErr) {
		t.Fatalf("expected editErr, got %v", err)
	}
	if _, err := h2.takeDailyJob(context.Background(), p, "other-job"); err != nil {
		t.Fatalf("expected edit error to refund daily slot, got %v", err)
	}
}
