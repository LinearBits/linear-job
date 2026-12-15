package jobhub

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// An operator impersonating a member never reads or changes the member's
// correspondence, nor answers a hiring-team invitation for them; every other
// route keeps working for support.
func TestImpersonationCannotReachMemberOnlyRoutes(t *testing.T) {
	const reached = 299
	stub := func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(reached) }
	routes := []struct {
		pattern, method, path string
		private               bool
	}{
		{"GET /api/jobs/mail/threads", http.MethodGet, "/api/jobs/mail/threads", true},
		{"GET /api/jobs/mail/export", http.MethodGet, "/api/jobs/mail/export", true},
		{"POST /api/jobs/mail/threads/{id}/reply", http.MethodPost, "/api/jobs/mail/threads/t1/reply", true},
		{"GET /api/jobs/inbox", http.MethodGet, "/api/jobs/inbox", true},
		{"POST /api/jobs/inbox/{id}/read", http.MethodPost, "/api/jobs/inbox/n1/read", true},
		{"GET /api/jobs/first-party/messages", http.MethodGet, "/api/jobs/first-party/messages", true},
		{"GET /api/jobs/first-party/messages/{threadId}", http.MethodGet, "/api/jobs/first-party/messages/th1", true},
		{"POST /api/jobs/first-party/messages/{threadId}/read", http.MethodPost, "/api/jobs/first-party/messages/th1/read", true},
		{"GET /api/jobs/notifications/stream", http.MethodGet, "/api/jobs/notifications/stream", true},
		{"GET /api/employer/notifications/stream", http.MethodGet, "/api/employer/notifications/stream", true},
		{"GET /api/employer/organizations/{orgId}/messages", http.MethodGet, "/api/employer/organizations/o1/messages", true},
		{"GET /api/employer/organizations/{orgId}/messages/{threadId}", http.MethodGet, "/api/employer/organizations/o1/messages/th1", true},
		{"POST /api/employer/organizations/{orgId}/messages/{threadId}/reply", http.MethodPost, "/api/employer/organizations/o1/messages/th1/reply", true},
		{"GET /api/employer/organizations/{orgId}/applicants/{submissionId}/resume", http.MethodGet, "/api/employer/organizations/o1/applicants/s1/resume", true},
		{"POST /api/jobs/applications/{applicationId}/messages/reply", http.MethodPost, "/api/jobs/applications/a1/messages/reply", true},
		{"POST /api/employer/invitations/{memberId}/accept", http.MethodPost, "/api/employer/invitations/m1/accept", true},
		{"POST /api/employer/invitations/{memberId}/decline", http.MethodPost, "/api/employer/invitations/m1/decline", true},
		{"GET /api/employer/invitations", http.MethodGet, "/api/employer/invitations", false},
		{"GET /api/jobs/applications", http.MethodGet, "/api/jobs/applications", false},
		{"GET /api/jobs/mailbox-ish", http.MethodGet, "/api/jobs/mailbox-ish", false},
		{"GET /api/jobs/apply-inbox/health", http.MethodGet, "/api/jobs/apply-inbox/health", false},
	}
	gate := jobcontract.StaticGate{jobcontract.FlagJobs: true, jobcontract.FlagJobsCustomers: true}
	for _, impersonating := range []bool{false, true} {
		hub := New(Deps{Auth: fakeAuth{p: learner, impersonating: impersonating}}, Config{})
		hub.SetFeatureGate(gate)
		mux := http.NewServeMux()
		router := memberRouter{mux: mux, hub: hub}
		for _, route := range routes {
			router.HandleFunc(route.pattern, stub)
		}
		for _, route := range routes {
			res := httptest.NewRecorder()
			mux.ServeHTTP(res, httptest.NewRequest(route.method, route.path, nil))
			want := reached
			if impersonating && route.private {
				want = http.StatusForbidden
			}
			if res.Code != want {
				t.Errorf("impersonating=%v %s %s = %d, want %d", impersonating, route.method, route.path, res.Code, want)
			}
		}
	}
}
