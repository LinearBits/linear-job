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

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mail"
)

// These tests lock in the security-critical idempotency + credit accounting of
// the assisted-apply handlers. They run without a database: fakeStore satisfies
// the jobs.Store interface by embedding it (only the methods each path
// touches are implemented; anything else would panic if unexpectedly reached).

const (
	testAppID     = "11111111-1111-1111-1111-111111111111"
	testProfileID = "22222222-2222-2222-2222-222222222222"
	testJobID     = "33333333-3333-3333-3333-333333333333"
	testApplyURL  = "https://employer.example.com/apply"
)

type adjustCall struct {
	delta  int
	reason string
	refID  string
}

type submitCall struct{ id, method string }
type revertCall struct{ id, method string }
type grantCall struct {
	allotment int
	periodRef string
}

// fakeStore is an in-memory Store. Behavior is driven by the exported fields;
// call bookkeeping is captured so tests can assert exact credit/claim counts.
type fakeStore struct {
	Store // embedded interface: any unimplemented method panics if hit

	job     *JobDetail
	app     *Application
	vault   *ApplicantProfile
	answers []Answer

	balance int

	forceClaimLost bool  // SubmitApplication loses the atomic claim (concurrent winner)
	submitErr      error // SubmitApplication returns this error
	adjustErr      error // AdjustCredits returns this error
	prepareErr     error
	markSentErr    error
	completeErr    error
	appendErr      error
	resolveErr     error

	employerStored   string
	employerApplyURL string

	adjustCalls     []adjustCall
	grantCalls      []grantCall
	submitCalls     []submitCall
	revertCalls     []revertCall
	notifyCalls     int
	appendCalls     int
	markSentCalls   int
	rescheduleCalls int
	completeCalls   int
	needsReviewSeen bool
	emailOp         *EmailApplyOperation
	resolveCalls    []EmailApplyResolutionInput
	resolveResult   EmailApplyResolutionResult
}

func (s *fakeStore) GetApplication(context.Context, string, string) (*Application, error) {
	return s.app, nil
}

func (s *fakeStore) GetCreditBalance(context.Context, string, int) (int, error) {
	return s.balance, nil
}

// SubmitApplication mirrors the real store's atomic "claim only a 'saved' row"
// contract: it flips 'saved' -> 'applied' and reports claimed=true exactly once;
// any later call (or a forced concurrent loss) reports claimed=false.
func (s *fakeStore) SubmitApplication(_ context.Context, id, _, method string) (bool, error) {
	s.submitCalls = append(s.submitCalls, submitCall{id: id, method: method})
	if s.submitErr != nil {
		return false, s.submitErr
	}
	if s.forceClaimLost {
		return false, nil
	}
	if s.app != nil && s.app.Status == "saved" {
		s.app.Status = "applied"
		s.app.ApplyMethod = method
		return true, nil
	}
	return false, nil
}

// AdjustCredits models an atomic balance guard: a spend that would overdraw is
// rejected with ok=false and leaves the balance untouched.
func (s *fakeStore) AdjustCredits(_ context.Context, _ string, delta int, reason, refID string, _ int) (int, bool, error) {
	s.adjustCalls = append(s.adjustCalls, adjustCall{delta: delta, reason: reason, refID: refID})
	if s.adjustErr != nil {
		return s.balance, false, s.adjustErr
	}
	if delta < 0 && s.balance+delta < 0 {
		return s.balance, false, nil
	}
	s.balance += delta
	return s.balance, true, nil
}

func (s *fakeStore) GrantMonthlyCredits(_ context.Context, _ string, allotment int, periodRef string) (bool, error) {
	s.grantCalls = append(s.grantCalls, grantCall{allotment: allotment, periodRef: periodRef})
	return len(s.grantCalls) == 1, nil
}

func (s *fakeStore) RevertApplicationApply(_ context.Context, id, _, method string) (bool, error) {
	s.revertCalls = append(s.revertCalls, revertCall{id: id, method: method})
	if s.app != nil {
		s.app.Status = "saved"
		s.app.ApplyMethod = ""
	}
	return true, nil
}

func (s *fakeStore) CreateNotification(context.Context, string, string, string, string, *string, *string) (Notification, error) {
	s.notifyCalls++
	return Notification{}, nil
}

func (s *fakeStore) GetApplicantProfile(context.Context, string) (*ApplicantProfile, error) {
	return s.vault, nil
}

func (s *fakeStore) ListAnswers(context.Context, string) ([]Answer, error) {
	return s.answers, nil
}

func (s *fakeStore) GetCoverLetter(context.Context, string, string) (*CoverLetter, error) {
	return &CoverLetter{ID: "55555555-5555-5555-5555-555555555555", Body: "I am interested in this role."}, nil
}

func (s *fakeStore) GetJobApplyEmail(context.Context, string) (string, string, error) {
	return s.employerStored, s.employerApplyURL, nil
}

func (s *fakeStore) AppendEmailMessage(context.Context, string, *string, *string, string, string, string, string, string, []string, string, string, json.RawMessage) (EmailThread, EmailMessage, error) {
	s.appendCalls++
	return EmailThread{}, EmailMessage{}, s.appendErr
}

