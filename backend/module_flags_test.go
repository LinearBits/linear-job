package jobhub

import (
	"context"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

var jobsModuleFlags = []jobcontract.FeatureFlagKey{
	jobcontract.FlagJobsResumes, jobcontract.FlagJobsAiApply, jobcontract.FlagJobsInbox,
	jobcontract.FlagJobsInterviews, jobcontract.FlagJobsMarket, jobcontract.FlagJobsWritingKit,
	jobcontract.FlagJobsHiring, jobcontract.FlagJobsExtension, jobcontract.FlagJobsConnectors,
}

// patternRecorder collects every pattern the Jobs handlers register.
type patternRecorder struct{ patterns []string }

func (r *patternRecorder) HandleFunc(pattern string, _ func(http.ResponseWriter, *http.Request)) {
	r.patterns = append(r.patterns, pattern)
}

func (r *patternRecorder) Handle(pattern string, _ http.Handler) {
	r.patterns = append(r.patterns, pattern)
}

// Every module flag must own at least one route the handlers really register,
// so a typo in a prefix cannot leave a module with nothing to switch off.
func TestEveryJobsModuleFlagOwnsRegisteredRoutes(t *testing.T) {
	hub := New(Deps{Auth: fakeAuth{}}, Config{})
	rec := &patternRecorder{}
	hub.jobs.Register(rec)
	hub.resumes.Register(rec)
	hub.employer.Register(rec)
	owned := map[jobcontract.FeatureFlagKey]int{}
	for _, pattern := range rec.patterns {
		for _, key := range moduleFlagsFor(pattern) {
			owned[key]++
		}
	}
	for _, key := range jobsModuleFlags {
		if owned[key] == 0 {
			t.Errorf("module flag %s owns no registered route", key)
		}
		if !(jobcontract.StaticGate{}).Enabled(context.Background(), key) {
			t.Errorf("module flag %s must default to enabled", key)
		}
	}
	for _, core := range []string{
		"GET /api/jobs/jobs", "GET /api/jobs/applications", "GET /api/jobs/companies",
		"GET /api/jobs/geo/search", "GET /api/jobs/reviews", "GET /api/resumesx",
	} {
		if keys := moduleFlagsFor(core); len(keys) > 0 {
			t.Errorf("%s belongs to the master switch only, got %v", core, keys)
		}
	}
}

func TestModuleFlagForMatchesWholeSegments(t *testing.T) {
	cases := map[string][]jobcontract.FeatureFlagKey{
		"POST /api/jobs/resumes/{id}/matches":                        {jobcontract.FlagJobsResumes},
		"POST /api/resumes/{id}/skill-prep":                          {jobcontract.FlagJobsResumes},
		"GET /api/public/resumes/{slug}":                             {jobcontract.FlagJobsResumes},
		"POST /api/jobs/ai-apply/runs":                               {jobcontract.FlagJobsAiApply},
		"GET /api/jobs/review":                                       {jobcontract.FlagJobsAiApply},
		"GET /api/jobs/mail/threads":                                 {jobcontract.FlagJobsInbox},
		"GET /api/jobs/mock-interviews/{id}":                         {jobcontract.FlagJobsInterviews},
		"GET /api/jobs/offers":                                       {jobcontract.FlagJobsMarket},
		"POST /api/jobs/cover-letters":                               {jobcontract.FlagJobsWritingKit},
		"GET /api/employer/organizations":                            {jobcontract.FlagJobsHiring},
		"POST /api/extension/v1/ai-apply/claim":                      {jobcontract.FlagJobsExtension, jobcontract.FlagJobsAiApply},
		"POST /api/extension/v1/tokens":                              {jobcontract.FlagJobsExtension},
		"/api/mcp":                                                   {jobcontract.FlagJobsConnectors},
		"GET /.well-known/oauth-protected-resource":                  {jobcontract.FlagJobsConnectors},
		"GET /.well-known/oauth-authorization-server":                {jobcontract.FlagJobsConnectors},
		"POST /api/telegram/webhook":                                 {jobcontract.FlagJobsConnectors},
		"POST /api/jobs/{id}/apply":                                  {jobcontract.FlagJobsHiring},
		"POST /api/jobs/jobs/{id}/apply":                             {jobcontract.FlagJobsHiring},
		"POST /api/jobs/applications/{applicationId}/messages/reply": {jobcontract.FlagJobsHiring},
		"GET /api/jobs/notifications/stream":                         nil,
		"GET /api/jobs/abc/apply/extra":                              nil,
	}
	for pattern, want := range cases {
		if got := moduleFlagsFor(pattern); !slices.Equal(got, want) {
			t.Errorf("moduleFlagsFor(%q) = %v; want %v", pattern, got, want)
		}
	}
}

func TestModuleFlagOffClosesOnlyItsOwnRoutes(t *testing.T) {
	const reached = 299
	stub := func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(reached) }
	serve := func(gate jobcontract.StaticGate, method, path string) *httptest.ResponseRecorder {
		hub := New(Deps{Auth: fakeAuth{p: learner}}, Config{})
		hub.SetFeatureGate(gate)
		mux := http.NewServeMux()
		router := memberRouter{mux: mux, hub: hub}
		router.HandleFunc("GET /api/jobs/market/pulse", stub)
		router.HandleFunc("POST /api/jobs/ai-apply/runs", stub)
		router.HandleFunc("GET /api/jobs/geo/search", stub)
		router.HandleFunc("/api/mcp", stub)
		router.HandleFunc("POST /api/extension/v1/ai-apply/claim", stub)
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(method, path, strings.NewReader("{}")))
		return res
	}
	marketOff := jobcontract.StaticGate{jobcontract.FlagJobs: true, jobcontract.FlagJobsCustomers: true, jobcontract.FlagJobsMarket: false}
	if res := serve(marketOff, http.MethodGet, "/api/jobs/market/pulse"); res.Code != http.StatusServiceUnavailable || res.Header().Get("Retry-After") == "" {
		t.Fatalf("market with jobs_market off = %d, want 503 with Retry-After", res.Code)
	}
	for _, route := range []struct{ method, path string }{
		{http.MethodPost, "/api/jobs/ai-apply/runs"},
		{http.MethodGet, "/api/jobs/geo/search"},
	} {
		if res := serve(marketOff, route.method, route.path); res.Code != reached {
			t.Errorf("%s %s with only jobs_market off = %d, want the handler", route.method, route.path, res.Code)
		}
	}
	aiOff := jobcontract.StaticGate{jobcontract.FlagJobs: true, jobcontract.FlagJobsCustomers: true, jobcontract.FlagJobsAiApply: false}
	if res := serve(aiOff, http.MethodPost, "/api/jobs/ai-apply/runs"); res.Code != http.StatusServiceUnavailable {
		t.Fatalf("AI Apply with jobs_ai_apply off = %d, want 503", res.Code)
	}
	if res := serve(aiOff, http.MethodPost, "/api/extension/v1/ai-apply/claim"); res.Code != http.StatusServiceUnavailable {
		t.Fatalf("extension AI Apply runner with jobs_ai_apply off = %d, want 503", res.Code)
	}
	connectorsOff := jobcontract.StaticGate{jobcontract.FlagJobs: true, jobcontract.FlagJobsConnectors: false}
	if res := serve(connectorsOff, http.MethodPost, "/api/mcp"); res.Code != http.StatusServiceUnavailable {
		t.Fatalf("MCP with jobs_connectors off = %d, want 503", res.Code)
	}
	if res := serve(jobcontract.StaticGate{jobcontract.FlagJobs: false}, http.MethodGet, "/api/jobs/market/pulse"); res.Code != http.StatusServiceUnavailable {
		t.Fatalf("market with jobs off = %d, want 503", res.Code)
	}
}

