package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

type reportStore struct {
	Store
	calls []string
	err   error
}

func (s *reportStore) ReportJob(_ context.Context, profileID, jobID, reason, details string) (JobReport, error) {
	s.calls = append(s.calls, profileID+"|"+jobID+"|"+reason+"|"+details)
	if s.err != nil {
		return JobReport{}, s.err
	}
	return JobReport{JobID: jobID, Reason: reason, GhostScore: 15}, nil
}

func postReport(t *testing.T, store *reportStore, p *profile.Profile, body string) *httptest.ResponseRecorder {
	t.Helper()
	mux := http.NewServeMux()
	newTestHandler(store, fakeAuth{p: p}, nil, nil, nil, nil).Register(mux)
	res := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/jobs/jobs/7a000000-0000-4000-8000-000000000001/report", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	mux.ServeHTTP(res, req)
	return res
}

func TestReportJobValidatesAndStores(t *testing.T) {
	member := &profile.Profile{ID: "7a000000-0000-4000-8000-0000000000f1", Email: "member@example.test"}
	store := &reportStore{}

	if res := postReport(t, store, &profile.Profile{ID: "7a000000-0000-4000-8000-0000000000f0", IsAnonymous: true}, `{"reason":"ghost"}`); res.Code != http.StatusUnauthorized {
		t.Fatalf("guest report = %d, want 401", res.Code)
	}
	if res := postReport(t, store, member, `{"reason":"boring"}`); res.Code != http.StatusBadRequest {
		t.Fatalf("unknown reason = %d, want 400", res.Code)
	}
	if res := postReport(t, store, member, `{"reason":"other","details":"`+strings.Repeat("x", 1001)+`"}`); res.Code != http.StatusBadRequest {
		t.Fatalf("long details = %d, want 400", res.Code)
	}
	if len(store.calls) != 0 {
		t.Fatalf("invalid reports reached the store: %v", store.calls)
	}

	res := postReport(t, store, member, `{"reason":" Scam ","details":"  asks for a fee  "}`)
	if res.Code != http.StatusCreated {
		t.Fatalf("report = %d %s", res.Code, res.Body.String())
	}
	var got JobReport
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil || got.Reason != "scam" || got.GhostScore != 15 {
		t.Fatalf("report body = %s (%v)", res.Body.String(), err)
	}
	if want := member.ID + "|7a000000-0000-4000-8000-000000000001|scam|asks for a fee"; store.calls[0] != want {
		t.Fatalf("stored %q, want %q", store.calls[0], want)
	}

	store.err = errJobReportNotFound
	if res := postReport(t, store, member, `{"reason":"closed"}`); res.Code != http.StatusNotFound {
		t.Fatalf("hidden or private posting = %d, want 404", res.Code)
	}
	store.err = errJobReportLimit
	if res := postReport(t, store, member, `{"reason":"closed"}`); res.Code != http.StatusTooManyRequests {
		t.Fatalf("daily cap = %d, want 429", res.Code)
	}
}

func TestReportJobBurstLimit(t *testing.T) {
	member := &profile.Profile{ID: "7a000000-0000-4000-8000-0000000000f2", Email: "burst@example.test"}
	store := &reportStore{}
	for i := 0; i < jobReportBurstLimit; i++ {
		if res := postReport(t, store, member, `{"reason":"ghost"}`); res.Code != http.StatusCreated {
			t.Fatalf("report %d = %d", i+1, res.Code)
		}
	}
	res := postReport(t, store, member, `{"reason":"ghost"}`)
	if res.Code != http.StatusTooManyRequests || res.Header().Get("Retry-After") == "" {
		t.Fatalf("burst report = %d, want 429 with Retry-After", res.Code)
	}
}
