package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

type profileTestStore struct {
	Store
	profile *CompanyProfile
	err     error
	lastKey string
}

func (s *profileTestStore) GetCompanyProfile(_ context.Context, idOrSlug string) (*CompanyProfile, error) {
	s.lastKey = idOrSlug
	return s.profile, s.err
}

func TestHandleGetCompanyProfile(t *testing.T) {
	store := &profileTestStore{profile: &CompanyProfile{
		ID:               "canon-1",
		BoardID:          "board-1",
		Slug:             "acme",
		Name:             "Acme",
		ShortDescription: "Widgets",
		ActiveJobCount:   4,
		Resolved:         true,
		EnrichmentStatus: "enriched",
	}}
	h := newTestHandler(store, nil, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	req := httptest.NewRequest(http.MethodGet, "/api/jobs/companies/board-1/profile", nil)
	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("status %d body %s", rr.Code, rr.Body.String())
	}
	if store.lastKey != "board-1" {
		t.Fatalf("key %q", store.lastKey)
	}
	var got CompanyProfile
	if err := json.Unmarshal(rr.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.Name != "Acme" || got.ActiveJobCount != 4 || got.ShortDescription != "Widgets" {
		t.Fatalf("unexpected profile %#v", got)
	}
}

func TestHandleGetCompanyProfileNotFound(t *testing.T) {
	store := &profileTestStore{profile: nil}
	h := newTestHandler(store, nil, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	req := httptest.NewRequest(http.MethodGet, "/api/jobs/companies/missing/profile", nil)
	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusNotFound {
		t.Fatalf("status %d", rr.Code)
	}
}

func TestHandleGetCompanyProfileBySlug(t *testing.T) {
	store := &profileTestStore{profile: &CompanyProfile{
		BoardID: "board-9",
		Slug:    "remoteok-acme",
		Name:    "Acme",
	}}
	h := newTestHandler(store, nil, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	req := httptest.NewRequest(http.MethodGet, "/api/jobs/companies/remoteok-acme/profile", nil)
	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("status %d", rr.Code)
	}
	if store.lastKey != "remoteok-acme" {
		t.Fatalf("key %q", store.lastKey)
	}
}