func TestModuleWorkersStandDownWithTheirModule(t *testing.T) {
	ctx := context.Background()
	hub := New(Deps{}, Config{})
	hub.SetFeatureGate(jobcontract.StaticGate{jobcontract.FlagJobs: true, jobcontract.FlagJobsAiApply: false})
	if hub.moduleActive(jobcontract.FlagJobsAiApply)(ctx) {
		t.Fatal("AI Apply workers ran with jobs_ai_apply off")
	}
	if !hub.moduleActive(jobcontract.FlagJobsInbox)(ctx) {
		t.Fatal("inbox workers stood down with only jobs_ai_apply off")
	}
	hub.SetFeatureGate(jobcontract.StaticGate{jobcontract.FlagJobs: false})
	if hub.moduleActive(jobcontract.FlagJobsInbox)(ctx) {
		t.Fatal("inbox workers ran with the jobs master switch off")
	}
}

func TestHiringFlagOffClosesCandidateApplyAndReply(t *testing.T) {
	const reached = 299
	stub := func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(reached) }
	hiringOff := jobcontract.StaticGate{jobcontract.FlagJobs: true, jobcontract.FlagJobsCustomers: true, jobcontract.FlagJobsHiring: false}
	hub := New(Deps{Auth: fakeAuth{p: learner}}, Config{})
	hub.SetFeatureGate(hiringOff)
	mux := http.NewServeMux()
	router := memberRouter{mux: mux, hub: hub}
	for _, pattern := range []string{
		"POST /api/jobs/{id}/apply",
		"POST /api/jobs/jobs/{id}/apply",
		"POST /api/jobs/applications/{applicationId}/messages/reply",
		"GET /api/jobs/notifications/stream",
	} {
		router.HandleFunc(pattern, stub)
	}
	for _, route := range []struct {
		method, path string
		want         int
	}{
		{http.MethodPost, "/api/jobs/abc/apply", http.StatusServiceUnavailable},
		{http.MethodPost, "/api/jobs/jobs/abc/apply", http.StatusServiceUnavailable},
		{http.MethodPost, "/api/jobs/applications/abc/messages/reply", http.StatusServiceUnavailable},
		{http.MethodGet, "/api/jobs/notifications/stream", reached},
	} {
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(route.method, route.path, strings.NewReader("{}")))
		if res.Code != route.want {
			t.Errorf("%s %s with jobs_hiring off = %d, want %d", route.method, route.path, res.Code, route.want)
		}
	}
}
