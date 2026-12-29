package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

const testResumeID = "33333333-3333-3333-3333-333333333333"

type filterCaptureStore struct {
	Store
	appStatus  string
	appSearch  string
	appLimit   int
	appOffset  int
	appCalls   int
	byJobIDs   []string
	byJobCalls int
}

func (s *filterCaptureStore) ListApplicationsByJobIDs(_ context.Context, _ string, jobIDs []string) ([]Application, error) {
	s.byJobIDs = jobIDs
	s.byJobCalls++
	return []Application{{ID: "app-old", JobID: jobIDs[0], Status: "applied"}}, nil
}

func (s *filterCaptureStore) ListApplications(_ context.Context, _ string, limit, offset int, status, search string) (ApplicationsPage, error) {
	s.appLimit = limit
	s.appOffset = offset
	s.appStatus = status
	s.appSearch = search
	s.appCalls++
	return ApplicationsPage{Applications: []Application{}, Total: 2, Limit: limit, Offset: offset}, nil
}

func (s *filterCaptureStore) ApplicationStats(_ context.Context, _ string) (ApplicationCounts, error) {
	return ApplicationCounts{Total: 5, Interviewing: 2}, nil
}

type ownedResumeSource struct {
	ResumeSource
	id string
}

func (s ownedResumeSource) ResumeFileForOwner(_ context.Context, resumeID, _ string) (string, string, []byte, bool, error) {
	if resumeID != s.id {
		return "", "", nil, false, nil
	}
	return "resume.pdf", "application/pdf", []byte("test resume"), true, nil
}

func (s ownedResumeSource) ResumeMappingForOwner(_ context.Context, resumeID, _ string) (json.RawMessage, bool, error) {
	if resumeID != s.id {
		return nil, false, nil
	}
	return json.RawMessage(`{}`), true, nil
}

func (s ownedResumeSource) LatestResumeIDForOwner(_ context.Context, _ string) (string, bool, error) {
	return s.id, s.id != "", nil
}

func listJobsHandler(store Store) *http.ServeMux {
	h := newTestHandler(store, fakeAuth{p: proProfile()}, ownedResumeSource{id: testResumeID}, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	return mux
}

func muxFor(store Store, p *profile.Profile) *http.ServeMux {
	h := newTestHandler(store, fakeAuth{p: p}, ownedResumeSource{id: testResumeID}, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	return mux
}

func TestRegister(t *testing.T) {
	mux := http.NewServeMux()
	h := &Handler{}
	h.Register(mux)
}

type changedApplicationsStore struct {
	*filterCaptureStore
	owner string
	ids   []string
}

func (s *changedApplicationsStore) ListApplicationsByIDs(_ context.Context, owner string, ids []string) ([]Application, error) {
	s.owner, s.ids = owner, ids
	return []Application{{ID: ids[0], Status: "applied"}}, nil
}

func TestHandleChangedApplications(t *testing.T) {
	store := &changedApplicationsStore{filterCaptureStore: &filterCaptureStore{}}
	mux := listJobsHandler(store)
	read := func(ids string) *httptest.ResponseRecorder {
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/applications?applicationIds="+ids, nil))
		return res
	}
	const first = "11111111-1111-4111-8111-111111111111"
	const other = "22222222-2222-4222-8222-222222222222"
	res := read(first + "," + first + "," + other)
	if res.Code != 200 || store.owner != proProfile().ID || !reflect.DeepEqual(store.ids, []string{first, other}) {
		t.Fatalf("unexpected request: %d owner=%q ids=%v", res.Code, store.owner, store.ids)
	}
	var body struct {
		ByID map[string]*Application `json:"byId"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil || len(body.ByID) != 2 || body.ByID[first] == nil || body.ByID[first].Status != "applied" || body.ByID[other] != nil {
		t.Fatalf("unexpected response: %s", res.Body)
	}
	ids := make([]string, maxLimit+1)
	for i := range ids {
		ids[i] = fmt.Sprintf("11111111-1111-4111-8111-%012d", i)
	}
	for _, invalid := range []string{"", "bad", strings.Join(ids, ",")} {
		if rec := read(invalid); rec.Code != http.StatusBadRequest {
			t.Fatalf("invalid batch status %d", rec.Code)
		}
	}
}