func (s *fakeStore) PrepareEmailApply(_ context.Context, in EmailApplyPrepare) (EmailApplyPrepareResult, error) {
	if s.prepareErr != nil {
		return EmailApplyPrepareResult{}, s.prepareErr
	}
	if s.emailOp != nil {
		switch s.emailOp.State {
		case "completed":
			return EmailApplyPrepareResult{Disposition: EmailApplyCompleted, Balance: s.balance, Operation: s.emailOp}, nil
		case "sent":
			s.emailOp.LeaseToken = "lease-finalize"
			return EmailApplyPrepareResult{Disposition: EmailApplyFinalize, Balance: s.balance, Operation: s.emailOp}, nil
		case "pending":
			s.emailOp.State = "sending"
			s.emailOp.Attempts++
			s.emailOp.LeaseToken = "lease-retry"
			return EmailApplyPrepareResult{Disposition: EmailApplyReady, Balance: s.balance, Operation: s.emailOp}, nil
		case "needs_review":
			return EmailApplyPrepareResult{Disposition: EmailApplyNeedsReview, Balance: s.balance, Operation: s.emailOp}, nil
		default:
			return EmailApplyPrepareResult{Disposition: EmailApplyBusy, Balance: s.balance, Operation: s.emailOp}, nil
		}
	}
	if s.app == nil || s.app.Status != "saved" {
		return EmailApplyPrepareResult{Disposition: EmailApplyAlreadyApplied, Balance: s.balance}, nil
	}
	if s.balance < 1 {
		return EmailApplyPrepareResult{Disposition: EmailApplyOutOfCredits, Balance: s.balance}, nil
	}
	s.balance--
	s.adjustCalls = append(s.adjustCalls, adjustCall{delta: -1, reason: "email_apply", refID: in.ApplicationID})
	s.submitCalls = append(s.submitCalls, submitCall{id: in.ApplicationID, method: "email"})
	s.app.Status = "applied"
	s.app.ApplyMethod = "email"
	s.emailOp = &EmailApplyOperation{
		ID: "operation-1", ApplicationID: in.ApplicationID, ProfileID: in.ProfileID, JobID: in.JobID,
		State: "sending", IdempotencyKey: "linear-job-email-apply-" + in.ApplicationID,
		FromAddress: in.FromAddress, ToAddress: in.ToAddress, Subject: in.Subject,
		BodyText: in.BodyText, BodyHTML: in.BodyHTML, AttachmentFilename: in.AttachmentFilename,
		AttachmentContentType: in.AttachmentContentType, AttachmentContent: in.AttachmentContent,
		JobTitle: in.JobTitle, JobCompany: in.JobCompany, Attempts: 1, LeaseToken: "lease-1",
		CreatedAt: time.Now().UTC(),
	}
	return EmailApplyPrepareResult{Disposition: EmailApplyReady, Balance: s.balance, Operation: s.emailOp}, nil
}

func (s *fakeStore) ResolveEmailApply(_ context.Context, in EmailApplyResolutionInput) (EmailApplyResolutionResult, error) {
	s.resolveCalls = append(s.resolveCalls, in)
	if s.resolveErr != nil {
		return EmailApplyResolutionResult{}, s.resolveErr
	}
	return s.resolveResult, nil
}

func (s *fakeStore) ClaimEmailApply(context.Context) (*EmailApplyOperation, error) {
	if s.emailOp == nil || s.emailOp.State == "completed" {
		return nil, nil
	}
	if s.emailOp.State == "needs_review" {
		if s.needsReviewSeen {
			return nil, nil
		}
		s.needsReviewSeen = true
		copy := *s.emailOp
		return &copy, nil
	}
	if s.emailOp.State == "pending" {
		s.emailOp.State = "sending"
		s.emailOp.Attempts++
	}
	s.emailOp.LeaseToken = "worker-lease"
	copy := *s.emailOp
	return &copy, nil
}

func (s *fakeStore) MarkEmailApplySent(_ context.Context, op EmailApplyOperation, providerID string) (bool, error) {
	s.markSentCalls++
	if s.markSentErr != nil {
		return false, s.markSentErr
	}
	if s.emailOp == nil || s.emailOp.LeaseToken != op.LeaseToken {
		return false, nil
	}
	s.emailOp.State = "sent"
	if providerID == "" {
		providerID = "idempotency:" + op.IdempotencyKey
	}
	s.emailOp.ProviderID = providerID
	return true, nil
}

func (s *fakeStore) RescheduleEmailApply(_ context.Context, op EmailApplyOperation, _ time.Time, _ string) (bool, error) {
	s.rescheduleCalls++
	if s.emailOp == nil {
		return false, nil
	}
	if s.emailOp.State != "sent" {
		s.emailOp.State = "pending"
	}
	s.emailOp.LeaseToken = ""
	return true, nil
}

func (s *fakeStore) CompleteEmailApply(context.Context, EmailApplyOperation) (bool, error) {
	s.completeCalls++
	if s.completeErr != nil {
		return false, s.completeErr
	}
	if s.emailOp == nil || s.emailOp.State != "sent" {
		return false, nil
	}
	s.emailOp.State = "completed"
	s.notifyCalls++
	return true, nil
}

