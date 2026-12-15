package jobs

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Connected assistants and Telegram belong to the member's own session: an
// operator impersonating them cannot revoke, retune or unlink them.
func TestImpersonationCannotChangeMemberConnections(t *testing.T) {
	h := newTestHandler(nil, impersonatingWorkSearchAuth{allowAuth{id: "11111111-1111-4111-8111-111111111111"}}, nil, nil, nil, nil)
	for _, tc := range []struct {
		name   string
		handle http.HandlerFunc
		method string
		body   string
	}{
		{"revoke connected app", h.handleRevokeConnectedApp, http.MethodDelete, ""},
		{"patch telegram", h.handlePatchTelegram, http.MethodPatch, `{"dailySummary":false}`},
		{"delete telegram", h.handleDeleteTelegram, http.MethodDelete, ""},
	} {
		rec := httptest.NewRecorder()
		tc.handle(rec, httptest.NewRequest(tc.method, "/x", strings.NewReader(tc.body)))
		if rec.Code != http.StatusForbidden {
			t.Errorf("%s while impersonating = %d, want 403", tc.name, rec.Code)
		}
	}
}
