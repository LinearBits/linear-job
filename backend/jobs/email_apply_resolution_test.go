package jobs

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

const testEmailApplyOperationID = "66666666-6666-6666-6666-666666666666"

type emailReviewStore struct {
	Store
	profileID string
	beforeAt  *time.Time
	beforeID  string
	limit     int
	reviews   []EmailApplyReview
}

func (s *emailReviewStore) ListEmailApplyReviews(_ context.Context, profileID string, beforeAt *time.Time, beforeID string, limit int) ([]EmailApplyReview, error) {
	s.profileID = profileID
	s.beforeAt = beforeAt
	s.beforeID = beforeID
	s.limit = limit
	return s.reviews, nil
}

func TestEmailApplyReviewsListUsesSignedInProfile(t *testing.T) {
	store := &emailReviewStore{reviews: []EmailApplyReview{{
		ID: testEmailApplyOperationID, ApplicationID: testAppID,
		JobTitle: "Platform Engineer", JobCompany: "Acme", Kind: "content",
	}}}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/email-apply-operations/review", nil))
	if res.Code != http.StatusOK || store.profileID != testProfileID || store.limit != emailApplyReviewPageLimit+1 {
		t.Fatalf("status=%d profile=%q body=%s", res.Code, store.profileID, res.Body.String())
	}
	if res.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("cache control=%q", res.Header().Get("Cache-Control"))
	}
	body := decodeBody(t, res)
	reviews, ok := body["reviews"].([]any)
	if !ok || len(reviews) != 1 || reviews[0].(map[string]any)["kind"] != "content" || body["hasMore"] != false {
		t.Fatalf("reviews=%v", body["reviews"])
	}
}

func TestEmailApplyReviewsListPagesAndValidatesCursor(t *testing.T) {
	store := &emailReviewStore{reviews: make([]EmailApplyReview, emailApplyReviewPageLimit+1)}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/email-apply-operations/review", nil))
	if res.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", res.Code, res.Body.String())
	}
	body := decodeBody(t, res)
	reviews, ok := body["reviews"].([]any)
	if !ok || len(reviews) != emailApplyReviewPageLimit || body["hasMore"] != true {
		t.Fatalf("page=%v", body)
	}
	res = httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet,
		"/api/jobs/email-apply-operations/review?beforeAt=2026-11-11T12:00:00Z&beforeId="+testEmailApplyOperationID, nil))
	if res.Code != http.StatusOK || store.beforeAt == nil || store.beforeID != testEmailApplyOperationID {
		t.Fatalf("cursor status=%d beforeAt=%v beforeID=%q", res.Code, store.beforeAt, store.beforeID)
	}
	res = httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet,
		"/api/jobs/email-apply-operations/review?beforeAt=2026-11-11T12:00:00Z", nil))
	if res.Code != http.StatusBadRequest {
		t.Fatalf("incomplete cursor status=%d", res.Code)
	}
}

func TestEmailApplyReviewsListRefreshesBoundedLoadedWindow(t *testing.T) {
	store := &emailReviewStore{reviews: make([]EmailApplyReview, 121)}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet,
		"/api/jobs/email-apply-operations/review?limit=120", nil))
	if res.Code != http.StatusOK || store.limit != 121 {
		t.Fatalf("status=%d limit=%d body=%s", res.Code, store.limit, res.Body.String())
	}
	body := decodeBody(t, res)
	reviews, ok := body["reviews"].([]any)
	if !ok || len(reviews) != 120 || body["hasMore"] != true {
		t.Fatalf("page=%v", body)
	}
	for _, limit := range []string{"0", "201", "-1", "bad"} {
		res = httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet,
			"/api/jobs/email-apply-operations/review?limit="+limit, nil))
		if res.Code != http.StatusBadRequest {
			t.Fatalf("limit=%q status=%d body=%s", limit, res.Code, res.Body.String())
		}
	}
}

func serveEmailApplyResolution(t *testing.T, store *fakeStore, p *profile.Profile, body string) *httptest.ResponseRecorder {
	t.Helper()
	h := newTestHandler(store, fakeAuth{p: p}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	req := httptest.NewRequest(
		http.MethodPost,
		"/api/jobs/email-apply-operations/"+testEmailApplyOperationID+"/resolve",
		strings.NewReader(body),
	)
	req.Header.Set("Content-Type", "application/json")
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, req)
	return res
}