// spendCount reports how many AdjustCredits(delta=-1) charges were recorded.
func (s *fakeStore) spendCount() int {
	n := 0
	for _, c := range s.adjustCalls {
		if c.delta == -1 {
			n++
		}
	}
	return n
}

// refundCount reports how many AdjustCredits(delta=+1) refunds were recorded.
func (s *fakeStore) refundCount() int {
	n := 0
	for _, c := range s.adjustCalls {
		if c.delta == 1 {
			n++
		}
	}
	return n
}

// fakeAuth is a profile.Authenticator that always resolves the same profile.
type fakeAuth struct{ p *profile.Profile }

func (a fakeAuth) ProfileFromRequest(context.Context, *http.Request) (*profile.Profile, int, string) {
	return a.p, 0, ""
}

func (a fakeAuth) SessionsEnabled() bool { return true }

// proProfile is a signed-in Pro subscriber.
func proProfile() *profile.Profile {
	return &profile.Profile{ID: testProfileID, Email: "account@example.com", PlanID: "pro", SubscriptionStatus: "active"}
}

func (f *fakeStore) GetJob(_ context.Context, id string) (*JobDetail, error) {
	if f.job != nil {
		return f.job, nil
	}
	return &JobDetail{JobSummary: JobSummary{ID: id, Status: "active", FirstSeenAt: time.Now()}}, nil
}

func savedKitApp() *Application {
	resumeID := "44444444-4444-4444-4444-444444444444"
	coverLetterID := "55555555-5555-5555-5555-555555555555"
	return &Application{
		ID:            testAppID,
		JobID:         testJobID,
		Status:        "saved",
		KitReady:      true,
		ResumeID:      &resumeID,
		CoverLetterID: &coverLetterID,
		JobTitle:      "Staff Engineer",
		JobCompany:    "Employer Inc",
		Job:           &JobSummary{ApplyURL: testApplyURL},
	}
}

func serveSubmit(t *testing.T, store Store) *httptest.ResponseRecorder {
	return serveSubmitAs(t, store, proProfile())
}

func serveSubmitAs(t *testing.T, store Store, p *profile.Profile) *httptest.ResponseRecorder {
	t.Helper()
	if fake, ok := store.(*fakeStore); ok {
		if fake.vault == nil {
			fake.vault = enabledVault()
		}
		if fake.answers == nil {
			fake.answers = []Answer{{ID: "answer-1", IsDefault: true}}
		}
	}
	h := newTestHandler(store, fakeAuth{p: p}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	req := httptest.NewRequest(http.MethodPost, "/api/jobs/applications/"+testAppID+"/submit", nil)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, req)
	return res
}

func TestFreeAssistedSubmitReceivesMonthlyCreditsWithoutSpendingThem(t *testing.T) {
	store := &fakeStore{app: savedKitApp(), balance: 1}
	free := &profile.Profile{ID: testProfileID, PlanID: "free", SubscriptionStatus: "none"}
	res := serveSubmitAs(t, store, free)
	if res.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", res.Code, res.Body.String())
	}
	if len(store.grantCalls) != 1 || store.grantCalls[0].allotment != 5 || !strings.HasPrefix(store.grantCalls[0].periodRef, "calendar:") {
		t.Fatalf("monthly grants = %+v, want one Free grant of 5", store.grantCalls)
	}
	if store.spendCount() != 0 || store.balance != 1 {
		t.Fatalf("spends=%d balance=%d, want the Free balance intact", store.spendCount(), store.balance)
	}
}

func decodeBody(t *testing.T, res *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(res.Body.Bytes(), &m); err != nil {
		t.Fatalf("decode body: %v (raw %q)", err, res.Body.String())
	}
	return m
}

func TestSubmitApplicationRecordsWithoutSpendingApplyCredits(t *testing.T) {
	store := &fakeStore{app: savedKitApp(), balance: 50}
	res := serveSubmit(t, store)

	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body %q)", res.Code, res.Body.String())
	}
	if got := store.spendCount(); got != 0 {
		t.Fatalf("credit spends = %d, want none (calls %+v)", got, store.adjustCalls)
	}
	if len(store.submitCalls) != 1 || store.submitCalls[0].method != "assisted" {
		t.Fatalf("submit calls = %+v, want one 'assisted' claim", store.submitCalls)
	}
	if len(store.revertCalls) != 0 {
		t.Fatalf("revert calls = %+v, want none", store.revertCalls)
	}
	body := decodeBody(t, res)
	if body["applyUrl"] != testApplyURL {
		t.Fatalf("applyUrl = %v, want %q", body["applyUrl"], testApplyURL)
	}
	if body["creditsBalance"] != float64(50) {
		t.Fatalf("creditsBalance = %v, want unchanged 50", body["creditsBalance"])
	}
}

