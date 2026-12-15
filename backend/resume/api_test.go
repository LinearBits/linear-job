package resume

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRegister(t *testing.T) {
	mux := http.NewServeMux()
	// This ensures the Handler struct implements the Register method and doesn't panic
	h := &Handler{}
	h.Register(mux)
}

func TestPolishResume_Unauthorized(t *testing.T) {
	h := newTestHandler(&fakeStore{}, fakeProfiles{}, fakeAuth{p: anonProfile("anon")}, nil)
	req := httptest.NewRequest(http.MethodPost, "/api/resumes/r1/ai/polish", nil)
	rec := serve(t, h, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status=%d, want %d", rec.Code, http.StatusUnauthorized)
	}
}

func TestPolishResume_NotFoundForNonOwner(t *testing.T) {
	store := &fakeStore{
		resume: &Resume{ID: "r1", OwnerProfileID: otherID, Mapping: fullMapping(t)},
	}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	req := httptest.NewRequest(http.MethodPost, "/api/resumes/r1/ai/polish", nil)
	rec := serve(t, h, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status=%d, want %d", rec.Code, http.StatusNotFound)
	}
}

func TestPolishResume_AINotConfigured(t *testing.T) {
	store := &fakeStore{
		resume: &Resume{ID: "r1", OwnerProfileID: ownerID, Mapping: fullMapping(t)},
	}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	req := httptest.NewRequest(http.MethodPost, "/api/resumes/r1/ai/polish", strings.NewReader(`{"focus":"leadership"}`))
	rec := serve(t, h, req)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status=%d, want %d", rec.Code, http.StatusServiceUnavailable)
	}
}

func TestPolishAndRedesignRefuseMalformedBodies(t *testing.T) {
	store := &fakeStore{
		resume: &Resume{ID: "r1", OwnerProfileID: ownerID, Mapping: fullMapping(t)},
	}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	for _, path := range []string{"/api/resumes/r1/ai/polish", "/api/resumes/r1/ai/redesign"} {
		rec := serve(t, h, httptest.NewRequest(http.MethodPost, path, strings.NewReader(`{"jobDescription":"cut off`)))
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("%s malformed body status=%d, want %d", path, rec.Code, http.StatusBadRequest)
		}
	}
}

func TestEditResume_ValidationAndNotFound(t *testing.T) {
	store := &fakeStore{
		resume: &Resume{ID: "r1", OwnerProfileID: ownerID, Mapping: fullMapping(t)},
	}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)

	// Empty instruction -> 400
	req := httptest.NewRequest(http.MethodPost, "/api/resumes/r1/ai/edit", strings.NewReader(`{"instruction":"   "}`))
	rec := serve(t, h, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("empty instruction status=%d, want %d", rec.Code, http.StatusBadRequest)
	}

	// Non-owner -> 404
	storeOther := &fakeStore{
		resume: &Resume{ID: "r1", OwnerProfileID: otherID, Mapping: fullMapping(t)},
	}
	hOther := newTestHandler(storeOther, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	reqOther := httptest.NewRequest(http.MethodPost, "/api/resumes/r1/ai/edit", strings.NewReader(`{"instruction":"add role"}`))
	recOther := serve(t, hOther, reqOther)
	if recOther.Code != http.StatusNotFound {
		t.Fatalf("non-owner status=%d, want %d", recOther.Code, http.StatusNotFound)
	}
}
