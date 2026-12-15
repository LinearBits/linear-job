package jobhub

import (
	"context"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5/pgxpool"
)

type fakeAuth struct {
	p             *jobcontract.Profile
	impersonating bool
}

func (f fakeAuth) ProfileFromRequest(context.Context, *http.Request) (*jobcontract.Profile, int, string) {
	if f.p == nil {
		return nil, http.StatusUnauthorized, "missing session"
	}
	return f.p, 0, ""
}

func (f fakeAuth) IsImpersonating(context.Context) bool { return f.impersonating }

var (
	owner   = &jobcontract.Profile{ID: "00000000-0000-4000-8000-000000000001", AdminRole: jobcontract.RoleOwner}
	admin   = &jobcontract.Profile{ID: "00000000-0000-4000-8000-000000000002", AdminRole: jobcontract.RoleAdmin}
	support = &jobcontract.Profile{ID: "00000000-0000-4000-8000-000000000003", AdminRole: jobcontract.RoleSupport}
	learner = &jobcontract.Profile{ID: "00000000-0000-4000-8000-000000000004", PlanID: "pro", SubscriptionStatus: "active"}
	guest   = &jobcontract.Profile{ID: "00000000-0000-4000-8000-000000000005", IsAnonymous: true}
)

func newTestHub(t *testing.T, auth Authenticator, flags jobcontract.StaticGate) *http.ServeMux {
	t.Helper()
	hub := New(Deps{Auth: auth}, Config{})
	hub.SetFeatureGate(flags)
	mux := http.NewServeMux()
	hub.Register(mux)
	return mux
}

// Geo search answers 400 to a request with no name without leaving the
// process, so reaching it proves the guard let the request through.
func serveGeoSearch(mux *http.ServeMux) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, "/api/jobs/geo/search", nil)
	req.RemoteAddr = "127.0.0.1:4100"
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, req)
	return res
}

const handlerReached = http.StatusBadRequest

func TestJobsFlagOffClosesEveryRouteForEveryone(t *testing.T) {
	mux := newTestHub(t, fakeAuth{p: owner}, jobcontract.StaticGate{jobcontract.FlagJobs: false, jobcontract.FlagJobsCustomers: true})

	res := serveGeoSearch(mux)
	if res.Code != http.StatusServiceUnavailable || res.Header().Get("Retry-After") == "" {
		t.Fatalf("member route: status=%d retry-after=%q, want 503 with Retry-After", res.Code, res.Header().Get("Retry-After"))
	}
	if !strings.Contains(res.Body.String(), "feature temporarily unavailable") {
		t.Fatalf("body = %s", res.Body.String())
	}

	webhook := httptest.NewRecorder()
	mux.ServeHTTP(webhook, httptest.NewRequest(http.MethodPost, "/api/mail/inbound/webhook", strings.NewReader("{}")))
	if webhook.Code != http.StatusServiceUnavailable {
		t.Fatalf("webhook status = %d, want 503", webhook.Code)
	}
}

func TestAdminPreviewAdmitsOnlyOwnerAndAdmins(t *testing.T) {
	preview := jobcontract.StaticGate{jobcontract.FlagJobs: true, jobcontract.FlagJobsCustomers: false}
	cases := []struct {
		name string
		auth fakeAuth
		want int
	}{
		{"owner", fakeAuth{p: owner}, handlerReached},
		{"admin", fakeAuth{p: admin}, handlerReached},
		{"signed out", fakeAuth{}, http.StatusForbidden},
		{"guest", fakeAuth{p: guest}, http.StatusForbidden},
		{"paying learner", fakeAuth{p: learner}, http.StatusForbidden},
		{"support role", fakeAuth{p: support}, http.StatusForbidden},
		{"admin impersonating", fakeAuth{p: admin, impersonating: true}, http.StatusForbidden},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			res := serveGeoSearch(newTestHub(t, tc.auth, preview))
			if res.Code != tc.want {
				t.Fatalf("status = %d, want %d (body %s)", res.Code, tc.want, res.Body.String())
			}
			if tc.want == http.StatusForbidden && !strings.Contains(res.Body.String(), adminPreviewMessage) {
				t.Fatalf("body = %s, want %q", res.Body.String(), adminPreviewMessage)
			}
		})
	}
}

func TestCustomerAccessRestoresPublicReads(t *testing.T) {
	open := jobcontract.StaticGate{jobcontract.FlagJobs: true, jobcontract.FlagJobsCustomers: true}
	for _, auth := range []fakeAuth{{}, {p: guest}, {p: learner}} {
		if res := serveGeoSearch(newTestHub(t, auth, open)); res.Code != handlerReached {
			t.Fatalf("status = %d, want the public read to reach its handler", res.Code)
		}
	}
}

// A hub that never received a gate follows the catalog defaults: Jobs is open
// to members (`jobs_customers` ships on), and every module with it.
func TestUnwiredHubFollowsTheCatalogDefaults(t *testing.T) {
	hub := New(Deps{Auth: fakeAuth{p: learner}}, Config{})
	mux := http.NewServeMux()
	hub.Register(mux)
	if res := serveGeoSearch(mux); res.Code != handlerReached {
		t.Fatalf("status = %d, want the member to reach the handler", res.Code)
	}
}

func TestTransactionalWorkersAlwaysRunAndIngestOnlyWhenEnabled(t *testing.T) {
	if workers := New(Deps{}, Config{}).Workers(); len(workers) != 0 {
		t.Fatalf("workers = %d without a database, want none", len(workers))
	}
	names := func(cfg Config) []string {
		var out []string
		for _, worker := range New(Deps{Pool: new(pgxpool.Pool)}, cfg).Workers() {
			out = append(out, worker.Name)
		}
		return out
	}
	transactional := []string{
		"jobs-it-sweep", "jobs-normalize", "jobs-admin-tasks", "jobs-pipeline-lifecycle", "jobs-salary-snapshots", "jobs-alerts", "jobs-email-apply", "jobs-ai-apply-sweep", "jobs-apply-identity", "jobs-interview-reminders",
		"jobs-mail-forward", "jobs-telegram", "jobs-resume-recovery", "jobs-erp-sync",
	}
	if got := names(Config{}); !slices.Equal(got, transactional) {
		t.Fatalf("workers with ingest off = %v, want %v", got, transactional)
	}
	if got := names(Config{IngestEnabled: true}); !slices.Equal(got, append(slices.Clone(transactional), "jobs-ingest-leader")) {
		t.Fatalf("workers with ingest on = %v", got)
	}
	if got := names(Config{PriorityAlertSources: []string{"greenhouse"}}); !slices.Equal(got, append(slices.Clone(transactional), "jobs-priority-alerts")) {
		t.Fatalf("workers with priority alerts configured = %v", got)
	}
}