// 1: Re-submitting an already-'applied' app spends NO additional credit and
// returns 200 (the early-return idempotency guard).
func TestSubmitApplicationAppliedIsIdempotent(t *testing.T) {
	app := savedKitApp()
	app.Status = "applied"
	app.ApplyMethod = "assisted"
	store := &fakeStore{app: app, balance: 49}

	res := serveSubmit(t, store)

	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body %q)", res.Code, res.Body.String())
	}
	if len(store.adjustCalls) != 0 {
		t.Fatalf("credit adjustments = %+v, want none on re-submit", store.adjustCalls)
	}
	if len(store.submitCalls) != 0 {
		t.Fatalf("submit claims = %+v, want none on re-submit", store.submitCalls)
	}
	if body := decodeBody(t, res); body["creditsBalance"] != float64(49) {
		t.Fatalf("creditsBalance = %v, want 49 (unchanged)", body["creditsBalance"])
	}
}

// 1: Submitting an app the user advanced past 'applied' spends no credit and
// never resets the pipeline status back to 'applied'.
func TestSubmitApplicationAdvancedNotRewound(t *testing.T) {
	for _, status := range []string{"interviewing", "offer"} {
		t.Run(status, func(t *testing.T) {
			app := savedKitApp()
			app.Status = status
			store := &fakeStore{app: app, balance: 50}

			res := serveSubmit(t, store)

			if res.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200 (body %q)", res.Code, res.Body.String())
			}
			if len(store.adjustCalls) != 0 {
				t.Fatalf("credit adjustments = %+v, want none", store.adjustCalls)
			}
			if len(store.submitCalls) != 0 {
				t.Fatalf("submit claims = %+v, want none", store.submitCalls)
			}
			if store.app.Status != status {
				t.Fatalf("status = %q, want %q (must not rewind to applied)", store.app.Status, status)
			}
		})
	}
}

// 1: When the early check saw 'saved' but the atomic claim is then lost to a
// concurrent submit, no credit is spent — net zero charge — and it returns 200.
func TestSubmitApplicationLostClaimDoesNotCharge(t *testing.T) {
	store := &fakeStore{app: savedKitApp(), balance: 50, forceClaimLost: true}

	res := serveSubmit(t, store)

	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body %q)", res.Code, res.Body.String())
	}
	if len(store.submitCalls) != 1 {
		t.Fatalf("submit attempts = %+v, want exactly one (the lost claim)", store.submitCalls)
	}
	if len(store.adjustCalls) != 0 {
		t.Fatalf("credit adjustments = %+v, want none when the claim is lost", store.adjustCalls)
	}
	if len(store.revertCalls) != 0 {
		t.Fatalf("revert calls = %+v, want none (nothing was claimed)", store.revertCalls)
	}
	if store.balance != 50 {
		t.Fatalf("balance = %d, want 50 (unchanged)", store.balance)
	}
}

func TestSubmitApplicationWorksWithNoAvailableCredits(t *testing.T) {
	store := &fakeStore{app: savedKitApp(), balance: 0}

	res := serveSubmit(t, store)

	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body %q)", res.Code, res.Body.String())
	}
	if got := store.spendCount(); got != 0 {
		t.Fatalf("spend attempts = %d, want none", got)
	}
	if store.balance != 0 {
		t.Fatalf("balance = %d, want unchanged 0", store.balance)
	}
	if len(store.revertCalls) != 0 {
		t.Fatalf("revert calls = %+v, want none", store.revertCalls)
	}
	if store.app.Status != "applied" || store.app.ApplyMethod != "assisted" {
		t.Fatalf("application status=%q method=%q, want applied through assisted apply", store.app.Status, store.app.ApplyMethod)
	}
}

func TestSubmitApplicationBlocksIncompleteReadiness(t *testing.T) {
	store := &fakeStore{
		app:     savedKitApp(),
		vault:   &ApplicantProfile{FullName: "Ada", Email: "ada@example.com"},
		answers: []Answer{},
		balance: 50,
	}

	res := serveSubmit(t, store)

	if res.Code != http.StatusBadRequest || !strings.Contains(res.Body.String(), "incomplete") {
		t.Fatalf("status = %d body = %q, want incomplete-kit 400", res.Code, res.Body.String())
	}
	if len(store.submitCalls) != 0 || len(store.adjustCalls) != 0 {
		t.Fatalf("incomplete kit caused side effects: submits=%v credits=%v", store.submitCalls, store.adjustCalls)
	}
}

// enabledVault is an apply-inbox-enabled vault so the email path gets past its
// pre-checks.
func enabledVault() *ApplicantProfile {
	authorized := true
	return &ApplicantProfile{
		ProfileID:         testProfileID,
		FullName:          "Ada Lovelace",
		Email:             "ada@example.com",
		Phone:             "+15555550123",
		WorkAuthorized:    &authorized,
		ApplyInboxEnabled: true,
		ApplyInboxAddress: "ada@careers.linearbits.com",
	}
}

// fakeDeliverer implements mail's basic and explicit-sender transport
// contracts so the apply path can exercise successful alias delivery.
type fakeDeliverer struct {
	sendErr         error
	sendCalls       int
	idempotencyKeys []string
}

func (d *fakeDeliverer) Available() bool { return true }

