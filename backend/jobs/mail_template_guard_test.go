package jobs

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type failingFindCaptureStore struct {
	*extensionTestStore
	findErr error
}

func (s failingFindCaptureStore) FindExtensionCapture(context.Context, string, ExtensionCaptureLookup) (*ExtensionCaptureRecord, error) {
	return nil, s.findErr
}

func TestPrepareExtensionCapturePropagatesFindError(t *testing.T) {
	want := errors.New("db unavailable")
	store := failingFindCaptureStore{extensionTestStore: &extensionTestStore{}, findErr: want}
	h := newTestHandler(nil, fakeAuth{p: proProfile()}, nil, nil, nil, nil)

	_, _, err := h.prepareExtensionCapture(
		t.Context(),
		store,
		proProfile().ID,
		ExtensionCaptureLookup{CanonicalURL: "https://example.com/job/1"},
		"",
		extensionUpsertRequest{Status: "saved"},
	)
	if !errors.Is(err, want) {
		t.Fatalf("prepareExtensionCapture err = %v, want %v", err, want)
	}
}

type templateMailStore struct {
	Store
	mailThreadStore
}

func TestMailSendEndpointsRejectUnresolvedTemplateFields(t *testing.T) {
	caller := proProfile()
	caller.Email = "candidate@example.com"
	h := newTestHandler(templateMailStore{}, fakeAuth{p: caller}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	cases := []struct {
		name   string
		method string
		path   string
		body   string
	}{
		{
			name:   "reply body with double brackets",
			method: http.MethodPost,
			path:   "/api/jobs/mail/threads/" + testJobID + "/reply",
			body:   `{"body":"Hi [[Hiring Manager]], thanks for the call."}`,
		},
		{
			name:   "reply body with single bracket slot",
			method: http.MethodPost,
			path:   "/api/jobs/mail/threads/" + testJobID + "/reply",
			body:   `{"body":"Excited to join [Company Name]."}`,
		},
		{
			name:   "compose subject with placeholder",
			method: http.MethodPost,
			path:   "/api/jobs/mail/send",
			body:   `{"to":"recruiter@acme.com","subject":"Role at [Company Name]","body":"Hello there."}`,
		},
		{
			name:   "compose body with braces",
			method: http.MethodPost,
			path:   "/api/jobs/mail/send",
			body:   `{"to":"recruiter@acme.com","subject":"Application","body":"Hello {{name}}."}`,
		},
		{
			name:   "forward note with placeholder",
			method: http.MethodPost,
			path:   "/api/jobs/mail/messages/42/forward",
			body:   `{"note":"Check with [[Recruiter]] first."}`,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(tc.method, tc.path, bytes.NewBufferString(tc.body))
			req.Header.Set("Content-Type", "application/json")
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, req)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want 400 (body=%s)", rec.Code, rec.Body.String())
			}
			if !strings.Contains(rec.Body.String(), "before sending.") {
				t.Fatalf("expected unresolved-template error, got %s", rec.Body.String())
			}
		})
	}
}
