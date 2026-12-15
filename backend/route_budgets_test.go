package jobhub

import (
	"net/http"
	"testing"
	"time"
)

func TestRouteBudgetsCoverTheJobsSurface(t *testing.T) {
	budgets := (*Hub)(nil).RouteBudgets()
	for _, path := range []string{
		"/api/jobs/jobs",
		"/api/jobs/42",
		"/api/jobs/cover-letters/generate",
		"/api/resumes",
		"/api/resumes/abc/rewrite-bullet",
		"/api/employer/organizations",
		"/api/extension/v1/bootstrap",
		"/api/mail/inbound/webhook",
	} {
		b, ok := budgets.Lookup(http.MethodPost, path)
		if !ok || b.Timeout != routeTimeout || b.Stream {
			t.Errorf("POST %s budget = %+v, %v; want the %s route budget", path, b, ok, routeTimeout)
		}
	}
	for _, path := range []string{"/api/resume/parse", "/api/resumesx", "/api/admin/jobs/stats", "/api/jobsx"} {
		if b, ok := budgets.Lookup(http.MethodPost, path); ok {
			t.Errorf("%s is not a Jobs route, got %+v", path, b)
		}
	}
	for _, path := range []string{"/api/jobs/notifications/stream", "/api/employer/notifications/stream"} {
		if b, ok := budgets.Lookup(http.MethodGet, path); !ok || !b.Stream || b.Timeout != streamTimeout {
			t.Errorf("GET %s budget = %+v, want a stream", path, b)
		}
		if b, _ := budgets.Lookup(http.MethodPost, path); b.Stream {
			t.Errorf("POST %s is not a stream", path)
		}
	}
	if streamTimeout <= routeTimeout || streamTimeout >= 79*time.Second {
		t.Fatalf("streamTimeout=%s must exceed routeTimeout=%s and stay inside the host's shutdown drain", streamTimeout, routeTimeout)
	}
}
