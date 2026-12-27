package employer

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

func TestCandidateReplyRejectsUnresolvedTemplateFields(t *testing.T) {
	const appID = "33333333-3333-4333-8333-333333333333"
	caller := &profile.Profile{ID: "p-1", Email: "a@example.com"}
	h := NewHandler(&Repository{}, candidateReplyAuth{profile: caller}, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	cases := []struct {
		name string
		body string
	}{
		{"single bracket slot", `{"body":"Looking forward to speaking with [Company Name].","idempotencyKey":"k-1"}`},
		{"double bracket slot", `{"body":"Hi [[Hiring Manager]], thanks!","idempotencyKey":"k-2"}`},
		{"double brace slot", `{"body":"Hi {{name}}, following up.","idempotencyKey":"k-3"}`},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(
				http.MethodPost,
				"/api/jobs/applications/"+appID+"/messages/reply",
				bytes.NewBufferString(tc.body),
			)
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
