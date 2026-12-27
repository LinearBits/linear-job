package jobs

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

type postingStore struct {
	Store
	job    *JobDetail
	hidden bool
}

func (s postingStore) GetJob(context.Context, string) (*JobDetail, error) { return s.job, nil }

func (s postingStore) JobVisibleTo(_ context.Context, _, profileID string) (bool, error) {
	return s.job != nil && !s.hidden && (s.job.OwnerProfileID == "" || s.job.OwnerProfileID == profileID), nil
}

type signedOutAuth struct{}

func (signedOutAuth) ProfileFromRequest(context.Context, *http.Request) (*jobcontract.Profile, int, string) {
	return nil, http.StatusUnauthorized, "sign in required"
}

func (signedOutAuth) SessionsEnabled() bool { return true }

func TestGetPostingVisibility(t *testing.T) {
	const id = "aaaaaaaa-0000-4000-8000-000000000001"
	me := proProfile()
	shared := &JobDetail{JobSummary: JobSummary{ID: id, Title: "Engineer", Status: "active"}}
	mine := &JobDetail{JobSummary: JobSummary{ID: id}, OwnerProfileID: me.ID}
	theirs := &JobDetail{JobSummary: JobSummary{ID: id}, OwnerProfileID: "someone-else"}
	for _, tc := range []struct {
		name   string
		store  postingStore
		viewer *jobcontract.Profile
		want   int
	}{
		{"shared role, signed out", postingStore{job: shared}, nil, http.StatusOK},
		{"shared role, member", postingStore{job: shared}, me, http.StatusOK},
		{"own capture", postingStore{job: mine}, me, http.StatusOK},
		{"own capture, signed out", postingStore{job: mine}, nil, http.StatusNotFound},
		{"another member's capture", postingStore{job: theirs}, me, http.StatusNotFound},
		{"closed role", postingStore{job: shared, hidden: true}, me, http.StatusNotFound},
		{"unknown id", postingStore{}, me, http.StatusNotFound},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newTestHandler(tc.store, fakeAuth{p: tc.viewer}, nil, nil, nil, nil)
			if tc.viewer == nil {
				h = newTestHandler(tc.store, signedOutAuth{}, nil, nil, nil, nil)
			}
			req := httptest.NewRequest(http.MethodGet, "/api/jobs/postings/"+id, nil)
			req.SetPathValue("id", id)
			rec := httptest.NewRecorder()
			h.handleGetPosting(rec, req)
			if rec.Code != tc.want {
				t.Fatalf("status %d, want %d: %s", rec.Code, tc.want, rec.Body)
			}
		})
	}
}
