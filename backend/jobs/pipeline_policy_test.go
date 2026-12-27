package jobs

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

type policyTestStore struct {
	*fakeFeatureStore
	policy   PipelinePolicy
	reviewed bool
}

func (s *policyTestStore) PipelinePolicy(context.Context, string) (PipelinePolicy, error) {
	return s.policy, nil
}
func (s *policyTestStore) SavePipelinePolicy(_ context.Context, _ string, p PipelinePolicy) error {
	s.policy = p
	return nil
}
func (s *policyTestStore) ReviewTentativeApplication(_ context.Context, _ string, id, title, company, status string, at *time.Time) (*Application, error) {
	s.reviewed = true
	return &Application{ID: id, JobTitle: title, JobCompany: company, Status: status, AppliedAt: at}, nil
}
func TestPipelinePolicyAndReviewValidation(t *testing.T) {
	store := &policyTestStore{fakeFeatureStore: &fakeFeatureStore{}, policy: PipelinePolicy{AutoClose: true, NoResponseDays: 60}}
	h := newTestHandler(store, fakeAuth{p: &profile.Profile{ID: "00000000-0000-0000-0000-000000000001"}}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	tests := []struct {
		method, path, body string
		code               int
	}{
		{"GET", "/api/jobs/pipeline/policy", "", 200},
		{"PUT", "/api/jobs/pipeline/policy", `{"autoClose":true,"noResponseDays":13}`, 400},
		{"PUT", "/api/jobs/pipeline/policy", `{"autoClose":true,"noResponseDays":366}`, 400},
		{"PUT", "/api/jobs/pipeline/policy", `{"autoClose":true,"noResponseDays":14.5}`, 400},
		{"PUT", "/api/jobs/pipeline/policy", `{"autoClose":false,"noResponseDays":60}`, 200},
		{"POST", "/api/jobs/applications/not-a-uuid/review", `{}`, 404},
		{"POST", "/api/jobs/applications/00000000-0000-0000-0000-000000000002/review", `{"title":"Engineer","company":"Example","status":"applied"}`, 400},
		{"POST", "/api/jobs/applications/00000000-0000-0000-0000-000000000002/review", `{"title":"Engineer","company":"Example","status":"applied","appliedAt":"2099-01-01T12:00:00Z"}`, 400},
		{"POST", "/api/jobs/applications/00000000-0000-0000-0000-000000000002/review", `{"title":"Engineer","company":"","status":"saved"}`, 400},
		{"POST", "/api/jobs/applications/00000000-0000-0000-0000-000000000002/review", `{"title":"Engineer","company":"Example","status":"tentative"}`, 400},
		{"POST", "/api/jobs/applications/00000000-0000-0000-0000-000000000002/review", `{"title":"Engineer","company":"Example","status":"saved"}`, 200},
		{"POST", "/api/jobs/applications/00000000-0000-0000-0000-000000000002/review", `{"title":"\u0000","company":"Example","status":"saved"}`, 400},
		{"POST", "/api/jobs/applications/00000000-0000-0000-0000-000000000002/review", `{"title":"Engineer","company":"Example","status":"applied","appliedAt":"2026-11-01T12:00:00Z"}`, 200},
	}
	for _, tt := range tests {
		t.Run(tt.method+tt.path+tt.body, func(t *testing.T) {
			store.reviewed = false
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, httptest.NewRequest(tt.method, tt.path, strings.NewReader(tt.body)))
			if rec.Code != tt.code {
				t.Fatalf("status %d want %d: %s", rec.Code, tt.code, rec.Body.String())
			}
			if tt.code >= 400 && store.reviewed {
				t.Fatal("invalid review reached storage")
			}
		})
	}
	anonymous := newTestHandler(store, fakeAuth{}, nil, nil, nil, nil)
	rec := httptest.NewRecorder()
	anonymous.handlePipelinePolicy(rec, httptest.NewRequest("GET", "/api/jobs/pipeline/policy", nil))
	if rec.Code != 401 {
		t.Fatalf("anonymous status %d", rec.Code)
	}
}