func TestResolveEmailApplyPassesOwnerDecision(t *testing.T) {
	store := &fakeStore{resolveResult: EmailApplyResolutionResult{
		OperationID: testEmailApplyOperationID, ApplicationID: testAppID,
		Resolution: EmailApplyConfirmedNotSent, ApplicationState: "saved", Balance: 5,
	}}
	res := serveEmailApplyResolution(t, store, proProfile(), `{
		"resolution":"confirmed_not_sent",
		"note":"Employer confirmed no application arrived"
	}`)
	if res.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", res.Code, res.Body.String())
	}
	if len(store.resolveCalls) != 1 {
		t.Fatalf("resolve calls=%d", len(store.resolveCalls))
	}
	call := store.resolveCalls[0]
	if call.OperationID != testEmailApplyOperationID || call.ActorID != testProfileID || call.ActorIsAdmin ||
		call.Resolution != EmailApplyConfirmedNotSent || call.Note == "" {
		t.Fatalf("resolution input=%+v", call)
	}
}

func TestResolveEmailApplyPassesFullAdminAuthority(t *testing.T) {
	admin := &profile.Profile{ID: "77777777-7777-7777-7777-777777777777", AdminRole: profile.RoleAdmin, AdminModules: map[string]string{profile.ModuleConfig: profile.GrantManage}}
	store := &fakeStore{resolveResult: EmailApplyResolutionResult{
		OperationID: testEmailApplyOperationID, ApplicationID: testAppID,
		Resolution: EmailApplyConfirmedSent, ProviderID: "provider-123", ApplicationState: "applied",
	}}
	res := serveEmailApplyResolution(t, store, admin, `{
		"resolution":"confirmed_sent",
		"providerId":"provider-123",
		"note":"Provider support confirmed delivery"
	}`)
	if res.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", res.Code, res.Body.String())
	}
	if len(store.resolveCalls) != 1 || !store.resolveCalls[0].ActorIsAdmin {
		t.Fatalf("resolution calls=%+v", store.resolveCalls)
	}
}

func TestResolveEmailApplyRejectsGuestBeforeRepository(t *testing.T) {
	for name, p := range map[string]*profile.Profile{
		"missing": nil,
		"guest":   {ID: testProfileID, IsAnonymous: true},
	} {
		t.Run(name, func(t *testing.T) {
			store := &fakeStore{}
			res := serveEmailApplyResolution(t, store, p, `{
				"resolution":"confirmed_not_sent",
				"note":"confirmed"
			}`)
			if res.Code != http.StatusUnauthorized {
				t.Fatalf("status=%d body=%s", res.Code, res.Body.String())
			}
			if len(store.resolveCalls) != 0 {
				t.Fatalf("resolution calls=%+v", store.resolveCalls)
			}
		})
	}
}

func TestResolveEmailApplyMapsRepositorySafetyErrors(t *testing.T) {
	for name, repoErr := range map[string]error{
		"not_found": ErrEmailApplyResolutionNotFound,
		"forbidden": ErrEmailApplyResolutionForbidden,
		"conflict":  errors.Join(ErrEmailApplyResolutionConflict, errors.New("already resolved")),
	} {
		t.Run(name, func(t *testing.T) {
			store := &fakeStore{resolveErr: repoErr}
			res := serveEmailApplyResolution(t, store, proProfile(), `{
				"resolution":"confirmed_not_sent",
				"note":"confirmed"
			}`)
			want := map[string]int{"not_found": http.StatusNotFound, "forbidden": http.StatusForbidden, "conflict": http.StatusConflict}[name]
			if res.Code != want {
				t.Fatalf("status=%d want=%d body=%s", res.Code, want, res.Body.String())
			}
		})
	}
}

func TestApplyByEmailNeedsReviewResponseIncludesOperationID(t *testing.T) {
	app := savedKitApp()
	app.Status = "applied"
	app.ApplyMethod = "email"
	store := &fakeStore{
		app: app, vault: enabledVault(), balance: 4,
		emailOp: &EmailApplyOperation{
			ID: testEmailApplyOperationID, ApplicationID: testAppID, ProfileID: testProfileID,
			State: "needs_review", IdempotencyKey: "linear-job-email-apply-" + testAppID,
		},
	}
	h := emailHandler(store, &fakeDeliverer{})
	h.auth = fakeAuth{p: proProfile()}
	mux := http.NewServeMux()
	h.Register(mux)
	req := httptest.NewRequest(http.MethodPost, "/api/jobs/applications/"+testAppID+"/apply-by-email", nil)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, req)
	if res.Code != http.StatusConflict {
		t.Fatalf("status=%d body=%s", res.Code, res.Body.String())
	}
	body := decodeBody(t, res)
	if body["status"] != "needs_review" || body["operationId"] != testEmailApplyOperationID {
		t.Fatalf("body=%v", body)
	}
}