func (d *fakeDeliverer) Send(context.Context, string, string, string) error {
	return d.sendErr
}

func (d *fakeDeliverer) SendFrom(_ context.Context, _, _, _, _, _, _, idempotencyKey, _ string, _ []mail.Attachment) (string, error) {
	d.sendCalls++
	d.idempotencyKeys = append(d.idempotencyKeys, idempotencyKey)
	return "provider-test", d.sendErr
}

func emailHandler(store Store, sender *fakeDeliverer) *Handler {
	svc := mail.NewService(sender, mail.Config{
		ApplyMailDomain:     "careers.linearbits.com",
		ResendWebhookSecret: "test-secret",
	})
	if fake, ok := store.(*fakeStore); ok && fake.answers == nil {
		fake.answers = []Answer{{ID: "answer-1", IsDefault: true}}
	}
	resumes := &stubResumeSource{
		ownerFile: func(string) (string, string, []byte, bool, error) {
			return "resume.pdf", "application/pdf", []byte("resume"), true, nil
		},
	}
	h := newTestHandler(store, nil, resumes, nil, nil, svc)
	h.applyInboxMXHealthy = func(context.Context, string) bool { return true }
	return h
}

// 2: An already-'applied' app (regardless of apply_method) short-circuits the
// email apply: no credit charged, no send — cross-method idempotency vs a prior
// assisted submit.
func TestApplyByEmailAlreadyAppliedNoChargeNoSend(t *testing.T) {
	app := savedKitApp()
	app.Status = "applied"
	app.ApplyMethod = "assisted" // applied earlier via the assisted flow
	store := &fakeStore{app: app, vault: enabledVault(), balance: 50, employerStored: "jobs@employer.com"}
	sender := &fakeDeliverer{}
	h := emailHandler(store, sender)

	got, balance, err := h.applyApplicationByEmail(context.Background(), proProfile(), testAppID)
	if err != nil {
		t.Fatalf("applyApplicationByEmail: %v", err)
	}
	if got == nil || got.Status != "applied" {
		t.Fatalf("returned app = %+v, want the existing 'applied' row", got)
	}
	if len(store.adjustCalls) != 0 {
		t.Fatalf("credit adjustments = %+v, want none", store.adjustCalls)
	}
	if len(store.submitCalls) != 0 {
		t.Fatalf("submit claims = %+v, want none", store.submitCalls)
	}
	if sender.sendCalls != 0 {
		t.Fatalf("sends = %d, want 0 (no re-send of an applied row)", sender.sendCalls)
	}
	if balance != 50 {
		t.Fatalf("balance = %d, want 50 (unchanged)", balance)
	}
}

// 2: Happy path — exactly one claim, one credit spend, and one send.
func TestApplyByEmailSuccessChargesOnceSendsOnce(t *testing.T) {
	store := &fakeStore{app: savedKitApp(), vault: enabledVault(), balance: 50, employerStored: "jobs@employer.com"}
	sender := &fakeDeliverer{}
	h := emailHandler(store, sender)

	got, balance, err := h.applyApplicationByEmail(context.Background(), proProfile(), testAppID)
	if err != nil {
		t.Fatalf("applyApplicationByEmail: %v", err)
	}
	if got == nil || got.Status != "applied" {
		t.Fatalf("returned app = %+v, want status 'applied'", got)
	}
	if got := store.spendCount(); got != 1 {
		t.Fatalf("credit spends = %d, want 1 (calls %+v)", got, store.adjustCalls)
	}
	if store.refundCount() != 0 {
		t.Fatalf("refunds = %d, want 0 on success", store.refundCount())
	}
	if store.adjustCalls[0].reason != "email_apply" {
		t.Fatalf("spend reason = %q, want email_apply", store.adjustCalls[0].reason)
	}
	if sender.sendCalls != 1 {
		t.Fatalf("sends = %d, want exactly 1", sender.sendCalls)
	}
	if len(store.revertCalls) != 0 {
		t.Fatalf("revert calls = %+v, want none on success", store.revertCalls)
	}
	if len(store.submitCalls) != 1 || store.submitCalls[0].method != "email" {
		t.Fatalf("submit calls = %+v, want one atomic email prepare", store.submitCalls)
	}
	if store.emailOp == nil || store.emailOp.State != "completed" || sender.idempotencyKeys[0] != "linear-job-email-apply-"+testAppID {
		t.Fatalf("operation=%+v idempotency=%v", store.emailOp, sender.idempotencyKeys)
	}
	if balance != 49 {
		t.Fatalf("balance = %d, want 49", balance)
	}
}

func TestApplyByEmailBlocksIncompleteReadiness(t *testing.T) {
	store := &fakeStore{
		app:            savedKitApp(),
		vault:          &ApplicantProfile{ProfileID: testProfileID, FullName: "Ada", Email: "ada@example.com", ApplyInboxEnabled: true, ApplyInboxAddress: "ada@careers.linearbits.com"},
		answers:        []Answer{},
		balance:        50,
		employerStored: "jobs@employer.com",
	}
	sender := &fakeDeliverer{}
	h := emailHandler(store, sender)

	_, _, err := h.applyApplicationByEmail(context.Background(), proProfile(), testAppID)
	if err == nil || !strings.Contains(err.Error(), "incomplete") {
		t.Fatalf("applyApplicationByEmail error = %v, want incomplete kit", err)
	}
	if sender.sendCalls != 0 || len(store.submitCalls) != 0 || len(store.adjustCalls) != 0 {
		t.Fatalf("incomplete kit caused side effects: sends=%d submits=%v credits=%v", sender.sendCalls, store.submitCalls, store.adjustCalls)
	}
}

