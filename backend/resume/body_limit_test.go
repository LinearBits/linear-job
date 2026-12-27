package resume

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// bodyLimitStore offers every optional store; none is reached before the body is read.
type bodyLimitStore struct {
	*fakeStore
	resumeProposalStore
	resumeVariantTemplateUpdater
	shareStore
}

func TestOversizedBodiesAnswer413(t *testing.T) {
	store := bodyLimitStore{fakeStore: &fakeStore{resume: newPublicResume(fullMapping(t))}}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	oversized := `{"focus":"` + strings.Repeat("a", maxGoExtractorFileBytes) + `"}`
	for _, route := range []string{
		"PUT /api/resumes/r1",
		"PATCH /api/resumes/r1/presentation",
		"POST /api/resumes/r1/customize",
		"POST /api/resumes/r1/rewrite-bullet",
		"POST /api/resumes/r1/skill-prep",
		"POST /api/resumes/r1/ai/polish",
		"POST /api/resumes/r1/ai/edit",
		"POST /api/resumes/r1/ai/redesign",
		"POST /api/resumes/r1/ai/infer",
		"POST /api/resumes/r1/translate",
		"POST /api/resumes/r1/export-to-storage",
		"PATCH /api/resumes/r1/history/s1",
		"PATCH /api/resumes/r1/variants/v1",
		"POST /api/resumes/r1/parse-proposal/accept",
		"POST /api/resumes/r1/parse-proposal/dismiss",
		"PUT /api/resumes/r1/share",
	} {
		method, path, _ := strings.Cut(route, " ")
		rec := serve(t, h, httptest.NewRequest(method, path, strings.NewReader(oversized)))
		if rec.Code != http.StatusRequestEntityTooLarge || !strings.Contains(rec.Body.String(), "request too large") {
			t.Errorf("%s: %d %s", route, rec.Code, rec.Body)
		}
		rec = serve(t, h, httptest.NewRequest(method, path, strings.NewReader("{")))
		if rec.Code != http.StatusBadRequest {
			t.Errorf("%s with broken json: %d %s", route, rec.Code, rec.Body)
		}
	}
}
