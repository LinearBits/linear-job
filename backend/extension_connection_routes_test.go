package jobhub

import (
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// Redeeming a pairing code has no session or token yet, so only the release
// and extension flags guard it; the code was minted by a member who passed
// the preview audience.
func TestPairingRedeemSkipsThePreviewAudience(t *testing.T) {
	const reached = 299
	stub := func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(reached) }
	serve := func(gate jobcontract.StaticGate) int {
		hub := New(Deps{Auth: fakeAuth{}}, Config{})
		hub.SetFeatureGate(gate)
		mux := http.NewServeMux()
		publicRouter{mux: mux, hub: hub}.HandleFunc("POST /api/extension/v1/tokens/redeem", stub)
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/api/extension/v1/tokens/redeem", strings.NewReader("{}")))
		return res.Code
	}
	preview := jobcontract.StaticGate{jobcontract.FlagJobs: true, jobcontract.FlagJobsCustomers: false}
	if code := serve(preview); code != reached {
		t.Fatalf("redeem during the preview = %d, want the handler", code)
	}
	if code := serve(jobcontract.StaticGate{jobcontract.FlagJobs: false}); code != http.StatusServiceUnavailable {
		t.Fatalf("redeem with jobs off = %d, want 503", code)
	}
	if code := serve(jobcontract.StaticGate{jobcontract.FlagJobs: true, jobcontract.FlagJobsCustomers: true, jobcontract.FlagJobsExtension: false}); code != http.StatusServiceUnavailable {
		t.Fatalf("redeem with the extension off = %d, want 503", code)
	}
}

func TestHubMountsTheConnectionRoutes(t *testing.T) {
	hub := New(Deps{Auth: fakeAuth{}}, Config{})
	rec := &patternRecorder{}
	hub.jobs.RegisterExtensionConnection(rec, rec)
	for _, want := range []string{
		"GET /api/jobs/events",
		"POST /api/extension/v1/pairing-codes",
		"POST /api/extension/v1/tokens/redeem",
		"POST /api/extension/v1/tokens/rotate",
		"DELETE /api/extension/v1/tokens/current",
		"POST /api/extension/v1/tokens/revoke-others",
	} {
		if !slices.Contains(rec.patterns, want) {
			t.Errorf("%s is not mounted", want)
		}
	}
	mux := http.NewServeMux()
	hub.Register(mux)
}

func TestApplicationEventsHaveAStreamBudget(t *testing.T) {
	budgets := (&Hub{}).RouteBudgets()
	if b, ok := budgets.Lookup(http.MethodGet, "/api/jobs/events"); !ok || !b.Stream || b.Timeout != streamTimeout {
		t.Fatalf("GET /api/jobs/events budget = %+v", b)
	}
	if b, _ := budgets.Lookup(http.MethodGet, "/api/jobs/eventsx"); b.Stream {
		t.Fatal("the stream budget matched another path")
	}
}