func TestAIApplyEmailNeedsOnlyWhatTheEmailCarries(t *testing.T) {
	newStore := func(name string) *fakeStore {
		return &fakeStore{
			app:            savedKitApp(),
			vault:          &ApplicantProfile{ProfileID: testProfileID, FullName: name, ApplyInboxEnabled: true, ApplyInboxAddress: "ada@careers.linearbits.com"},
			answers:        []Answer{},
			balance:        50,
			employerStored: "jobs@employer.com",
		}
	}
	sender := &fakeDeliverer{}
	if _, _, err := emailHandler(newStore("Ada"), sender).applyApplicationByEmailWithOptions(
		context.Background(), proProfile(), testAppID, emailApplyOptions{Automatic: true}); err != nil {
		t.Fatalf("send with a name and a résumé: %v", err)
	}
	if sender.sendCalls != 1 {
		t.Fatalf("sends = %d, want 1", sender.sendCalls)
	}

	nameless := &fakeDeliverer{}
	_, _, err := emailHandler(newStore(" "), nameless).applyApplicationByEmailWithOptions(
		context.Background(), proProfile(), testAppID, emailApplyOptions{Automatic: true})
	var setup *emailApplySetupError
	if !errors.As(err, &setup) || !strings.Contains(setup.Error(), "full name") || nameless.sendCalls != 0 {
		t.Fatalf("error = %v sends = %d, want a named missing full name", err, nameless.sendCalls)
	}
}

type basicMailDeliverer struct{ calls int }

func (*basicMailDeliverer) Available() bool { return true }
func (d *basicMailDeliverer) Send(context.Context, string, string, string) error {
	d.calls++
	return nil
}

func TestApplyByEmailRejectsTransportThatCannotPreserveAlias(t *testing.T) {
	store := &fakeStore{app: savedKitApp(), vault: enabledVault(), balance: 50, employerStored: "jobs@employer.com"}
	sender := &basicMailDeliverer{}
	h := newTestHandler(store, nil, nil, nil, nil, mail.NewService(sender, mail.Config{From: "default@example.com"}))

	_, _, err := h.applyApplicationByEmail(context.Background(), proProfile(), testAppID)
	if err == nil || !strings.Contains(err.Error(), "provider health") {
		t.Fatalf("applyApplicationByEmail error = %v", err)
	}
	if sender.calls != 0 || len(store.submitCalls) != 0 || len(store.adjustCalls) != 0 {
		t.Fatalf("side effects: sends=%d submits=%v credits=%v", sender.calls, store.submitCalls, store.adjustCalls)
	}
}

func TestApplyByEmailSendFailureQueuesStableIdempotentRetry(t *testing.T) {
	store := &fakeStore{app: savedKitApp(), vault: enabledVault(), balance: 50, employerStored: "jobs@employer.com"}
	sender := &fakeDeliverer{sendErr: errSend}
	h := emailHandler(store, sender)

	_, _, err := h.applyApplicationByEmail(context.Background(), proProfile(), testAppID)
	if !errors.Is(err, errEmailApplyPending) {
		t.Fatalf("applyApplicationByEmail error = %v, want pending", err)
	}
	if sender.sendCalls != 1 {
		t.Fatalf("sends = %d, want 1 (the attempt that failed)", sender.sendCalls)
	}
	if store.spendCount() != 1 || store.refundCount() != 0 {
		t.Fatalf("credit calls = %+v, want one durable debit and no ambiguous refund", store.adjustCalls)
	}
	if store.balance != 49 || store.emailOp == nil || store.emailOp.State != "pending" {
		t.Fatalf("balance=%d operation=%+v, want debited pending delivery", store.balance, store.emailOp)
	}
	if len(store.revertCalls) != 0 || store.app.Status != "applied" {
		t.Fatalf("reverts=%+v status=%q, want durable applied claim", store.revertCalls, store.app.Status)
	}

	sender.sendErr = nil
	if _, _, err := h.applyApplicationByEmail(context.Background(), proProfile(), testAppID); err != nil {
		t.Fatalf("retry: %v", err)
	}
	if sender.sendCalls != 2 || len(sender.idempotencyKeys) != 2 || sender.idempotencyKeys[0] != sender.idempotencyKeys[1] {
		t.Fatalf("sends=%d keys=%v, want one stable provider idempotency key", sender.sendCalls, sender.idempotencyKeys)
	}
	if store.spendCount() != 1 || store.emailOp.State != "completed" {
		t.Fatalf("spends=%d operation=%+v", store.spendCount(), store.emailOp)
	}
}

