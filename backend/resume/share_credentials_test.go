package resume

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

type sharePortfolioTestStore struct {
	*shareOnlyStore
	includeCreds bool
	saveErr      error
	portfolioErr error
	portfolio    *VerifiedResumePortfolio
}

func (s *sharePortfolioTestStore) GetResumeShareCredentialsPref(_ context.Context, _, _ string) (bool, error) {
	return s.includeCreds, nil
}

func (s *sharePortfolioTestStore) SetResumeShareCredentialsPref(_ context.Context, _, _ string, include bool) (bool, error) {
	if s.saveErr != nil {
		return false, s.saveErr
	}
	s.includeCreds = include
	return include, nil
}

func (s *sharePortfolioTestStore) GetVerifiedResumePortfolioBySlug(_ context.Context, _ string) (*VerifiedResumePortfolio, error) {
	if s.portfolioErr != nil {
		return nil, s.portfolioErr
	}
	if !s.includeCreds {
		return nil, nil
	}
	return s.portfolio, nil
}

func (s *sharePortfolioTestStore) GetSharedResume(_ context.Context, slug string) (*SharedResume, error) {
	if slug == "" {
		return nil, nil
	}
	return &SharedResume{
		OwnerID:   "p1",
		Title:     "Principal Systems Engineer",
		Mapping:   json.RawMessage(`{"summary":"Staff distributed systems"}`),
		UpdatedAt: time.Now().UTC(),
	}, nil
}

// shareOwners is a profile store that can read a share link's owner.
type shareOwners struct {
	fakeProfiles
	owners map[string]*profile.Profile
	err    error
}

func (s shareOwners) ProfileByID(_ context.Context, id string) (*profile.Profile, error) {
	return s.owners[id], s.err
}

func paidShareOwner() shareOwners {
	return shareOwners{owners: map[string]*profile.Profile{"p1": paidProfile("p1")}}
}

func TestShareResumeVerifiedCredentialsOptInAndPublicProjection(t *testing.T) {
	t.Parallel()
	const resumeID = "11111111-1111-4111-8111-111111111111"
	const slug = "abcd23456789"
	store := &sharePortfolioTestStore{
		shareOnlyStore: &shareOnlyStore{name: "Maya Okonkwo"},
		includeCreds:   false,
		portfolio: &VerifiedResumePortfolio{
			SolvedCount:    42,
			MasteredCount:  18,
			BestStreakDays: 14,
			Credentials: []VerifiedCredentialSummary{
				{
					ID:          "cred-1",
					SubjectKind: "track",
					SubjectID:   "systems-mastery",
					Title:       "Distributed Systems Mastery",
					PublicSlug:  "dist-sys-99",
					VerifyPath:  "/verify/dist-sys-99",
					IssuedAt:    time.Now().UTC(),
				},
			},
		},
	}
	h := newTestHandler(store, paidShareOwner(), fakeAuth{p: paidProfile("p1")}, nil)

	// 1. When opt-in is false, public resume omits verifiedPortfolio.
	pubReq := httptest.NewRequest(http.MethodGet, "/api/public/resumes/"+slug, nil)
	pubReq.SetPathValue("slug", slug)
	pubRes := httptest.NewRecorder()
	h.handlePublicResume(pubRes, pubReq)
	if pubRes.Code != http.StatusOK {
		t.Fatalf("public status = %d: %s", pubRes.Code, pubRes.Body.String())
	}
	if strings.Contains(pubRes.Body.String(), "verifiedPortfolio") {
		t.Fatalf("public response exposed verifiedPortfolio while disabled: %s", pubRes.Body.String())
	}

	// 2. Owner toggles includeVerifiedCredentials = true via PUT.
	putReq := httptest.NewRequest(http.MethodPut, "/api/resumes/"+resumeID+"/share", strings.NewReader(`{"enabled":true,"includeVerifiedCredentials":true}`))
	putReq.SetPathValue("id", resumeID)
	putRes := httptest.NewRecorder()
	h.handlePutResumeShare(putRes, putReq)
	if putRes.Code != http.StatusOK {
		t.Fatalf("put share status = %d: %s", putRes.Code, putRes.Body.String())
	}
	var putBody struct {
		Share ResumeShare `json:"share"`
	}
	if err := json.Unmarshal(putRes.Body.Bytes(), &putBody); err != nil {
		t.Fatalf("decode put share: %v", err)
	}
	if !putBody.Share.IncludeVerifiedCredentials {
		t.Fatalf("expected includeVerifiedCredentials=true, got %+v", putBody.Share)
	}

	// 3. GET share reflects opt-in state.
	getReq := httptest.NewRequest(http.MethodGet, "/api/resumes/"+resumeID+"/share", nil)
	getReq.SetPathValue("id", resumeID)
	getRes := httptest.NewRecorder()
	h.handleGetResumeShare(getRes, getReq)
	if getRes.Code != http.StatusOK || !strings.Contains(getRes.Body.String(), `"includeVerifiedCredentials":true`) {
		t.Fatalf("get share = %d: %s", getRes.Code, getRes.Body.String())
	}

	// 4. Public link now includes VerifiedPortfolio with credential verify URL.
	pubReq2 := httptest.NewRequest(http.MethodGet, "/api/public/resumes/"+slug, nil)
	pubReq2.SetPathValue("slug", slug)
	pubRes2 := httptest.NewRecorder()
	h.handlePublicResume(pubRes2, pubReq2)
	if pubRes2.Code != http.StatusOK {
		t.Fatalf("public status after opt-in = %d: %s", pubRes2.Code, pubRes2.Body.String())
	}
	var pubBody struct {
		Resume SharedResume `json:"resume"`
	}
	if err := json.Unmarshal(pubRes2.Body.Bytes(), &pubBody); err != nil {
		t.Fatalf("decode public resume: %v", err)
	}
	if pubBody.Resume.VerifiedPortfolio == nil || pubBody.Resume.VerifiedPortfolio.SolvedCount != 42 {
		t.Fatalf("missing verifiedPortfolio in public response: %+v", pubBody.Resume.VerifiedPortfolio)
	}
	if len(pubBody.Resume.VerifiedPortfolio.Credentials) != 1 || pubBody.Resume.VerifiedPortfolio.Credentials[0].VerifyPath != "/verify/dist-sys-99" {
		t.Fatalf("unexpected credentials: %+v", pubBody.Resume.VerifiedPortfolio.Credentials)
	}
}

