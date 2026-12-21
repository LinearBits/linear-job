package resume

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type shareOnlyStore struct {
	Store
	sets int
	name string
}

func (s *shareOnlyStore) GetResumeForOwner(_ context.Context, id, owner string) (*Resume, error) {
	return &Resume{ID: id, OwnerProfileID: owner, Mapping: json.RawMessage(`{"contact":{"name":"` + s.name + `"}}`)}, nil
}

func (s *shareOnlyStore) GetResumeShare(context.Context, string, string) (ResumeShare, bool, error) {
	return ResumeShare{}, true, nil
}

func (s *shareOnlyStore) SetResumeShare(_ context.Context, _, _ string, enabled bool, slug string, _ bool) (ResumeShare, bool, error) {
	s.sets++
	return ResumeShare{Enabled: enabled, Slug: slug}, true, nil
}

func (s *shareOnlyStore) GetSharedResume(context.Context, string) (*SharedResume, error) {
	return nil, nil
}

func (s *shareOnlyStore) CountResumeShareView(context.Context, string) error { return nil }

type impersonatingAuth struct{ fakeAuth }

func (impersonatingAuth) IsImpersonating(context.Context) bool { return true }

// A public résumé link keeps serving the member's résumé after an
// impersonation ends, so an operator acting as them may turn it off but not
// on; the member's own session can.
func TestResumeShareLinkNotEnabledWhileImpersonating(t *testing.T) {
	const resumeID = "11111111-1111-4111-8111-111111111111"
	put := func(h *Handler, body string) int {
		req := httptest.NewRequest(http.MethodPut, "/api/resumes/"+resumeID+"/share", strings.NewReader(body))
		req.SetPathValue("id", resumeID)
		res := httptest.NewRecorder()
		h.handlePutResumeShare(res, req)
		return res.Code
	}
	store := &shareOnlyStore{}
	acting := newTestHandler(store, nil, impersonatingAuth{fakeAuth{p: paidProfile("p1")}}, nil)
	if code := put(acting, `{"enabled":true}`); code != http.StatusForbidden {
		t.Fatalf("enable while impersonating = %d, want 403", code)
	}
	if code := put(acting, `{"enabled":true,"rotate":true}`); code != http.StatusForbidden {
		t.Fatalf("rotate while impersonating = %d, want 403", code)
	}
	if store.sets != 0 {
		t.Fatalf("share written %d times while impersonating", store.sets)
	}
	if code := put(acting, `{"enabled":false}`); code != http.StatusOK {
		t.Fatalf("disable while impersonating = %d, want 200", code)
	}
	own := newTestHandler(&shareOnlyStore{name: "Maya Okonkwo"}, nil, fakeAuth{p: paidProfile("p1")}, nil)
	if code := put(own, `{"enabled":true}`); code != http.StatusOK {
		t.Fatalf("member enabling their link = %d, want 200", code)
	}
}

func TestResumeIsPublishedUnderAName(t *testing.T) {
	const resumeID = "11111111-1111-4111-8111-111111111111"
	put := func(store *shareOnlyStore, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPut, "/api/resumes/"+resumeID+"/share", strings.NewReader(body))
		req.SetPathValue("id", resumeID)
		res := httptest.NewRecorder()
		newTestHandler(store, nil, fakeAuth{p: paidProfile("p1")}, nil).handlePutResumeShare(res, req)
		return res
	}
	nameless := &shareOnlyStore{name: "  "}
	if res := put(nameless, `{"enabled":true}`); res.Code != http.StatusUnprocessableEntity || !strings.Contains(res.Body.String(), "resume_name_required") {
		t.Fatalf("nameless = %d %s", res.Code, res.Body.String())
	}
	if res := put(nameless, `{"enabled":false}`); res.Code != http.StatusOK {
		t.Fatalf("switching off without a name = %d", res.Code)
	}
	if res := put(&shareOnlyStore{name: "Maya Okonkwo"}, `{"enabled":true}`); !strings.Contains(res.Body.String(), `"slug":"maya-okonkwo-`) {
		t.Fatalf("named link = %s", res.Body.String())
	}
}