func TestApplyByEmailPrepareFailureLeavesClaimAndCreditsUntouched(t *testing.T) {
	store := &fakeStore{
		app: savedKitApp(), vault: enabledVault(), balance: 5,
		employerStored: "jobs@employer.com", prepareErr: errFinalize,
	}
	sender := &fakeDeliverer{}
	h := emailHandler(store, sender)

	_, _, err := h.applyApplicationByEmail(context.Background(), proProfile(), testAppID)
	if !errors.Is(err, errFinalize) {
		t.Fatalf("error = %v, want prepare transaction failure", err)
	}
	if store.balance != 5 || store.app.Status != "saved" || store.emailOp != nil {
		t.Fatalf("balance=%d status=%q operation=%+v, want atomic rollback", store.balance, store.app.Status, store.emailOp)
	}
	if sender.sendCalls != 0 || store.spendCount() != 0 || len(store.submitCalls) != 0 {
		t.Fatalf("sends=%d spends=%d submits=%v", sender.sendCalls, store.spendCount(), store.submitCalls)
	}
}

func TestApplyByEmailOutOfCreditsLeavesNoClaimOrOperation(t *testing.T) {
	store := &fakeStore{app: savedKitApp(), vault: enabledVault(), balance: 0, employerStored: "jobs@employer.com"}
	sender := &fakeDeliverer{}
	h := emailHandler(store, sender)

	_, balance, err := h.applyApplicationByEmail(context.Background(), proProfile(), testAppID)

	if err == nil || err.Error() != noApplicationCreditsMessage {
		t.Fatalf("error = %v, want the application-credit availability error", err)
	}
	if balance != 0 || store.balance != 0 {
		t.Fatalf("balances = returned %d store %d, want 0", balance, store.balance)
	}
	if sender.sendCalls != 0 {
		t.Fatalf("sends = %d, want 0", sender.sendCalls)
	}
	if len(store.adjustCalls) != 0 || store.emailOp != nil {
		t.Fatalf("repository calls=%+v operation=%+v", store.adjustCalls, store.emailOp)
	}
	if len(store.revertCalls) != 0 || store.app.Status != "saved" {
		t.Fatalf("revert calls = %+v status = %q, want untouched saved application", store.revertCalls, store.app.Status)
	}
}

func TestApplyByEmailCrashAfterProviderAcceptanceFinalizesWithoutResend(t *testing.T) {
	store := &fakeStore{app: savedKitApp(), vault: enabledVault(), balance: 1, employerStored: "jobs@employer.com", completeErr: errFinalize}
	sender := &fakeDeliverer{}
	h := emailHandler(store, sender)

	_, _, err := h.applyApplicationByEmail(context.Background(), proProfile(), testAppID)
	if !errors.Is(err, errEmailApplyPending) || store.emailOp == nil || store.emailOp.State != "sent" {
		t.Fatalf("first error=%v operation=%+v, want durable sent state", err, store.emailOp)
	}
	store.completeErr = nil
	if _, _, err := h.applyApplicationByEmail(context.Background(), proProfile(), testAppID); err != nil {
		t.Fatalf("finalization retry: %v", err)
	}
	if sender.sendCalls != 1 || store.spendCount() != 1 || store.emailOp.State != "completed" {
		t.Fatalf("sends=%d spends=%d operation=%+v", sender.sendCalls, store.spendCount(), store.emailOp)
	}
	if store.appendCalls != 2 || store.notifyCalls != 1 {
		t.Fatalf("append=%d notifications=%d, want idempotent replay then one atomic notification", store.appendCalls, store.notifyCalls)
	}
}

func TestApplyByEmailCrashBeforeLocalMessageReconcilesWithoutResend(t *testing.T) {
	store := &fakeStore{
		app: savedKitApp(), vault: enabledVault(), balance: 1,
		employerStored: "jobs@employer.com", appendErr: errFinalize,
	}
	sender := &fakeDeliverer{}
	h := emailHandler(store, sender)

	_, _, err := h.applyApplicationByEmail(context.Background(), proProfile(), testAppID)
	if !errors.Is(err, errEmailApplyPending) || store.emailOp == nil || store.emailOp.State != "sent" {
		t.Fatalf("first error=%v operation=%+v, want durable sent state", err, store.emailOp)
	}
	store.appendErr = nil
	if _, _, err := h.applyApplicationByEmail(context.Background(), proProfile(), testAppID); err != nil {
		t.Fatalf("reconciliation retry: %v", err)
	}
	if sender.sendCalls != 1 || store.spendCount() != 1 || store.emailOp.State != "completed" {
		t.Fatalf("sends=%d spends=%d operation=%+v", sender.sendCalls, store.spendCount(), store.emailOp)
	}
}

