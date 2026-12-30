package resume

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"

	"github.com/LinearBits/linear-job/access/accesstest"
)

func ownedResume(mapping []byte) *Resume {
	return &Resume{ID: "r1", OwnerProfileID: ownerID, Title: "Jane Resume", Mapping: mapping, IsPublic: false}
}

func serveRewriteBullet(t *testing.T, caller string, body string) *httptest.ResponseRecorder {
	t.Helper()
	store := &fakeStore{resume: ownedResume(fullMapping(t))}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(caller)}, nil)
	req := httptest.NewRequest(http.MethodPost, "/api/resumes/r1/rewrite-bullet", strings.NewReader(body))
	return serve(t, h, req)
}

func TestRewriteBulletValidationAndGating(t *testing.T) {
	cases := []struct {
		name   string
		caller string
		body   string
		want   int
	}{
		// Owner, valid input, but no AI configured → reaches the not-configured branch.
		{"owner valid but no AI", ownerID, `{"text":"Built services","role":"Engineer","company":"Acme"}`, http.StatusServiceUnavailable},
		{"missing text", ownerID, `{"role":"Engineer"}`, http.StatusBadRequest},
		{"blank text", ownerID, `{"text":"   "}`, http.StatusBadRequest},
		{"malformed json", ownerID, `{`, http.StatusBadRequest},
		// A non-owner must not be able to spend an AI call against another user's résumé.
		{"non-owner", otherID, `{"text":"Built services"}`, http.StatusNotFound},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := serveRewriteBullet(t, tc.caller, tc.body)
			if rec.Code != tc.want {
				t.Fatalf("status = %d, want %d (body=%s)", rec.Code, tc.want, rec.Body.String())
			}
		})
	}
}

// A free (non-entitled) user is blocked by the ai_resume gate before any AI work,
// never reaching validation or the résumé lookup.
func TestRewriteBulletRequiresAIEntitlement(t *testing.T) {
	store := &fakeStore{resume: ownedResume(fullMapping(t))}
	free := &profile.Profile{ID: "free-1", PlanID: "free"}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: free}, nil)
	req := httptest.NewRequest(http.MethodPost, "/api/resumes/r1/rewrite-bullet",
		strings.NewReader(`{"text":"Built services"}`))
	rec := serve(t, h, req)
	if rec.Code == http.StatusOK || rec.Code == http.StatusServiceUnavailable {
		t.Fatalf("free user reached AI path (status %d); expected an entitlement block", rec.Code)
	}
}

// When no plan includes AI résumé tools, a member's own key is the only way
// in, and the refusal says so instead of "not included in any plan yet".
func TestAIRefusalPointsAtTheMembersOwnKey(t *testing.T) {
	store := &fakeStore{resume: ownedResume(fullMapping(t))}
	member := &profile.Profile{ID: ownerID, PlanID: "pro", SubscriptionStatus: "active"}
	h := NewHandler(store, fakeProfiles{}, fakeAuth{p: member}, nil)
	h.SetEntitlementEngine(accesstest.EngineWithoutAIResume())
	req := httptest.NewRequest(http.MethodPost, "/api/resumes/r1/rewrite-bullet",
		strings.NewReader(`{"text":"Built services"}`))
	rec := serve(t, h, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403 (%s)", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "your own provider key") {
		t.Fatalf("body = %s", rec.Body.String())
	}
}