func TestShareCredentialsFailedOptOutIsNotAcknowledged(t *testing.T) {
	store := &sharePortfolioTestStore{shareOnlyStore: &shareOnlyStore{name: "Maya Okonkwo"}, includeCreds: true, saveErr: errors.New("database unavailable")}
	h := newTestHandler(store, nil, fakeAuth{p: paidProfile("p1")}, nil)
	req := httptest.NewRequest(http.MethodPut, "/api/resumes/r/share", strings.NewReader(`{"enabled":true,"includeVerifiedCredentials":false}`))
	req.SetPathValue("id", "11111111-1111-4111-8111-111111111111")
	rec := httptest.NewRecorder()
	h.handlePutResumeShare(rec, req)
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("failed opt-out acknowledged: %d %s", rec.Code, rec.Body.String())
	}
	if store.sets != 2 {
		t.Fatalf("expected share update to be rolled back on pref error, sets=%d want 2", store.sets)
	}
}

// A failed portfolio read served the résumé without the verified proof its
// owner opted into, as if they had none.
func TestPublicResumeFailsWhenThePortfolioReadFails(t *testing.T) {
	t.Parallel()
	store := &sharePortfolioTestStore{shareOnlyStore: &shareOnlyStore{name: "Maya Okonkwo"}, includeCreds: true, portfolioErr: errors.New("database unavailable")}
	h := newTestHandler(store, paidShareOwner(), fakeAuth{p: paidProfile("p1")}, nil)
	req := httptest.NewRequest(http.MethodGet, "/api/public/resumes/abcd23456789", nil)
	req.SetPathValue("slug", "abcd23456789")
	rec := httptest.NewRecorder()
	h.handlePublicResume(rec, req)
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("a failed portfolio read answered %d: %s", rec.Code, rec.Body.String())
	}
}

// A share link serves only while its owner holds the résumé product: an owner
// who lost it, was suspended or is gone stops publishing through an old link.
func TestPublicResumeChecksTheOwnersEntitlement(t *testing.T) {
	t.Parallel()
	serveShare := func(h *Handler) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, "/api/public/resumes/abcd23456789", nil)
		req.SetPathValue("slug", "abcd23456789")
		rec := httptest.NewRecorder()
		h.handlePublicResume(rec, req)
		return rec
	}
	store := func() *sharePortfolioTestStore {
		return &sharePortfolioTestStore{shareOnlyStore: &shareOnlyStore{name: "Maya Okonkwo"}}
	}
	suspended := paidProfile("p1")
	suspended.AccountStatus = "suspended"

	for name, profiles := range map[string]ProfileStore{
		"owner gone":           shareOwners{},
		"owner suspended":      shareOwners{owners: map[string]*profile.Profile{"p1": suspended}},
		"owner anonymous":      shareOwners{owners: map[string]*profile.Profile{"p1": anonProfile("p1")}},
		"owner cannot be read": fakeProfiles{},
		"no profile store":     nil,
	} {
		if rec := serveShare(newTestHandler(store(), profiles, fakeAuth{}, nil)); rec.Code != http.StatusNotFound {
			t.Fatalf("%s: status = %d %s, want 404", name, rec.Code, rec.Body.String())
		}
	}

	lapsed := newTestHandler(store(), paidShareOwner(), fakeAuth{}, nil)
	lapsed.SetEntitlementEngine(nil) // no plan grants résumés
	if rec := serveShare(lapsed); rec.Code != http.StatusNotFound {
		t.Fatalf("owner without the résumé entitlement: status = %d, want 404", rec.Code)
	}

	failing := shareOwners{err: errors.New("database unavailable")}
	if rec := serveShare(newTestHandler(store(), failing, fakeAuth{}, nil)); rec.Code != http.StatusInternalServerError {
		t.Fatalf("owner read failure: status = %d, want 500", rec.Code)
	}

	rec := serveShare(newTestHandler(store(), paidShareOwner(), fakeAuth{}, nil))
	if rec.Code != http.StatusOK || strings.Contains(rec.Body.String(), "p1") {
		t.Fatalf("entitled owner: status = %d %s, want 200 without the owner id", rec.Code, rec.Body.String())
	}
}