func TestApplyByEmailProviderAcceptedBeforeMarkRetriesSameKeyOnceCharged(t *testing.T) {
	store := &fakeStore{app: savedKitApp(), vault: enabledVault(), balance: 1, employerStored: "jobs@employer.com", markSentErr: errFinalize}
	sender := &fakeDeliverer{}
	h := emailHandler(store, sender)

	_, _, err := h.applyApplicationByEmail(context.Background(), proProfile(), testAppID)
	if !errors.Is(err, errEmailApplyPending) || store.emailOp == nil || store.emailOp.State != "pending" {
		t.Fatalf("first error=%v operation=%+v", err, store.emailOp)
	}
	store.markSentErr = nil
	if _, _, err := h.applyApplicationByEmail(context.Background(), proProfile(), testAppID); err != nil {
		t.Fatalf("retry: %v", err)
	}
	if sender.sendCalls != 2 || sender.idempotencyKeys[0] != sender.idempotencyKeys[1] || store.spendCount() != 1 {
		t.Fatalf("sends=%d keys=%v spends=%d", sender.sendCalls, sender.idempotencyKeys, store.spendCount())
	}
}

func TestEmailApplyWorkerRecoversPendingOperation(t *testing.T) {
	store := &fakeStore{app: savedKitApp(), vault: enabledVault(), balance: 1, employerStored: "jobs@employer.com"}
	sender := &fakeDeliverer{}
	h := emailHandler(store, sender)
	prepared, err := store.PrepareEmailApply(context.Background(), EmailApplyPrepare{
		ApplicationID: testAppID, ProfileID: testProfileID, JobID: testJobID,
		FromAddress: "ada@careers.linearbits.com", ToAddress: "jobs@employer.com",
		Subject: "Application", BodyText: "Hello", JobTitle: "Staff Engineer", JobCompany: "Employer Inc",
	})
	if err != nil || prepared.Operation == nil {
		t.Fatalf("prepare: result=%+v error=%v", prepared, err)
	}
	store.emailOp.State = "pending"
	store.emailOp.LeaseToken = ""

	h.runEmailApplyPass(context.Background(), time.Now)

	if store.emailOp.State != "completed" || sender.sendCalls != 1 || store.spendCount() != 1 {
		t.Fatalf("operation=%+v sends=%d spends=%d", store.emailOp, sender.sendCalls, store.spendCount())
	}
	if len(sender.idempotencyKeys) != 1 || sender.idempotencyKeys[0] != "linear-job-email-apply-"+testAppID {
		t.Fatalf("idempotency keys=%v", sender.idempotencyKeys)
	}
}

func TestEmailApplyWorkerNeverSendsNeedsReviewOperation(t *testing.T) {
	store := &fakeStore{emailOp: &EmailApplyOperation{
		ID: "operation-1", ApplicationID: testAppID, ProfileID: testProfileID,
		State: "needs_review", IdempotencyKey: "linear-job-email-apply-" + testAppID,
	}}
	sender := &fakeDeliverer{}
	h := emailHandler(store, sender)

	h.runEmailApplyPass(context.Background(), time.Now)

	if sender.sendCalls != 0 || store.markSentCalls != 0 || store.completeCalls != 0 {
		t.Fatalf("sends=%d marked=%d completed=%d", sender.sendCalls, store.markSentCalls, store.completeCalls)
	}
}

// errSend is a fixed error used to drive the send-failure branch.
var errSend = &sendError{}
var errFinalize = errors.New("database unavailable after provider acceptance")

type sendError struct{}

func (*sendError) Error() string { return "smtp down" }

func TestSubmitApplicationRejectsOldJobWithoutCharging(t *testing.T) {
	old := time.Now().Add(-31 * 24 * time.Hour)
	store := &fakeStore{app: savedKitApp(), balance: 50,
		job: &JobDetail{JobSummary: JobSummary{ID: testJobID, Status: "active", PostedAt: &old, FirstSeenAt: time.Now()}}}
	res := serveSubmit(t, store)
	if res.Code != http.StatusConflict || !strings.Contains(res.Body.String(), "Old posting") {
		t.Fatalf("status=%d body=%s", res.Code, res.Body.String())
	}
	if store.spendCount() != 0 || len(store.submitCalls) != 0 {
		t.Fatal("blocked application changed state or spent credits")
	}
}

func TestEmailApplyRejectsOldPostingWithConflictAndNoCharge(t *testing.T) {
	old := time.Now().Add(-31 * 24 * time.Hour)
	store := &fakeStore{app: savedKitApp(), vault: enabledVault(), balance: 50, employerStored: "jobs@employer.com",
		job: &JobDetail{JobSummary: JobSummary{ID: testJobID, Status: "active", PostedAt: &old}}}
	sender := &fakeDeliverer{}
	h := emailHandler(store, sender)
	h.auth = fakeAuth{p: &profile.Profile{ID: testProfileID, Email: "ada@example.test"}}
	req := httptest.NewRequest("POST", "/api/jobs/applications/"+testAppID+"/apply-by-email", nil)
	req.SetPathValue("id", testAppID)
	res := httptest.NewRecorder()
	h.handleApplyByEmail(res, req)
	if res.Code != http.StatusConflict || !strings.Contains(res.Body.String(), "Old posting") {
		t.Fatalf("status=%d body=%s", res.Code, res.Body.String())
	}
	if sender.sendCalls != 0 || store.spendCount() != 0 || len(store.submitCalls) != 0 {
		t.Fatal("blocked email caused a send or charge")
	}
}
