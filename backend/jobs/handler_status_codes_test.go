package jobs

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// An inbox lookup that finds no apply mail domain is an unavailable
// dependency on every route, as provisioning answers; anything else stays a
// 500.
func TestWriteApplyInboxErrMapsUnavailableTo503(t *testing.T) {
	rec := httptest.NewRecorder()
	writeApplyInboxErr(rec, httptest.NewRequest(http.MethodGet, "/", nil), errApplyInboxUnavailable, "query failed")
	if rec.Code != http.StatusServiceUnavailable || !strings.Contains(rec.Body.String(), errApplyInboxUnavailable.Error()) {
		t.Fatalf("unavailable inbox = %d %s", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	writeApplyInboxErr(rec, httptest.NewRequest(http.MethodGet, "/", nil), errors.New("connection reset"), "query failed")
	if rec.Code != http.StatusInternalServerError || !strings.Contains(rec.Body.String(), "query failed") {
		t.Fatalf("database failure = %d %s", rec.Code, rec.Body.String())
	}
}

// applicationLookupFails is a store whose application read errors.
type applicationLookupFails struct{ *commercialTestStore }

func (applicationLookupFails) GetApplication(context.Context, string, string) (*Application, error) {
	return nil, errors.New("database unavailable")
}

// A failed application read is a 500, not "application not found".
func TestApplicationLookupFailureIsNotA404(t *testing.T) {
	const appID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2"
	const threadID = "dddddddd-dddd-4ddd-8ddd-ddddddddddd1"
	const contactID = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1"
	base := &commercialTestStore{
		fakeFeatureStore: &fakeFeatureStore{},
		emailThread:      &EmailThread{ID: threadID, ApplicationID: appID, Subject: "Offer"},
		contacts:         []Contact{{ID: contactID, FullName: "Dana Lee"}},
	}
	mux := http.NewServeMux()
	newTestHandler(applicationLookupFails{base}, fakeAuth{p: proProfile()}, nil, nil, nil, nil).Register(mux)

	for _, tc := range []struct{ path, body string }{
		{"/api/jobs/mail/threads/" + threadID + "/apply-action", `{"action":"log_offer"}`},
		{"/api/jobs/contacts/" + contactID + "/quick-outreach", `{"summary":"Intro call","applicationId":"` + appID + `"}`},
	} {
		if rec := doJSONReq(t, mux, http.MethodPost, tc.path, tc.body); rec.Code != http.StatusInternalServerError {
			t.Fatalf("%s = %d %s, want 500", tc.path, rec.Code, rec.Body.String())
		}
	}

	// A missing application is still a 404.
	notFound := http.NewServeMux()
	newTestHandler(base, fakeAuth{p: proProfile()}, nil, nil, nil, nil).Register(notFound)
	if rec := doJSONReq(t, notFound, http.MethodPost, "/api/jobs/mail/threads/"+threadID+"/apply-action", `{"action":"log_offer"}`); rec.Code != http.StatusNotFound {
		t.Fatalf("missing application = %d %s, want 404", rec.Code, rec.Body.String())
	}
}

// The extension clipper checks the application before saving anything, so a
// stale or foreign application id leaves no orphan contact behind.
func TestExtensionCreateContactChecksTheApplicationFirst(t *testing.T) {
	const token = "ljx_contact-missing-app"
	store := &extensionCompanionTestStore{extensionTestStore: extensionTestStore{
		authTokenHash: extensionTokenHash(token),
	}}
	mux := extensionTestMux(store)
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/contacts",
		strings.NewReader(`{"fullName":"Jordan Lee","applicationId":"11111111-1111-4111-8111-111111111111","touchSummary":"Clipped"}`))
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound || len(store.contacts) != 0 || len(store.touches) != 0 {
		t.Fatalf("status = %d contacts=%d touches=%d; body=%s", rec.Code, len(store.contacts), len(store.touches), rec.Body.String())
	}
}
