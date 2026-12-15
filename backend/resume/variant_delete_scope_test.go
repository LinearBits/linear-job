package resume

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

// variantScopeStore holds variants by id with their parent résumé, and
// deletes one only when the résumé, variant and owner all match.
type variantScopeStore struct {
	*fakeStore
	parents map[string]string
}

func (s *variantScopeStore) DeleteResumeVariant(_ context.Context, resumeID, variantID, owner string) (bool, error) {
	if owner != ownerID || s.parents[variantID] != resumeID {
		return false, nil
	}
	delete(s.parents, variantID)
	return true, nil
}

func TestDeleteVariantIsScopedToResumeInPath(t *testing.T) {
	store := &variantScopeStore{fakeStore: &fakeStore{}, parents: map[string]string{"variant-1": "resume-1"}}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)

	rec := serve(t, h, httptest.NewRequest(http.MethodDelete, "/api/resumes/resume-2/variants/variant-1", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("delete under another résumé: status=%d, want 404 (%s)", rec.Code, rec.Body.String())
	}
	if store.parents["variant-1"] != "resume-1" {
		t.Fatal("variant was deleted through another résumé's path")
	}

	rec = serve(t, h, httptest.NewRequest(http.MethodDelete, "/api/resumes/resume-1/variants/variant-1", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("delete under its own résumé: status=%d (%s)", rec.Code, rec.Body.String())
	}
	if _, ok := store.parents["variant-1"]; ok {
		t.Fatal("variant survived a delete under its own résumé")
	}
}
